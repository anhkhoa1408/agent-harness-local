import { test, expect } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../../src/infrastructure/persistence/store";
import { createHttpHandler } from "../../src/bootstrap/http";
import { bootstrapSession } from "../../src/bootstrap/session";
import { taskFixture } from "../support/task-fixture";
import { TaskService } from "../support/services";
import { inspectRepository } from "../../src/infrastructure/repositories/inspect";
import { gitText } from "../../src/infrastructure/repositories/git";
import { createTempRepo } from "../support/temp-repo";
import { runWorker } from "../../src/bootstrap/worker";
import { stages } from "../../src/domain/contracts";

async function fixture() {
  const data = await mkdtemp(join(tmpdir(), "repository-removal-"));
  const store = openStore(":memory:");
  const handle = createHttpHandler(store, data, async () => []);
  const base = "http://127.0.0.1:3100",
    host = "127.0.0.1:3100";
  const boot = bootstrapSession(
    new Request(`${base}/session`, {
      headers: { host, "sec-fetch-mode": "navigate", "sec-fetch-site": "none" },
    }),
    store,
  );
  const cookie = boot.headers.get("set-cookie")!.split(";")[0];
  const { csrf } = await (
    await handle(
      new Request(`${base}/api/session`, {
        headers: { host, cookie },
      }),
    )
  ).json();

  return {
    store,
    data,
    request: (path: string, method = "GET", extra = {}) =>
      handle(
        new Request(`${base}/api/${path}`, {
          method,
          headers: {
            host,
            cookie,
            origin: base,
            "x-harness-csrf": csrf,
            ...extra,
          },
        }),
      ),
    async dispose() {
      store.close();
      await rm(data, { recursive: true, force: true });
    },
  };
}

test("creating a task cannot recreate history after its repository was removed during validation", async () => {
  const setup = await fixture();
  const repo = await createTempRepo({});

  try {
    setup.store.putRecord("repository", "repo", {
      ...(await inspectRepository(repo.root, "main", null)),
      id: "repo",
    });
    let removed = false;
    const service = new TaskService(setup.store, {
      readGit: async (...args: Parameters<typeof gitText>) => {
        const output = await gitText(...args);

        if (!removed) {
          removed = true;
          expect(
            (await setup.request("repositories/repo", "DELETE")).status,
          ).toBe(200);
        }

        return output;
      },
    });
    await expect(service.createTask({ ...taskFixture() })).rejects.toThrow(
      "repository_not_found",
    );
    expect(setup.store.listTasks()).toEqual([]);
  } finally {
    await setup.dispose();
    await repo.dispose();
  }
});

test("removal cannot race a worker claiming a queued task", async () => {
  const data = await mkdtemp(join(tmpdir(), "repository-claim-"));
  const store = openStore(join(data, "db"));
  const otherConnection = openStore(join(data, "db"));
  otherConnection.db.exec("PRAGMA busy_timeout=1");
  const stop = new AbortController();
  let removalError: unknown;
  let attempted = false;
  let executions = 0;
  const listTasks = store.listTasks;

  store.listTasks = () => {
    const tasks = listTasks();

    // Interleave a separate database writer after the queue snapshot is read.
    tasks.reverse = () => {
      if (!attempted) {
        attempted = true;

        try {
          otherConnection.removeRepository("repo");
        } catch (error) {
          removalError = error;
        }
      }

      return Array.prototype.reverse.call(tasks);
    };

    return tasks;
  };

  try {
    store.putRecord("repository", "repo", { id: "repo" });
    const task = store.createTask(taskFixture());
    const handlers = Object.fromEntries(
      stages.map((stage) => [
        stage,
        async () => {
          executions++;
          stop.abort();

          return { stage, status: "paused", reason: null, output: null };
        },
      ]),
    ) as unknown as Parameters<typeof runWorker>[1];
    await expect(
      runWorker(store, handlers, stop.signal),
    ).resolves.toBeUndefined();
    expect(attempted).toBe(true);
    expect(removalError).toBeInstanceOf(Error);
    expect(executions).toBe(1);
    expect(store.getTask(task.id).status).toBe("paused");
  } finally {
    stop.abort();
    store.close();
    otherConnection.close();
    await rm(data, { recursive: true, force: true });
  }
});

