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
import {
  stages,
  type ControlCommand,
  type Task,
} from "../../src/domain/contracts";
import type { Attempt } from "../../src/application/pipeline-contracts";
import type { Store } from "../../src/infrastructure/persistence/store";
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

const loginHints = { claude: "claude", codex: "codex login" };

function workerHarness() {
  const store = openStore(":memory:");
  const handledProviders: Task["providers"][] = [];
  const handlers = Object.fromEntries(
    stages.map((stage) => [
      stage,
      async (task: Task) => {
        handledProviders.push(task.providers);

        return {
          stage: "analyze",
          status: "waiting_input",
          reason: null,
          output: {},
        };
      },
    ]),
  ) as unknown as Parameters<typeof runWorker>[1];

  onTestFinished(() => store.close());

  async function run(
    port: ProviderAvailabilityPort,
    work: () => Promise<void>,
  ) {
    const stop = new AbortController();
    const running = runWorker(
      store,
      handlers,
      stop.signal,
      new ProviderResolution(port),
    );

    try {
      await work();
    } finally {
      stop.abort();
      await running;
    }
  }

  return { store, handledProviders, run };
}

async function waitFor(condition: () => boolean) {
  for (let index = 0; index < 200 && !condition(); index++)
    await new Promise((resolve) => setTimeout(resolve, 10));
}

function eventsOf(store: Store, taskId: string) {
  return store
    .events(taskId, 0)
    .map(({ type, data: eventData }) => ({ type, data: eventData }));
}

function legacyAttempt(taskId: string): Attempt {
  return {
    id: `legacy-${taskId}`,
    taskId,
    stage: "discover",
    leaseEpoch: 1,
    status: "completed",
    output: null,
    model: null,
    bundleHash: null,
    threadId: null,
    turnId: null,
    fingerprint: null,
  };
}

function pausedWithAttempt(store: Store, patch: Partial<Task> = {}) {
  const created = store.createTask(taskFixture());
  store.putRecord("attempt", `legacy-${created.id}`, legacyAttempt(created.id));

  return store.updateTask(
    created.id,
    created.revision,
    { stage: "implement", status: "paused", ...patch },
    { type: "fixture", data: {} },
  );
}

test.each([
  [bothReady, { mode: "split", selfReview: false }],
  [
    { claude: "ready", codex: "not_installed" },
    { mode: "claude_only", selfReview: true },
  ],
  [
    { claude: "unauthenticated", codex: "ready" },
    { mode: "codex_only", selfReview: true },
  ],
] as const)(
  "worker resolves providers when it first claims a new task (%j)",
  async (availability, assignment) => {
    const { store, handledProviders, run } = workerHarness();
    const task = store.createTask(taskFixture());
    const port = fakePort(availability);

    await run(port, () =>
      waitFor(() => store.getTask(task.id).status === "waiting_input"),
    );

    expect(store.getTask(task.id)).toMatchObject({
      status: "waiting_input",
      providers: assignment,
    });
    expect(handledProviders).toEqual([assignment]);
    expect([...port.calls].sort()).toEqual(["claude", "codex"]);
    expect(store.listRecords("attempt")).toHaveLength(1);

    const events = eventsOf(store, task.id);
    const types = events.map(({ type }) => type);

    expect(types.filter((type) => type === "provider.resolved")).toHaveLength(
      1,
    );
    expect(types.indexOf("provider.resolved")).toBeLessThan(
      types.indexOf("stage.started"),
    );
    expect(
      events.find(({ type }) => type === "provider.resolved")!.data,
    ).toEqual({ assignment, availability, loginHints });
  },
);

