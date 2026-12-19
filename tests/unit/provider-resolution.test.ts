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
import { gitText } from "../../src/infrastructure/repositories/git";
import { fingerprintWorktree } from "../../src/infrastructure/repositories/fingerprint";
import type { LoginState } from "../../src/application/system";
import type { Availability } from "../../src/domain/provider-policy";
import type { ProviderId } from "../../src/domain/constants/provider";
import type { ControlCommand, Task } from "../../src/domain/contracts";
import { PlanService, StoryService } from "../support/services";
import { taskFixture } from "../support/task-fixture";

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
    availability: Record<ProviderId, Availability>,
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
    const resolved = await new ProviderResolution(
      fakePort(availability),
    ).resolve();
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

  return { store, task, execute };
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
  const result = await execute("start", noneReady);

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
  const result = await execute("start", {
    claude: "not_installed",
    codex: "ready",
  });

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
  const result = await execute("resume", bothReady);

  expect(result.task.providers).toEqual({ mode: "split", selfReview: false });
  expect(result.task.status).toBe("queued");
});

test("task without providers still loads and resume without resolution keeps it unchanged", () => {
  const { store, task } = fixture();

  expect(store.getTask(task.id).providers).toBeUndefined();
});

test("codex login status maps to availability", async () => {
  const map = async (status: LoginState["status"]) =>
    new CliProviderAvailability(
      { checkAvailability: async () => "ready" },
      { status: async () => ({ status, authorizationUrl: null, error: null }) },
    ).check("codex");

  expect(await map("authenticated")).toBe("ready");
  expect(await map("signed_out")).toBe("unauthenticated");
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