test("removal deletes task history, stories, profiles and artifacts while preserving other repositories and Git files", async () => {
  const setup = await fixture();

  try {
    const root = join(setup.data, "repo"),
      worktree = join(setup.data, "worktree");

    for (const dir of [root, worktree]) {
      await mkdir(dir);
      await writeFile(join(dir, "keep.txt"), "code");
    }

    setup.store.putRecord("repository", "repo", { id: "repo", root });
    setup.store.putRecord("repository", "other", { id: "other" });
    const task = setup.store.createTask(taskFixture());
    const child = setup.store.createTask(
      taskFixture({ featureId: task.id, storyId: "story" }),
    );
    const other = setup.store.createTask(
      taskFixture({ repositoryId: "other" }),
    );
    const expectedRemaining = setup.store.db
      .prepare("SELECT * FROM records")
      .all();

    for (const currentTask of [task, child]) {
      setup.store.updateTask(
        currentTask.id,
        0,
        { status: "completed", worktree },
        { type: "done", data: {} },
      );
      setup.store.enqueue({
        id: `command-${currentTask.id}`,
        taskId: currentTask.id,
        kind: "cancel",
        expectedRevision: 1,
        payload: {},
      });
      setup.store.putRecord("analysis", currentTask.id, { summary: "history" });
      setup.store.putRecord("checks", currentTask.id, []);
      setup.store.putRecord("bundle", `${currentTask.id}:plan`, {
        hash: "bundle",
      });
      setup.store.putRecord("answer", `${currentTask.id}:1`, {
        answer: "answer",
      });
      setup.store.putRecord("effect", `${currentTask.id}:commit:hash`, {
        state: "confirmed",
      });
      setup.store.putRecord("plan", `${currentTask.id}:1`, {
        taskId: currentTask.id,
      });
      for (const kind of ["attempt", "approval", "plan-comment", "artifact"])
        setup.store.putRecord(kind, `${kind}-${currentTask.id}`, {
          taskId: currentTask.id,
        });
      setup.store.putRecord("parent", currentTask.id, { threadId: "parent" });
      await mkdir(join(setup.data, "artifacts", currentTask.id), {
        recursive: true,
      });
      await writeFile(
        join(setup.data, "artifacts", currentTask.id, "log.txt"),
        "history",
      );
    }

    setup.store.putRecord("story-run", `${task.id}:1:story`, {
      featureId: task.id,
      childTaskId: child.id,
    });
    setup.store.putRecord("profile", "repo:hash", { repositoryId: "repo" });
    setup.store.putRecord("profile", "other:hash", { repositoryId: "other" });
    setup.store.putRecord("checks", other.id, [{ result: "keep" }]);
    await mkdir(join(setup.data, "artifacts", other.id), { recursive: true });
    await writeFile(join(setup.data, "artifacts", other.id, "log.txt"), "keep");
    const response = await setup.request("repositories/repo", "DELETE");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deletedTasks: 2 });
    expect(
      setup.store.listTasks().map((currentTask) => currentTask.id),
    ).toEqual([other.id]);
    expect(setup.store.db.prepare("SELECT * FROM commands").all()).toEqual([]);
    expect(
      setup.store.db.prepare("SELECT DISTINCT task_id FROM events").all(),
    ).toEqual([{ task_id: other.id }]);
    const remaining = setup.store.db.prepare("SELECT * FROM records").all();
    expect(remaining).toEqual([
      ...expectedRemaining.filter((result) => result.id !== "repo"),
      {
        kind: "profile",
        id: "other:hash",
        body: JSON.stringify({ repositoryId: "other" }),
      },
      {
        kind: "checks",
        id: other.id,
        body: JSON.stringify([{ result: "keep" }]),
      },
    ]);

    for (const currentTask of [task, child]) {
      await expect(
        readFile(join(setup.data, "artifacts", currentTask.id, "log.txt")),
      ).rejects.toMatchObject({ code: "ENOENT" });
      expect((await setup.request(`tasks/${currentTask.id}`)).status).toBe(404);
    }

    expect((await setup.request(`artifacts/artifact-${task.id}`)).status).toBe(
      404,
    );
    for (const dir of [root, worktree])
      expect(await readFile(join(dir, "keep.txt"), "utf8")).toBe("code");
    expect(
      await readFile(
        join(setup.data, "artifacts", other.id, "log.txt"),
        "utf8",
      ),
    ).toBe("keep");
  } finally {
    await setup.dispose();
  }
});

