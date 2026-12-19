import { expect, test } from "vitest";
import { StageAgentExecutor } from "../../src/application/agent-execution";
import { ModelService } from "../../src/application/models";
import { executeStageAttempt } from "../../src/application/pipeline/attempt-execution";
import type { StoryService } from "../../src/application/stories";
import type {
  AgentEvent,
  AgentExecutionPort,
  AgentRun,
  DelegatedStageInput,
  DirectTurnInput,
  OutputCodec,
} from "../../src/application/execution-contracts";
import type { Attempt } from "../../src/application/pipeline-contracts";
import { createRepositories } from "../../src/infrastructure/persistence/repositories";
import { openStore } from "../../src/infrastructure/persistence/store";
import { systemRuntime } from "../../src/infrastructure/runtime/system";
import { aiStages, type Plan, type Task } from "../../src/domain/contracts";
import { planKey } from "../../src/domain/utils/record-key";
import type { ProviderAssignment } from "../../src/domain/provider-policy";
import { planFixture } from "../support/task-fixture";

const codec: OutputCodec<{ ok: boolean }> = {
  parse: (value) => value as { ok: boolean },
  jsonSchema: () => ({ type: "object" }),
};

type Setup = ReturnType<typeof setup>;

function setup(
  options: {
    providers?: ProviderAssignment;
    catalog?: string[];
    plan?: Plan;
    claudeEvents?: AgentEvent[];
    efforts?: string[];
  } = {},
) {
  const store = createRepositories(openStore(":memory:"));
  const created = store.tasks.create({
    repositoryId: "repo",
    title: "Feature",
    requirement: "New behavior",
    sourceCommit: "a".repeat(40),
    targetBranch: "main",
    deliveryMode: "local",
    models: Object.fromEntries(
      aiStages.map((aiStage) => [
        aiStage,
        { model: "gpt-6-astra", effort: "high" },
      ]),
    ) as Task["models"],
  });
  const task: Task = {
    ...created,
    worktree: "/tmp/worktree",
    providers: options.providers,
    approvedPlanVersion: options.plan ? 1 : null,
    planVersion: options.plan ? 1 : null,
  };

  for (const stage of aiStages)
    store.bundles.put(`${task.id}:${stage}`, {
      stage,
      files: [],
      adaptations: "",
      hash: "hash",
    });

  if (options.plan)
    store.plans.put(planKey(task.id, 1), { ...options.plan, taskId: task.id });

  const catalog = options.catalog ?? ["gpt-6-astra", "gpt-6-luna"];
  const calls = {
    claude: [] as DirectTurnInput[],
    codex: [] as DelegatedStageInput[],
  };
  const run: AgentRun = {
    threadId: "thread",
    turnId: "turn",
    result: { ok: true },
    usage: null,
  };
  const codex: Pick<
    AgentExecutionPort,
    "runDelegatedStage" | "respondToApproval"
  > = {
    runDelegatedStage: async (input) => {
      calls.codex.push(input);

      return {
        ...run,
        child: {
          threadId: "child",
          turnId: "child-turn",
          model: input.model,
          usage: null,
        },
      };
    },
    respondToApproval: async () => {},
  };
  const claude: Pick<AgentExecutionPort, "runDirectTurn"> = {
    runDirectTurn: async (input, onEvent) => {
      calls.claude.push(input);

      for (const event of options.claudeEvents ?? []) onEvent(event);

      return run;
    },
  };
  const executor = new StageAgentExecutor(
    {
      store,
      artifacts: () => "/tmp/artifacts",
      repository: () => {
        throw new Error("unexpected");
      },
    },
    codex,
    claude,
    new ModelService(
      { get: () => null, put: () => {} },
      {
        listModels: async () =>
          catalog.map((id) => ({
            id,
            efforts: options.efforts ?? ["medium", "high"],
            isDefault: false,
          })),
      },
    ),
    {
      sourceSnapshot: async () => {
        throw new Error("unexpected");
      },
      resolve: async () => {
        throw new Error("unexpected");
      },
      save: async () => "/tmp/bundle",
      hash: () => "hash",
      rules: async () => [],
    },
    { path: () => "/tmp/packet.json", write: async () => {} },
    systemRuntime,
    () => true,
  );

  return { store, task, executor, calls };
}

