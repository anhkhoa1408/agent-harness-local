type Delivery = ReturnType<typeof createDelivery>;
type FixtureContext<T extends boolean> = {
  deliver: T extends true ? (github: GitHubPort) => Delivery : Delivery;
  task: ReturnType<typeof taskFixture>;
  path: string;
  remote: string;
  store: ReturnType<typeof openStore>;
};
import { test, expect } from "vitest";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createTempRepo } from "../support/temp-repo";
import { taskFixture, planFixture } from "../support/task-fixture";
import { inspectRepository } from "../../src/infrastructure/repositories/inspect";
import { gitText } from "../../src/infrastructure/repositories/git";
import { prepareWorktree } from "../../src/infrastructure/repositories/worktree";
import { fingerprintWorktree } from "../../src/infrastructure/repositories/fingerprint";
import { openStore } from "../../src/infrastructure/persistence/store";
import { EventType } from "../../src/application/constants/event-type";
import { createDelivery, type GitHubPort } from "../../src/bootstrap/delivery";
test("local delivery commits only owned feature and retry does not duplicate commit", async () => {
  await fixture(false, async ({ deliver, task, path }) => {
    const first = await deliver(task, new AbortController().signal);
    const second = await deliver(task, new AbortController().signal);
    expect(first.mode).toBe("local");
    expect(first.commit).toBe(second.commit);
    expect(await gitText(path, ["status", "--porcelain"])).toBe("");
  });
});
test("lost PR response reconciles existing PR; external remote changes block", async () => {
  let created = 0,
    existing: { url: string; headCommit: string } | null = null;
  const fake: GitHubPort = {
    findPullRequest: async () => existing,
    createPullRequest: async () => {
      created++;
      existing = {
        url: "https://github.com/test/repo/pull/1",
        headCommit: currentCommit,
      };
      throw Error("connection_lost");
    },
  };
  let currentCommit = "";
  await fixture(true, async ({ deliver, task, path, remote }) => {
    const head = await gitText(path, ["rev-parse", "HEAD"]);

    const get = async () => {
      currentCommit = await gitText(path, ["rev-parse", "HEAD"]);
    };

    const wrapped: GitHubPort = {
      ...fake,
      createPullRequest: async (index) => {
        await get();

        return fake.createPullRequest(index);
      },
    };
    const send = deliver(wrapped);
    await expect(send(task, new AbortController().signal)).rejects.toThrow(
      "connection_lost",
    );
    const result = await send(task, new AbortController().signal);
    expect(result.prUrl).toBe(existing?.url);
    expect(created).toBe(1);
    await gitText(remote, ["update-ref", `refs/heads/${task.branch}`, head]);
    await expect(send(task, new AbortController().signal)).rejects.toThrow(
      "remote_head_changed",
    );
  });
});

const selfReviewWarning = "Review do cùng provider với người viết code";

test.each([
  {
    name: "a review.self_review event",
    providers: undefined,
    event: true,
    warned: true,
  },
  {
    name: "providers.selfReview true without an event",
    providers: { mode: "claude_only" as const, selfReview: true },
    event: false,
    warned: true,
  },
  {
    name: "split providers with selfReview false",
    providers: { mode: "split" as const, selfReview: false },
    event: false,
    warned: false,
  },
  {
    name: "a legacy task without providers",
    providers: undefined,
    event: false,
    warned: false,
  },
])(
  "delivery report self-review warning for $name: $warned",
  async ({ providers, event, warned }) => {
    await fixture(false, async ({ deliver, task, store }) => {
      task.providers = providers;

      if (event) {
        store.db
          .prepare("INSERT INTO tasks VALUES(?,?,?)")
          .run(task.id, 0, JSON.stringify(task));
        store.addEvent(task.id, EventType.SELF_REVIEW, {});
      }

      const delivery = await deliver(task, new AbortController().signal);
      const report = await readFile(delivery.reportPath, "utf8");

      expect(report.includes(selfReviewWarning)).toBe(warned);
    });
  },
);

async function fixture<T extends boolean>(
  remoteMode: T,
  work: (context: FixtureContext<T>) => Promise<void>,
  operation: "modify" | "delete" | "rename" = "modify",
) {
  const repository = await createTempRepo({ "app.js": "original" }),
    dir = await mkdtemp(join(tmpdir(), "delivery")),
    store = openStore(join(dir, "db"));

  try {
    const remote = join(dir, "remote.git");

    if (remoteMode) {
      await gitText(dir, ["init", "--bare", remote]);
      await gitText(repository.root, ["remote", "add", "origin", remote]);
    }

    const repo = await inspectRepository(
        repository.root,
        "main",
        remoteMode ? "origin" : null,
      ),
      task = taskFixture({
        sourceCommit: repo.head,
        repositoryId: repo.id,
        approvedPlanVersion: 1,
        deliveryMode: remoteMode ? "github" : "local",
      }),
      path = await prepareWorktree(repo, task, join(dir, "worktrees"));
    task.worktree = path;

    if (operation === "modify")
      await writeFile(join(path, "app.js"), "feature");
    else {
      await rm(join(path, "app.js"));
      if (operation === "rename")
        await writeFile(join(path, "renamed.js"), "original");
    }

    const fingerprint = await fingerprintWorktree(path, [], task.sourceCommit),
      plan = planFixture({
        sourceCommit: task.sourceCommit,
        steps: [{ ...planFixture().steps[0], files: ["app.js", "renamed.js"] }],
      });
    store.putRecord("repository", repo.id, repo);
    store.putRecord("plan", "task:1", plan);
    store.putRecord("checks", "task", [
      {
        id: "feature-unit",
        taskId: "task",
        planVersion: 1,
        fingerprint,
        status: "passed",
        executed: 1,
        exitCode: 0,
        evidencePath: "/log",
        reason: null,
      },
    ]);
    store.putRecord("review", "task", {
      taskId: "task",
      planVersion: 1,
      fingerprint,
      findings: [],
      criteria: [{ id: "AC-1", passed: true, evidence: "passed" }],
      verdict: "pass",
    });
    const deliver = remoteMode
      ? (github: GitHubPort) =>
          createDelivery(store, dir, {
            github,
            repositoryName: () => "test/repo",
          })
      : createDelivery(store, dir);
    await work({ deliver, task, path, remote, store } as FixtureContext<T>);
  } finally {
    store.close();
    await repository.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}

test.each(["delete", "rename"] as const)(
  "delivery preserves reviewed evidence for %s",
  async (operation) => {
    await fixture(
      false,
      async ({ deliver, task }) => {
        const first = await deliver(task, new AbortController().signal);
        const second = await deliver(task, new AbortController().signal);
        expect(first.commit).toBe(second.commit);
      },
      operation,
    );
  },
);
