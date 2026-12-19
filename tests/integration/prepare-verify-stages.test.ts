import { test, expect, vi } from "vitest";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createTempRepo } from "../support/temp-repo";
import { taskFixture, planFixture } from "../support/task-fixture";
import { aiStages, type Plan } from "../../src/domain/contracts";
import { openStore } from "../../src/infrastructure/persistence/store";
import { createHandlers } from "../../src/bootstrap/stages";
import { failureEvidence } from "../../src/infrastructure/execution/failure-evidence";
import type { CheckResult } from "../../src/domain/evidence";
import { inspectRepository } from "../../src/infrastructure/repositories/inspect";
import { gitText } from "../../src/infrastructure/repositories/git";
import type {
  AgentClient,
  AgentInput,
} from "../../src/infrastructure/codex/client";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=";

async function fixture(ui = false, pass = true) {
  const repository = await createTempRepo({ "app.js": "source" });
  const dir = await mkdtemp(join(tmpdir(), "stage-gates-"));
  const store = openStore(join(dir, "db"));
  const repo = await inspectRepository(repository.root, "main", null);
  store.putRecord("repository", repo.id, repo);
  const initial = store.createTask({
    ...taskFixture(),
    repositoryId: repo.id,
    sourceCommit: repo.head,
  });
  const task = store.updateTask(
    initial.id,
    initial.revision,
    {
      worktree: repository.root,
      planVersion: 1,
      approvedPlanVersion: 1,
      stage: "verify",
      status: "running",
    },
    { type: "fixture", data: {} },
  );
  await mkdir(join(repository.root, "evidence"));
  const plan = planFixture({
    taskId: task.id,
    sourceCommit: repo.head,
    checks: [
      {
        ...planFixture().checks[0],
        kind: "e2e",
        executable: process.execPath,
        args: [
          "-e",
          `${ui ? `require('fs').writeFileSync('evidence/ui.png',Buffer.from('${png}','base64'));` : ""}console.log('TAP version 13\\n1..1\\n${pass ? "ok" : "not ok"} 1 - UI')`,
        ],
      },
    ],
    ...(ui
      ? {
          uiVerification: {
            screenshots: [
              {
                id: "desktop",
                checkId: "feature-unit",
                path: "evidence/ui.png",
                criterionIds: ["AC-1"],
                viewport: { width: 1, height: 1 },
                referencePath: null,
              },
            ],
          },
        }
      : {}),
  });
  store.putRecord("plan", `${task.id}:1`, plan);
  for (const stage of aiStages)
    store.putRecord("bundle", `${task.id}:${stage}`, {
      stage,
      files: [],
      hash: "frozen",
      adaptations: "",
    });
  const calls: AgentInput[] = [];
  let visualPass = true;
  const fake: AgentClient = {
    listModels: async () => [
      { id: "medium", efforts: ["medium"], isDefault: false },
      { id: "gpt-6-luna", efforts: ["medium"], isDefault: false },
    ],
    respondToApproval: vi.fn(async () => {}),
    interruptTurn: async () => {},
    runDirectTurn: async () => {
      throw new Error("fixture_direct_turn_unavailable");
    },
    close: async () => {},
    runDelegatedStage: async (input) => {
      calls.push(input);
      let result: unknown;
      if (input.delegation?.stage === "prepare") {
        const context = JSON.parse(input.prompt);
        for (const file of context.conflicts)
          await writeFile(join(input.cwd, file), "remote and feature\n");
        result = { summary: "resolved", needsReplan: false, reason: null };
      } else
        result = {
          screenshots: [
            {
              id: "desktop",
              passed: visualPass,
              evidence: visualPass ? "Expected layout" : "Wrong layout",
            },
          ],
        };

      return {
        threadId: "parent",
        turnId: "turn",
        usage: null,
        result,
        child: {
          threadId: "child",
          turnId: "child-turn",
          model: input.model,
          usage: null,
        },
      };
    },
  };

  return {
    f: repository,
    dir,
    store,
    repo,
    task,
    plan,
    calls,
    handlers: createHandlers(store, fake, dir),
    failVisual: () => {
      visualPass = false;
    },
    dispose: async () => {
      store.close();
      await repository.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("verify without selected UI screenshots stays runner-only", async () => {
  const setup = await fixture();

  try {
    expect(
      await setup.handlers.verify(setup.task, new AbortController().signal),
    ).toMatchObject({ stage: "review", status: "queued" });
    expect(setup.calls).toHaveLength(0);
  } finally {
    await setup.dispose();
  }
});

test.each(["missing", "malformed"])(
  "a failed test command with %s JUnit goes to repair and preserves stderr",
  async (report) => {
    const setup = await fixture();

    try {
      setup.store.putRecord("plan", `${setup.task.id}:1`, {
        ...setup.plan,
        checks: [
          {
            ...setup.plan.checks[0],
            reportPath: "evidence/junit.xml",
            reportFormat: "junit",
            args: [
              "-e",
              `${report === "malformed" ? "require('fs').writeFileSync('evidence/junit.xml','<broken>');" : ""}console.error('Cannot find module: approved test runner');process.exit(1)`,
            ],
          },
        ],
      });
      expect(
        await setup.handlers.verify(setup.task, new AbortController().signal),
      ).toMatchObject({ stage: "repair", status: "queued" });
      const checks = setup.store.getRecord(
        "checks",
        setup.task.id,
      ) as CheckResult[];
      expect(checks[0]).toMatchObject({ status: "failed", exitCode: 1 });
      const evidence = await failureEvidence(checks);
      expect(evidence.checks[0].stderrExcerpt).toContain(
        "Cannot find module: approved test runner",
      );
    } finally {
      await setup.dispose();
    }
  },
);

test("a successful command without required JUnit stays blocked", async () => {
  const setup = await fixture();

  try {
    setup.store.putRecord("plan", `${setup.task.id}:1`, {
      ...setup.plan,
      checks: [
        {
          ...setup.plan.checks[0],
          reportPath: "evidence/junit.xml",
          reportFormat: "junit",
        },
      ],
    });
    expect(
      await setup.handlers.verify(setup.task, new AbortController().signal),
    ).toMatchObject({ stage: "verify", status: "blocked" });
  } finally {
    await setup.dispose();
  }
});

test("an optional blocked check does not prevent a required failed check from being repaired", async () => {
  const setup = await fixture(false, false);

  try {
    setup.store.putRecord("plan", `${setup.task.id}:1`, {
      ...setup.plan,
      checks: [
        ...setup.plan.checks,
        {
          ...setup.plan.checks[0],
          id: "legacy",
          required: false,
          reportPath: "evidence/legacy.xml",
          reportFormat: "junit",
          args: ["-e", "process.exit(0)"],
        },
      ],
    });
    expect(
      await setup.handlers.verify(setup.task, new AbortController().signal),
    ).toMatchObject({ stage: "repair", status: "queued" });
  } finally {
    await setup.dispose();
  }
});

test("UI verify makes one read-only compact image assignment and routes visual failure to repair", async () => {
  const setup = await fixture(true);

  try {
    const result = await setup.handlers.verify(
      setup.task,
      new AbortController().signal,
    );
    expect(result).toMatchObject({ stage: "review" });
    expect(setup.store.getRecord("checks", setup.task.id)).toMatchObject([
      { id: "feature-unit", status: "passed" },
      { id: "ui:desktop", status: "passed" },
    ]);
    expect(setup.calls).toHaveLength(1);
    expect(setup.calls[0].write).toBe(false);
    const packet = JSON.parse(setup.calls[0].prompt);
    expect(packet.screenshots[0].actual.path).toContain("/ui/");
    expect(packet).not.toHaveProperty("plan");
    expect(packet).not.toHaveProperty("diff");
    expect(setup.calls[0].delegation?.stage).toBe("verify");
    setup.failVisual();
    expect(
      await setup.handlers.verify(setup.task, new AbortController().signal),
    ).toMatchObject({ stage: "repair" });
    expect(
      await setup.handlers.verify(
        { ...setup.task, repairCount: 8 },
        new AbortController().signal,
      ),
    ).toMatchObject({
      stage: "repair",
      status: "queued",
      reason: null,
    });
  } finally {
    await setup.dispose();
  }
});

test("E2E failure avoids image AI and missing screenshot blocks handoff", async () => {
  const setup = await fixture(true, false);

  try {
    expect(
      await setup.handlers.verify(
        { ...setup.task, repairCount: 3 },
        new AbortController().signal,
      ),
    ).toMatchObject({ stage: "repair" });
    expect(setup.calls).toHaveLength(0);
    const missing: Plan = {
      ...setup.plan,
      checks: [
        {
          ...setup.plan.checks[0],
          args: ["-e", "console.log('TAP version 13\\n1..1\\nok 1 - UI')"],
        },
      ],
    };
    setup.store.putRecord("plan", `${setup.task.id}:1`, missing);
    expect(
      await setup.handlers.verify(setup.task, new AbortController().signal),
    ).toMatchObject({ stage: "verify", status: "blocked" });
    expect(setup.calls).toHaveLength(0);
  } finally {
    await setup.dispose();
  }
});

test("prepare synchronizes origin, invalidates old plan and retries with the same worktree after new approval", async () => {
  const setup = await fixture();
  const origin = await createTempRepo({ "app.js": "source" });

  try {
    // Use the source repository as the local origin so histories match exactly.
    await gitText(setup.f.root, ["remote", "add", "origin", origin.root]);
    await gitText(origin.root, ["fetch", setup.f.root, "main"]);
    await gitText(origin.root, ["reset", "--hard", "FETCH_HEAD"]);
    await writeFile(join(origin.root, "app.js"), "new base");
    await gitText(origin.root, ["commit", "-am", "remote update"]);
    setup.store.putRecord("repository", setup.repo.id, {
      ...setup.repo,
      remote: "origin",
    });
    const task = { ...setup.task, worktree: null, stage: "prepare" as const };
    const result = await setup.handlers.prepare(
      task,
      new AbortController().signal,
    );
    expect(result).toMatchObject({ stage: "discover", status: "queued" });
    const updated = setup.store.getTask(task.id);
    expect(updated.approvedPlanVersion).toBeNull();
    expect(updated.sourceCommit).toBe(
      await gitText(origin.root, ["rev-parse", "HEAD"]),
    );
    expect(updated.worktree).toContain("/worktrees/");
    expect(setup.calls).toHaveLength(0);
    const approved = {
      ...updated,
      approvedPlanVersion: 2,
      planVersion: 2,
      status: "running" as const,
      stage: "prepare" as const,
    };
    setup.store.putRecord("plan", `${task.id}:2`, {
      ...setup.plan,
      version: 2,
      sourceCommit: updated.sourceCommit,
    });
    expect(
      await setup.handlers.prepare(approved, new AbortController().signal),
    ).toMatchObject({ stage: "implement", output: { path: updated.worktree } });
  } finally {
    await origin.dispose();
    await setup.dispose();
  }
});

test("delivery excludes generated screenshots from source diff but rechecks frozen image hashes", async () => {
  const setup = await fixture(true);

  try {
    await setup.handlers.verify(setup.task, new AbortController().signal);
    const checks = setup.store.getRecord(
      "checks",
      setup.task.id,
    ) as import("../../src/domain/evidence").CheckResult[];
    setup.store.putRecord("review", setup.task.id, {
      taskId: setup.task.id,
      fingerprint: checks[0].fingerprint,
      planVersion: 1,
      findings: [],
      criteria: [{ id: "AC-1", passed: true, evidence: "UI and E2E passed" }],
      verdict: "pass",
    });
    const task = { ...setup.task, branch: "main" };
    expect(
      await setup.handlers.deliver(task, new AbortController().signal),
    ).toMatchObject({ status: "completed" });
    await writeFile(checks[1].evidencePath, "tampered");
    await expect(
      setup.handlers.deliver(task, new AbortController().signal),
    ).rejects.toThrow("ui_evidence_changed");
  } finally {
    await setup.dispose();
  }
});

test("prepare dispatches conflict resolution with repair model under prepare attempt, without spending repair rounds", async () => {
  const setup = await fixture();
  const origin = await createTempRepo({ "app.js": "source" });

  try {
    await gitText(setup.f.root, ["remote", "add", "origin", origin.root]);
    await gitText(origin.root, ["fetch", setup.f.root, "main"]);
    await gitText(origin.root, ["reset", "--hard", "FETCH_HEAD"]);
    await writeFile(join(setup.f.root, "app.js"), "source feature\n");
    await gitText(setup.f.root, ["commit", "-am", "source feature"]);
    const sourceCommit = await gitText(setup.f.root, ["rev-parse", "HEAD"]);
    await writeFile(join(origin.root, "app.js"), "remote\n");
    await gitText(origin.root, ["commit", "-am", "remote"]);
    setup.store.putRecord("repository", setup.repo.id, {
      ...setup.repo,
      remote: "origin",
    });
    setup.store.putRecord("plan", `${setup.task.id}:1`, {
      ...setup.plan,
      sourceCommit,
    });
    const task = setup.store.updateTask(
      setup.task.id,
      setup.task.revision,
      { sourceCommit, worktree: null, stage: "prepare" },
      { type: "fixture", data: {} },
    );
    expect(
      await setup.handlers.prepare(task, new AbortController().signal),
    ).toMatchObject({ stage: "discover" });
    expect(setup.calls).toHaveLength(1);
    expect(setup.calls[0]).toMatchObject({
      write: true,
      delegation: { stage: "prepare" },
      model: { model: "medium", effort: "medium" },
    });
    expect(JSON.parse(setup.calls[0].prompt).conflicts).toEqual(["app.js"]);
    expect(JSON.parse(setup.calls[0].prompt)).not.toHaveProperty("plan");
    expect(setup.store.getTask(setup.task.id).repairCount).toBe(0);
  } finally {
    await origin.dispose();
    await setup.dispose();
  }
});