const execute = (
  setupResult: Setup,
  stage: "plan" | "implement" | "repair" | "review",
  options: { runtimeStage?: Task["stage"] } = {},
) =>
  setupResult.executor.executeAgentStage(
    setupResult.task,
    stage,
    codec,
    { task: "x" },
    new AbortController().signal,
    options,
  );

test("split assignment sends the plan stage to Claude with the routed model", async () => {
  const context = setup({ providers: { mode: "split", selfReview: false } });

  await execute(context, "plan");

  expect(context.calls.codex).toHaveLength(0);
  expect(context.calls.claude).toHaveLength(1);
  expect(context.calls.claude[0]?.model).toEqual({
    model: "opus",
    effort: "high",
  });
  expect(context.calls.claude[0]?.delegation).toBeUndefined();
  expect(context.calls.claude[0]?.threadId).toBeUndefined();
  expect(context.calls.claude[0]?.write).toBe(false);
});

test("a repair role running under the prepare runtime stage goes to Codex", async () => {
  const context = setup({ providers: { mode: "split", selfReview: false } });

  await execute(context, "repair", { runtimeStage: "prepare" });

  expect(context.calls.claude).toHaveLength(0);
  expect(context.calls.codex).toHaveLength(1);
  expect(context.calls.codex[0]?.model).toEqual({
    model: "gpt-6-luna",
    effort: "medium",
  });
  expect(context.calls.codex[0]?.delegation.stage).toBe("prepare");
});

test("claude only review runs on Claude and records a self review event", async () => {
  const context = setup({
    providers: { mode: "claude_only", selfReview: true },
  });

  await execute(context, "review");

  expect(context.calls.claude).toHaveLength(1);
  expect(context.calls.codex).toHaveLength(0);
  expect(
    context.store.events.list(context.task.id, 0).map((event) => event.type),
  ).toContain("review.self_review");
});

test("implement and repair runs on Claude are writable", async () => {
  const context = setup({ providers: { mode: "split", selfReview: false } });

  await execute(context, "implement");

  expect(context.calls.claude[0]?.write).toBe(true);
});

test("a task without providers keeps its stored Codex model", async () => {
  const context = setup();

  await execute(context, "plan");

  expect(context.calls.claude).toHaveLength(0);
  expect(context.calls.codex[0]?.model).toEqual({
    model: context.task.models.plan.model,
    effort: "high",
  });
});

test("a routed Codex model missing from the catalog fails as model_unavailable", async () => {
  const context = setup({
    providers: { mode: "codex_only", selfReview: true },
    catalog: ["gpt-6-luna"],
  });

  await expect(execute(context, "plan")).rejects.toThrow(
    "model_unavailable: gpt-6-astra",
  );
  expect(context.calls.codex).toHaveLength(0);
});

test("an unsupported Codex effort names the model and effort", async () => {
  const context = setup({
    providers: { mode: "codex_only", selfReview: true },
    catalog: ["gpt-6-astra"],
    efforts: ["medium"],
  });

  await expect(execute(context, "plan")).rejects.toThrow(
    "model_unavailable: gpt-6-astra does not support effort high",
  );
});

test("Claude runs receive command prefixes from the plan checks", async () => {
  const check = planFixture().checks[0]!;
  const context = setup({
    providers: { mode: "claude_only", selfReview: true },
    plan: planFixture({
      checks: [
        { ...check, id: "a", executable: "npm", args: ["test", "--silent"] },
        { ...check, id: "b", executable: "npx", args: ["vitest", "run"] },
        { ...check, id: "c", executable: "node", args: ["--test", "x.js"] },
        { ...check, id: "d", executable: "npm", args: ["test"] },
        { ...check, id: "e", executable: "bad,cmd", args: [] },
      ],
    }),
  });

  await execute(context, "implement");

  expect(context.calls.claude[0]?.allowedCommands).toEqual([
    "npm test",
    "npx vitest run",
  ]);
});