test("worker blocks a new task when no provider is ready and claims it after resume", async () => {
  const { store, run } = workerHarness();
  const task = store.createTask(taskFixture());
  const availability: Record<ProviderId, Availability> = { ...noneReady };
  const port = fakePort(availability);

  await run(port, async () => {
    await waitFor(() => store.getTask(task.id).status === "blocked");
    const blocked = store.getTask(task.id);

    expect(blocked).toMatchObject({
      status: "blocked",
      reason: "provider_unavailable",
      stage: "discover",
    });
    expect(blocked.providers).toBeUndefined();
    expect(store.listRecords("attempt")).toEqual([]);
    expect(
      eventsOf(store, task.id).filter(
        ({ type }) => type === "provider.resolved",
      ),
    ).toEqual([
      {
        type: "provider.resolved",
        data: { assignment: null, availability: noneReady, loginHints },
      },
    ]);

    // A blocked task is not picked again while it waits for the user.
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(store.getTask(task.id).status).toBe("blocked");
    expect(port.calls).toHaveLength(2);

    Object.assign(availability, bothReady);
    store.enqueue({
      id: "resume-blocked",
      taskId: task.id,
      kind: "resume",
      expectedRevision: blocked.revision,
      payload: {},
    });
    await waitFor(() => store.getTask(task.id).status === "waiting_input");
  });

  expect(store.getTask(task.id)).toMatchObject({
    status: "waiting_input",
    providers: { mode: "split", selfReview: false },
  });
  expect(port.calls).toHaveLength(4);
  expect(store.listRecords("attempt")).toHaveLength(1);
});

test("worker claims a legacy queued task with attempts without resolving providers", async () => {
  const { store, handledProviders, run } = workerHarness();
  const task = store.createTask(taskFixture());
  store.putRecord("attempt", `legacy-${task.id}`, legacyAttempt(task.id));
  const port = fakePort(bothReady);

  await run(port, () =>
    waitFor(() => store.getTask(task.id).status === "waiting_input"),
  );

  expect(store.getTask(task.id).status).toBe("waiting_input");
  expect(store.getTask(task.id).providers).toBeUndefined();
  expect(handledProviders).toEqual([undefined]);
  expect(port.calls).toEqual([]);
  expect(
    eventsOf(store, task.id).some(({ type }) => type === "provider.resolved"),
  ).toBe(false);
});

test("resume of a legacy task keeps it on the legacy path", async () => {
  const { store, handledProviders, run } = workerHarness();
  const task = pausedWithAttempt(store);
  const port = fakePort(bothReady);

  store.enqueue({
    id: "resume-legacy",
    taskId: task.id,
    kind: "resume",
    expectedRevision: task.revision,
    payload: {},
  });
  await run(port, () =>
    waitFor(() => store.getTask(task.id).status === "waiting_input"),
  );

  expect(store.getTask(task.id).status).toBe("waiting_input");
  expect(store.getTask(task.id).providers).toBeUndefined();
  expect(handledProviders).toEqual([undefined]);
  expect(port.calls).toEqual([]);
});

test("resume of a routed task re-resolves providers in the worker", async () => {
  const { store, handledProviders, run } = workerHarness();
  const task = pausedWithAttempt(store, {
    providers: { mode: "claude_only", selfReview: true },
  });
  const port = fakePort(bothReady);

  store.enqueue({
    id: "resume-routed",
    taskId: task.id,
    kind: "resume",
    expectedRevision: task.revision,
    payload: {},
  });
  await run(port, () =>
    waitFor(() => store.getTask(task.id).status === "waiting_input"),
  );

  expect(store.getTask(task.id).providers).toEqual({
    mode: "split",
    selfReview: false,
  });
  expect(handledProviders).toEqual([{ mode: "split", selfReview: false }]);
  expect(port.calls).toHaveLength(2);
});

test("a task changed between the availability peek and the claim is resolved again on the next tick", async () => {
  const { store, handledProviders, run } = workerHarness();
  const task = store.createTask(taskFixture());
  const calls: ProviderId[] = [];
  const port: ProviderAvailabilityPort = {
    async check(provider) {
      calls.push(provider);

      if (calls.length === 1) {
        const current = store.getTask(task.id);
        store.updateTask(
          current.id,
          current.revision,
          { reason: null },
          { type: "fixture", data: {} },
        );
      }

      return "ready";
    },
  };

  await run(port, () =>
    waitFor(() => store.getTask(task.id).status === "waiting_input"),
  );

  expect(calls).toHaveLength(4);
  expect(handledProviders).toEqual([{ mode: "split", selfReview: false }]);
  expect(
    eventsOf(store, task.id).filter(({ type }) => type === "provider.resolved"),
  ).toHaveLength(1);
});
