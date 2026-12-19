import { expect, onTestFinished, test } from "vitest";
import {
  ProviderResolution,
  type ProviderAvailabilityPort,
} from "../../src/application/providers";
import { processControlCommand } from "../../src/application/pipeline/control-commands";
import { runWorker } from "../../src/bootstrap/worker";
import { CliProviderAvailability } from "../../src/infrastructure/providers/availability";
import { openStore } from "../../src/infrastructure/persistence/store";
import { createRepositories } from "../../src/infrastructure/persistence/repositories";
import { systemRuntime } from "../../src/infrastructure/runtime/system";
import { validation } from "../../src/infrastructure/validation/gateway";
import { TaskSchema } from "../../src/infrastructure/validation/contracts";
import { gitText } from "../../src/infrastructure/repositories/git";
import { fingerprintWorktree } from "../../src/infrastructure/repositories/fingerprint";
import type { LoginState } from "../../src/application/system";
import type { Availability } from "../../src/domain/provider-policy";
import { Provider, type ProviderId } from "../../src/domain/constants/provider";
import type { ControlCommand, Task } from "../../src/domain/contracts";
import { PlanService, StoryService } from "../support/services";
import { planFixture, taskFixture } from "../support/task-fixture";

function fakePort(
  availability: Record<ProviderId, Availability>,
): ProviderAvailabilityPort & { calls: ProviderId[] } {
  const calls: ProviderId[] = [];

  return {
    calls,
    async check(provider) {
      calls.push(provider);

      return availability[provider];
    },
  };
}

const bothReady = { claude: "ready", codex: "ready" } as const;
const noneReady = {
  claude: "unauthenticated",
  codex: "not_installed",
} as const;

function fixture(patch: Partial<Task> = {}) {
  const store = openStore(":memory:");
  onTestFinished(() => store.close());
  const created = store.createTask(taskFixture());
  const task = store.updateTask(
    created.id,
    created.revision,
    { stage: "implement", status: "paused", ...patch },
    { type: "fixture", data: {} },
  );
  const stories = new StoryService(store, {
    readGit: gitText,
    fingerprintWorktree,
  });
  const plans = new PlanService(store, stories);
  const data = createRepositories(store);
  let sequence = 0;

  async function execute(
    kind: "start" | "resume",
    port: ProviderAvailabilityPort,
  ) {
    const command: ControlCommand = {
      id: `command-${++sequence}`,
      taskId: task.id,
      kind,
      expectedRevision: store.getTask(task.id).revision,
      payload: {},
    };
    store.enqueue(command);
    store.nextCommand();
    const resolved = await new ProviderResolution(port).resolve();
    const after = store.events(task.id, 0).at(-1)!.seq;
    processControlCommand(
      data,
      stories,
      plans,
      null,
      command,
      validation,
      systemRuntime,
      resolved,
    );

    return {
      task: store.getTask(task.id),
      events: store
        .events(task.id, after)
        .map(({ type, data: eventData }) => ({ type, data: eventData })),
    };
  }

  function executeWithoutResolution(
    kind: ControlCommand["kind"],
    payload: unknown = {},
  ) {
    const command: ControlCommand = {
      id: `command-${++sequence}`,
      taskId: task.id,
      kind,
      expectedRevision: store.getTask(task.id).revision,
      payload,
    };
    store.enqueue(command);
    store.nextCommand();
    processControlCommand(
      data,
      stories,
      plans,
      null,
      command,
      validation,
      systemRuntime,
    );

    return store.getTask(task.id);
  }

  return { store, task, execute, executeWithoutResolution };
}

test("resolution picks split when both providers are ready", async () => {
  const resolution = new ProviderResolution(fakePort(bothReady));

  expect(await resolution.resolve()).toEqual({
    assignment: { mode: "split", selfReview: false },
    availability: bothReady,
  });
});

test("start with no provider ready blocks the task with login hints", async () => {
  const { execute } = fixture();
  const result = await execute("start", fakePort(noneReady));

  expect(result.task).toMatchObject({
    status: "blocked",
    reason: "provider_unavailable",
  });
  expect(result.task.providers).toBeUndefined();
  expect(result.events).toEqual([
    {
      type: "provider.resolved",
      data: {
        assignment: null,
        availability: noneReady,
        loginHints: { claude: "claude", codex: "codex login" },
      },
    },
  ]);
});

test("start with one provider ready saves providers and the event with the status change", async () => {
  const { execute } = fixture();
  const result = await execute(
    "start",
    fakePort({ claude: "not_installed", codex: "ready" }),
  );

  expect(result.task).toMatchObject({
    status: "queued",
    reason: null,
    providers: { mode: "codex_only", selfReview: true },
  });
  expect(result.events.map(({ type }) => type)).toEqual([
    "task.resumed",
    "provider.resolved",
  ]);
  expect(result.events[1]!.data).toMatchObject({
    assignment: { mode: "codex_only", selfReview: true },
  });
});