test("denied Claude tool requests become auto declined task events", async () => {
  const context = setup({
    providers: { mode: "claude_only", selfReview: true },
    plan: planFixture(),
    claudeEvents: [
      { type: "denied", data: { tool: "WebFetch", input: { url: "x" } } },
      {
        type: "started",
        data: { threadId: "session", turnId: "turn" },
      },
    ],
  });

  await execute(context, "implement");

  const events = context.store.events.list(context.task.id, 0);

  expect(
    events.find((event) => event.type === "approval.auto_declined")?.data,
  ).toEqual({ tool: "WebFetch", input: '{"url":"x"}' });
  expect(
    events.find((event) => event.type === "agent.started")?.data,
  ).toMatchObject({ provider: "claude", routeReason: "implement: default" });
  expect(context.store.runtimes.get(context.task.id)).toMatchObject({
    provider: "claude",
    routeReason: "implement: default",
    state: "stopped",
  });
  expect(context.store.runtimes.get(context.task.id)?.model).toEqual({
    model: "sonnet",
    effort: "medium",
  });
  expect(
    context.store.runtimes.get(context.task.id)?.parentModel,
  ).toBeUndefined();
});

test("a denied tool input over the limit is truncated in the event", async () => {
  const context = setup({
    providers: { mode: "claude_only", selfReview: true },
    plan: planFixture(),
    claudeEvents: [
      {
        type: "denied",
        data: { tool: "Write", input: { content: "x".repeat(5000) } },
      },
    ],
  });

  await execute(context, "implement");

  const data = context.store.events
    .list(context.task.id, 0)
    .find((event) => event.type === "approval.auto_declined")?.data as {
    tool: string;
    input: string;
    truncated: boolean;
  };

  expect(data.tool).toBe("Write");
  expect(data.truncated).toBe(true);
  expect(data.input).toHaveLength(2000);
  expect(data.input).toBe(
    JSON.stringify({ content: "x".repeat(5000) }).slice(0, 2000),
  );
});

test("a verify runtime stage with the review role goes to Codex in split mode", async () => {
  const context = setup({ providers: { mode: "split", selfReview: false } });

  await execute(context, "review", { runtimeStage: "verify" });

  expect(context.calls.claude).toHaveLength(0);
  expect(context.calls.codex).toHaveLength(1);
  expect(context.calls.codex[0]?.delegation.stage).toBe("verify");
});

test.each([
  ["claude_only plan stage", { mode: "claude_only", selfReview: true }, "plan"],
  ["a task without providers", undefined, "review"],
] as const)(
  "%s records no self review event",
  async (_name, providers, stage) => {
    const context = setup({ providers });

    await execute(context, stage);

    expect(
      context.store.events.list(context.task.id, 0).map((event) => event.type),
    ).not.toContain("review.self_review");
  },
);

test.each([
  ["model_unavailable: gpt-6-astra", "model_unavailable"],
  ["provider_unavailable: claude", "provider_unavailable"],
  ["something else", "something else"],
])("stage error %s ends blocked with reason %s", async (message, reason) => {
  const store = createRepositories(openStore(":memory:"));
  const created = store.tasks.create({
    repositoryId: "repo",
    title: "Feature",
    requirement: "New behavior",
    sourceCommit: "a".repeat(40),
    targetBranch: "main",
    deliveryMode: "local",
    models: Object.fromEntries(
      aiStages.map((aiStage) => [
        aiStage,
        { model: "gpt-6-astra", effort: "high" },
      ]),
    ) as Task["models"],
  });
  const running = store.tasks.update(
    created.id,
    created.revision,
    { status: "running", stage: "plan" },
    { type: "stage.started", data: {} },
  );
  const attempt: Attempt = {
    id: "attempt",
    taskId: running.id,
    stage: "plan",
    leaseEpoch: 1,
    status: "running",
    output: null,
    model: null,
    bundleHash: null,
    threadId: null,
    turnId: null,
    fingerprint: null,
  };
  store.attempts.put(attempt.id, attempt);

  await executeStageAttempt({
    store,
    handlers: {
      plan: async () => {
        throw new Error(message);
      },
    } as never,
    storyService: { listStoryRuns: () => [] } as unknown as StoryService,
    bootId: null,
    queuedTask: running,
    runningTask: running,
    attempt,
    entry: {
      taskId: running.id,
      abort: new AbortController(),
      promise: Promise.resolve(),
      stop: null,
    },
    signal: new AbortController().signal,
    hasLostLease: () => false,
    runtime: systemRuntime,
  });

  expect(store.tasks.get(running.id)).toMatchObject({
    status: "blocked",
    reason,
  });
});