for (const active of ["running", "attempt", "exclusion", "command"] as const) {
  test(`removal refuses ${active} execution without deleting any history`, async () => {
    const setup = await fixture();

    try {
      setup.store.putRecord("repository", "repo", { id: "repo" });
      const task = setup.store.createTask(taskFixture());
      if (active === "running")
        setup.store.updateTask(
          task.id,
          0,
          { status: "running" },
          { type: "started", data: {} },
        );
      if (active === "attempt")
        setup.store.putRecord("attempt", "active", {
          taskId: task.id,
          status: "running",
        });
      if (active === "exclusion")
        setup.store.putRecord("exclusion", task.id, {
          taskId: task.id,
          reason: "runtime_state_unknown",
        });

      if (active === "command") {
        setup.store.enqueue({
          id: "active",
          taskId: task.id,
          kind: "cancel",
          expectedRevision: 0,
          payload: {},
        });
        setup.store.nextCommand();
      }

      const before = ["tasks", "records", "events", "commands"].map((table) =>
        setup.store.db.prepare(`SELECT * FROM ${table}`).all(),
      );
      const response = await setup.request("repositories/repo", "DELETE");
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: "repository_busy" });
      expect(
        ["tasks", "records", "events", "commands"].map((table) =>
          setup.store.db.prepare(`SELECT * FROM ${table}`).all(),
        ),
      ).toEqual(before);
    } finally {
      await setup.dispose();
    }
  });
}

test("removal ignores an old running attempt after a later attempt has finished", async () => {
  const setup = await fixture();

  try {
    setup.store.putRecord("repository", "repo", { id: "repo" });
    const task = setup.store.createTask(taskFixture());
    setup.store.putRecord("attempt", "old", {
      taskId: task.id,
      status: "running",
    });
    setup.store.putRecord("attempt", "new", {
      taskId: task.id,
      status: "completed",
    });
    setup.store.updateTask(
      task.id,
      0,
      { status: "completed" },
      { type: "done", data: {} },
    );
    expect((await setup.request("repositories/repo", "DELETE")).status).toBe(
      200,
    );
    expect(setup.store.listTasks()).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("removal allows a recovered task once a host restart confirmed the previous process stopped", async () => {
  const setup = await fixture();

  try {
    setup.store.putRecord("repository", "repo", { id: "repo" });
    const task = setup.store.createTask(taskFixture());
    setup.store.putRecord("attempt", "old", {
      taskId: task.id,
      status: "running",
    });
    setup.store.updateTask(
      task.id,
      0,
      { status: "paused", reason: "host_restart_confirmed" },
      { type: "recovered", data: {} },
    );
    expect((await setup.request("repositories/repo", "DELETE")).status).toBe(
      200,
    );
    expect(setup.store.listTasks()).toEqual([]);
  } finally {
    await setup.dispose();
  }
});

test("removal rolls back the database if deleting related history fails", async () => {
  const setup = await fixture();

  try {
    setup.store.putRecord("repository", "repo", { id: "repo" });
    const task = setup.store.createTask(taskFixture());
    setup.store.enqueue({
      id: "command",
      taskId: task.id,
      kind: "cancel",
      expectedRevision: 0,
      payload: {},
    });
    setup.store.db.exec(
      "CREATE TRIGGER fail_removal BEFORE DELETE ON commands BEGIN SELECT RAISE(ABORT, 'fixture_failure'); END",
    );
    const before = ["tasks", "records", "events", "commands"].map((table) =>
      setup.store.db.prepare(`SELECT * FROM ${table}`).all(),
    );
    expect((await setup.request("repositories/repo", "DELETE")).status).toBe(
      400,
    );
    expect(
      ["tasks", "records", "events", "commands"].map((table) =>
        setup.store.db.prepare(`SELECT * FROM ${table}`).all(),
      ),
    ).toEqual(before);
  } finally {
    await setup.dispose();
  }
});

test("removal requires session and CSRF, returns 404 for missing repositories and supports empty repositories", async () => {
  const setup = await fixture();

  try {
    setup.store.putRecord("repository", "repo", { id: "repo" });
    for (const extra of [
      { cookie: "" },
      { "x-harness-csrf": "" },
      { origin: "https://evil.test" },
    ])
      expect(
        (await setup.request("repositories/repo", "DELETE", extra)).status,
      ).toBe(403);
    expect(setup.store.getRecord("repository", "repo")).not.toBeNull();
    expect((await setup.request("repositories/missing", "DELETE")).status).toBe(
      404,
    );
    const response = await setup.request("repositories/repo", "DELETE");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deletedTasks: 0 });
    expect(setup.store.getRecord("repository", "repo")).toBeNull();
  } finally {
    await setup.dispose();
  }
});