test("resume re-runs resolution and upgrades claude_only to split", async () => {
  const { execute } = fixture({
    providers: { mode: "claude_only", selfReview: true },
  });
  const result = await execute("resume", fakePort(bothReady));

  expect(result.task.providers).toEqual({ mode: "split", selfReview: false });
  expect(result.task.status).toBe("queued");
});

test("resume without a resolved assignment queues the task and keeps providers unchanged", () => {
  const providers = { mode: "claude_only", selfReview: true } as const;
  const { executeWithoutResolution } = fixture({ providers });
  const task = executeWithoutResolution("resume");

  expect(task.status).toBe("queued");
  expect(task.providers).toEqual(providers);
});

test("answer and approve leave task providers untouched", () => {
  const providers = { mode: "codex_only", selfReview: true } as const;
  const answering = fixture({ status: "waiting_input", providers });
  const answered = answering.executeWithoutResolution("answer", {
    answer: "Use the existing flow",
  });

  expect(answered.status).toBe("queued");
  expect(answered.providers).toEqual(providers);

  const approving = fixture({
    stage: "plan",
    status: "waiting_approval",
    planVersion: 1,
    providers,
  });
  approving.store.putRecord("plan", `${approving.task.id}:1`, {
    ...planFixture({ taskId: approving.task.id }),
  });
  const approved = approving.executeWithoutResolution("approve", {
    version: 1,
  });

  expect(approved.approvedPlanVersion).toBe(1);
  expect(approved.providers).toEqual(providers);
});

test("one rejecting availability check is recorded as unavailable and the other provider is used", async () => {
  const resolution = new ProviderResolution({
    async check(provider) {
      if (provider === Provider.CLAUDE) throw new Error("spawn failed");

      return "ready";
    },
  });

  expect(await resolution.resolve()).toEqual({
    assignment: { mode: "codex_only", selfReview: true },
    availability: { claude: "unavailable", codex: "ready" },
  });
});

test("both availability checks rejecting blocks the task with provider_unavailable", async () => {
  const { execute } = fixture();
  const result = await execute("start", {
    async check() {
      throw new Error("spawn failed");
    },
  });

  expect(result.task).toMatchObject({
    status: "blocked",
    reason: "provider_unavailable",
  });
  expect(result.events[0]!.data).toMatchObject({
    assignment: null,
    availability: { claude: "unavailable", codex: "unavailable" },
  });
});

test("an availability rejection is rethrown when the worker signal is aborted", async () => {
  const stop = new AbortController();
  const resolution = new ProviderResolution({
    async check() {
      stop.abort();
      throw new Error("aborted");
    },
  });

  await expect(resolution.resolve(stop.signal)).rejects.toThrow("aborted");
});

test("task schema accepts a task without providers", () => {
  const parsed = TaskSchema.parse(taskFixture());

  expect(parsed.providers).toBeUndefined();
});

test("task schema accepts a valid providers assignment", () => {
  const providers = { mode: "split", selfReview: false } as const;

  expect(TaskSchema.parse(taskFixture({ providers })).providers).toEqual(
    providers,
  );
});

test("task schema rejects an unknown providers mode", () => {
  const providers = { mode: "bogus", selfReview: false };

  expect(TaskSchema.safeParse({ ...taskFixture(), providers }).success).toBe(
    false,
  );
});

test("codex login status maps to availability", async () => {
  const map = async (status: LoginState["status"]) =>
    new CliProviderAvailability(
      { checkAvailability: async () => "ready" },
      { status: async () => ({ status, authorizationUrl: null, error: null }) },
    ).check("codex");

  expect(await map("authenticated")).toBe("ready");
  expect(await map("signed_out")).toBe("unauthenticated");
  expect(await map("starting")).toBe("unauthenticated");
  expect(await map("waiting")).toBe("unauthenticated");
  expect(await map("unavailable")).toBe("not_installed");
  expect(await map("error")).toBe("unavailable");
});

test("availability checks run outside the SQLite transaction", async () => {
  const store = openStore(":memory:");
  const stop = new AbortController();
  const observed: boolean[] = [];
  const created = store.createTask(taskFixture());
  const task = store.updateTask(
    created.id,
    created.revision,
    { stage: "implement", status: "paused" },
    { type: "fixture", data: {} },
  );
  store.enqueue({
    id: "resume-1",
    taskId: task.id,
    kind: "resume",
    expectedRevision: task.revision,
    payload: {},
  });
  const running = runWorker(
    store,
    {} as Parameters<typeof runWorker>[1],
    stop.signal,
    new ProviderResolution({
      async check() {
        observed.push(store.db.isTransaction);

        return "unavailable";
      },
    }),
  );

  try {
    for (
      let index = 0;
      index < 100 && store.getTask(task.id).status !== "blocked";
      index++
    )
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.getTask(task.id)).toMatchObject({
      status: "blocked",
      reason: "provider_unavailable",
    });
    expect(observed).toEqual([false, false]);
  } finally {
    stop.abort();
    await running;
    store.close();
  }
});
