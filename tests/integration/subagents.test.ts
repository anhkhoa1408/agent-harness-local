import { test, expect } from "vitest";
import { PassThrough } from "node:stream";
import { CodexClient } from "../../src/infrastructure/codex/client";
import type { DelegatedStageInput } from "../../src/infrastructure/codex/types";
import { JsonRpc, type RpcMessage } from "../../src/infrastructure/codex/rpc";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { durableSpawnEvidence } from "../../src/infrastructure/codex/spawn-evidence";

function fixture(
  options: {
    bad?: string;
    pending?: boolean;
    unconfirmed?: boolean;
    delayed?: boolean;
    childStartupError?: string;
    childStartupFailures?: number;
    rolloutPath?: string;
    pendingStart?: boolean;
    onStart?: () => void;
    completionRace?: boolean;
    nativeInteraction?: boolean;
    parentError?: string;
    staleSettingsReads?: number;
    childCommentary?: string;
  } = {},
) {
  const input = new PassThrough(),
    output = new PassThrough(),
    sent: RpcMessage[] = [];
  let parentStatus = "inProgress",
    childStatus = options.pending ? "inProgress" : "completed";
  let resumeCount = 0;
  let settingsUpdated = false;
  let staleSettingsReads = options.staleSettingsReads ?? 0;
  let oldStatus = "completed";
  let accepted = !options.pendingStart,
    raced = false;
  const envelope = { stage: "analyze", attemptId: "a1", result: { ok: true } };
  const notify = (method: string, params: unknown) =>
    output.write(JSON.stringify({ method, params }) + "\n");
  const child = (id = "child") => ({
    id,
    parentThreadId: options.bad === "identity" ? "stranger" : "parent",
    status: { type: childStatus === "inProgress" ? "active" : "idle" },
    turns: [
      {
        id: "child-turn",
        status: childStatus,
        items: [
          {
            type: "agentMessage",
            phase: "final_answer",
            text: options.bad === "json" ? "invalid" : JSON.stringify(envelope),
          },
          ...(options.childCommentary
            ? [
                {
                  type: "agentMessage",
                  phase: "commentary",
                  text: options.childCommentary,
                },
              ]
            : []),
        ],
      },
    ],
  });
  input.on("data", (chunk) => {
    const currentMessage = JSON.parse(String(chunk));
    sent.push(currentMessage);
    if (!currentMessage.method || !currentMessage.id) return;

    if (
      options.bad === "preflight" &&
      currentMessage.method === "thread/list"
    ) {
      output.write(
        JSON.stringify({
          id: currentMessage.id,
          error: { code: -32000, message: "cannot read runtime tree" },
        }) + "\n",
      );

      return;
    }

    if (currentMessage.method === "turn/start" && options.pendingStart) {
      options.onStart?.();
      setTimeout(() => {
        accepted = true;
        output.write(
          JSON.stringify({
            id: currentMessage.id,
            result: { turn: { id: "parent-turn" } },
          }) + "\n",
        );
      }, 15);

      return;
    }

    if (
      currentMessage.method === "thread/resume" &&
      currentMessage.params.threadId === "child" &&
      options.delayed &&
      resumeCount++ < (options.childStartupFailures ?? 2)
    ) {
      output.write(
        JSON.stringify({
          id: currentMessage.id,
          error: {
            code: -32000,
            message:
              options.childStartupError ??
              "no rollout found for thread id child",
          },
        }) + "\n",
      );

      return;
    }

    let result: unknown = {};
    if (currentMessage.method === "thread/settings/update")
      settingsUpdated = true;

    if (
      currentMessage.method === "thread/start" ||
      currentMessage.method === "thread/resume"
    ) {
      const isChild = currentMessage.params.threadId === "child";
      const staleSettings =
        !isChild && settingsUpdated && staleSettingsReads-- > 0;
      result = {
        thread: isChild
          ? child()
          : {
              id: "parent",
              path: options.rolloutPath,
              status: {
                type: options.bad === "active-parent" ? "active" : "idle",
              },
              turns:
                options.bad === "active-parent"
                  ? [{ id: "old-turn", status: "inProgress" }]
                  : [],
            },
        model: isChild && options.bad === "model" ? "wrong" : "gpt-6-luna",
        reasoningEffort:
          options.bad === "effort" && isChild ? "high" : "medium",
        cwd: "/fixture",
        approvalPolicy: "never",
        sandbox: {
          type:
            (isChild && options.bad === "sandbox") ||
            (!isChild &&
              options.bad === "sticky-sandbox" &&
              (!settingsUpdated || staleSettings))
              ? "workspaceWrite"
              : "readOnly",
          networkAccess: false,
        },
      };
    }

    if (currentMessage.method === "thread/list")
      result = {
        data:
          options.bad === "reuse"
            ? [{ id: "old", parentThreadId: "parent" }]
            : [],
        nextCursor: null,
      };
    if (currentMessage.method === "thread/read")
      result = {
        thread:
          currentMessage.params.threadId === "parent"
            ? {
                id: "parent",
                turns: accepted
                  ? [{ id: "parent-turn", status: parentStatus, items: [] }]
                  : [],
              }
            : child(),
      };
    if (
      currentMessage.method === "thread/read" &&
      currentMessage.params.threadId === "old"
    )
      result = {
        thread: {
          id: "old",
          turns: [{ id: "old-turn", status: oldStatus, items: [] }],
        },
      };
    if (currentMessage.method === "turn/start")
      result = { turn: { id: "parent-turn" } };
    output.write(JSON.stringify({ id: currentMessage.id, result }) + "\n");

    if (
      currentMessage.method === "thread/read" &&
      currentMessage.params.threadId === "child" &&
      options.completionRace &&
      !raced
    ) {
      raced = true;
      childStatus = "completed";
      notify("turn/completed", {
        threadId: "child",
        turn: { id: "child-turn", status: "completed" },
      });
    }

    if (currentMessage.method === "turn/start")
      setTimeout(() => {
        if (options.parentError) {
          parentStatus = "failed";
          notify("turn/completed", {
            threadId: "parent",
            turn: {
              id: "parent-turn",
              status: "failed",
              error: { message: options.parentError },
            },
          });

          return;
        }

        notify("item/started", {
          threadId: "parent",
          turnId: "parent-turn",
          item: { type: "userMessage" },
        });

        if (options.bad !== "missing") {
          if (!options.rolloutPath)
            notify("rawResponseItem/completed", {
              threadId: "parent",
              turnId: "parent-turn",
              item: {
                type: "function_call",
                name: "spawn_agent",
                call_id: "spawn",
                arguments: JSON.stringify({
                  task_name: "analyze_a1",
                  fork_turns: options.bad === "context" ? "all" : "none",
                  model: "gpt-6-luna",
                  reasoning_effort: "medium",
                  message:
                    options.bad === "message"
                      ? "wrong stage or full history"
                      : options.bad === "no-message"
                        ? undefined
                        : "gAAAAABmock_ciphertext_from_native_runtime==",
                }),
              },
            });
          notify("item/completed", {
            threadId: "parent",
            turnId: "parent-turn",
            item: {
              id: "spawn",
              type: "subAgentActivity",
              kind: "started",
              agentThreadId: "child",
            },
          });
        }

        if (options.pending && !options.completionRace) return;

        if (options.bad === "reuse") {
          oldStatus = "inProgress";
          notify(
            options.nativeInteraction ? "item/completed" : "item/started",
            {
              threadId: "parent",
              item: options.nativeInteraction
                ? {
                    type: "subAgentActivity",
                    kind: "interacted",
                    agentThreadId: "old",
                  }
                : {
                    type: "collabAgentToolCall",
                    tool: "followupTask",
                    receiverThreadIds: ["old"],
                  },
            },
          );
        }

        if (options.bad === "extra")
          notify("item/completed", {
            threadId: "parent",
            item: {
              id: "spawn2",
              type: "subAgentActivity",
              kind: "started",
              agentThreadId: "extra",
            },
          });
        if (options.bad === "grandchild")
          notify("item/completed", {
            threadId: "child",
            item: {
              id: "spawn2",
              type: "subAgentActivity",
              kind: "started",
              agentThreadId: "extra",
            },
          });
        notify("item/completed", {
          threadId: "parent",
          turnId: "parent-turn",
          item: {
            type: "agentMessage",
            phase: "final_answer",
            text: JSON.stringify(
              options.bad === "mismatch"
                ? { stage: "plan", attemptId: "a1" }
                : { stage: "analyze", attemptId: "a1" },
            ),
          },
        });
        parentStatus = "completed";
        notify("turn/completed", {
          threadId: "parent",
          turn: { id: "parent-turn", status: parentStatus },
        });
      }, 0);
    if (currentMessage.method === "turn/interrupt" && !options.unconfirmed)
      setTimeout(() => {
        if (currentMessage.params.threadId === "parent")
          parentStatus = "interrupted";
        else if (currentMessage.params.threadId === "old")
          oldStatus = "interrupted";
        else childStatus = "interrupted";
        notify("turn/completed", {
          threadId: currentMessage.params.threadId,
          turn: { id: currentMessage.params.turnId, status: "interrupted" },
        });
      }, 0);
  });
  const client = new CodexClient(new JsonRpc(output, input), {
    interruptTimeoutMs: 35,
  });
  const agentInput = {
    cwd: "/fixture",
    model: { model: "gpt-6-luna", effort: "medium" },
    instructions: "stage instructions",
    prompt: "input",
    outputSchema: { type: "object" },
    write: false,
    executionMode: "auto",
    delegation: {
      stage: "analyze",
      attemptId: "a1",
      packetPath: "/packets/a1.json",
    },
  } as DelegatedStageInput;

  return { client, agentInput, sent, notify };
}

test("fallback diagnostics in child commentary do not replace the stage JSON result", async () => {
  const setup = fixture({ childCommentary: "context_mode_unavailable" });

  try {
    const events: import("../../src/infrastructure/codex/types").AgentEvent[] =
      [];
    const run = await setup.client.runDelegatedStage(
      setup.agentInput,
      (agentEvent) => events.push(agentEvent),
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
    expect(
      events.filter((currentEvent) => currentEvent.type === "diagnostic"),
    ).toEqual([
      { type: "diagnostic", data: { code: "context_mode_unavailable" } },
    ]);
  } finally {
    await setup.client.close();
  }
});

test("retains the actual parent runtime failure instead of hiding it as agent_failed", async () => {
  const message = "invalid_json_schema: Missing 'stories'";
  const setup = fixture({ parentError: message });

  try {
    await expect(
      setup.client.runDelegatedStage(
        setup.agentInput,
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow(message);
  } finally {
    await setup.client.close();
  }
});

test("native stage uses a persistent parent and verified clean-context child evidence", async () => {
  const setup = fixture();

  try {
    const events: import("../../src/infrastructure/codex/types").AgentEvent[] =
      [];
    const run = await setup.client.runDelegatedStage(
      setup.agentInput,
      (agentEvent) => events.push(agentEvent),
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
    expect(run).toMatchObject({
      threadId: "parent",
      child: {
        threadId: "child",
        turnId: "child-turn",
        model: setup.agentInput.model,
      },
    });
    expect(events.some((currentEvent) => currentEvent.type === "child")).toBe(
      true,
    );
    expect(
      setup.sent.find((rpcMessage) => rpcMessage.method === "turn/start")!
        .params.outputSchema,
    ).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["stage", "attemptId"],
      properties: {
        stage: { type: "string", const: "analyze" },
        attemptId: { type: "string", const: "a1" },
      },
    });
    expect(
      setup.sent.find((rpcMessage) => rpcMessage.method === "thread/start")!
        .params,
    ).toMatchObject({
      model: "gpt-6-luna",
      sandbox: "read-only",
      experimentalRawEvents: true,
      config: { "features.multi_agent_v2": true },
    });
    await setup.client.runDelegatedStage(
      { ...setup.agentInput, threadId: "parent" },
      () => {},
      new AbortController().signal,
    );
    expect(
      setup.sent.filter((rpcMessage) => rpcMessage.method === "thread/start"),
    ).toHaveLength(1);
    expect(
      setup.sent.filter((rpcMessage) => rpcMessage.method === "turn/start")[0]
        .params.input[0].text,
    ).toContain("/packets/a1.json");
    expect(
      setup.sent.filter((rpcMessage) => rpcMessage.method === "turn/start")[0]
        .params.input[0].text,
    ).not.toContain("stage instructions");
  } finally {
    await setup.client.close();
  }
});

test.each([
  "missing",
  "mismatch",
  "identity",
  "model",
  "effort",
  "sandbox",
  "context",
  "json",
  "extra",
  "grandchild",
  "message",
  "no-message",
])("rejects unsafe or fabricated child evidence: %s", async (bad) => {
  const setup = fixture({ bad });

  try {
    await expect(
      setup.client.runDelegatedStage(
        setup.agentInput,
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow();
  } finally {
    await setup.client.close();
  }
});

test.each([false, true])(
  "cancel interrupts both parent and child; acknowledgement alone is insufficient (%s)",
  async (unconfirmed) => {
    const setup = fixture({ pending: true, unconfirmed }),
      abort = new AbortController();

    try {
      const outcome = setup.client.runDelegatedStage(
        setup.agentInput,
        (agentEvent) => {
          if (agentEvent.type === "child") abort.abort();
        },
        abort.signal,
      );
      await expect(outcome).rejects.toThrow(
        unconfirmed ? "runtime_state_unknown" : "interrupted",
      );
      expect(
        new Set(
          setup.sent
            .filter((rpcMessage) => rpcMessage.method === "turn/interrupt")
            .map((rpcMessage) => rpcMessage.params.threadId),
        ),
      ).toEqual(new Set(["parent", "child"]));
    } finally {
      await setup.client.close();
    }
  },
);

test.each([
  "list_turns is not supported yet",
  "failed to read thread: thread-store internal error: failed to read session metadata /codex/sessions/child.jsonl: rollout at /codex/sessions/child.jsonl is empty",
])(
  "child startup race does not interrupt a valid stage: %s",
  async (childStartupError) => {
    const setup = fixture({
      delayed: true,
      childStartupError,
    });

    try {
      await expect(
        setup.client.runDelegatedStage(
          setup.agentInput,
          () => {},
          new AbortController().signal,
        ),
      ).resolves.toMatchObject({
        result: { ok: true },
        child: { threadId: "child" },
      });
    } finally {
      await setup.client.close();
    }
  },
);

test("child metadata corruption is rejected without startup retries", async () => {
  const setup = fixture({
    delayed: true,
    childStartupError:
      "failed to read thread: thread-store internal error: invalid session metadata",
    childStartupFailures: Infinity,
  });

  try {
    await expect(
      setup.client.runDelegatedStage(
        setup.agentInput,
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(
      setup.sent.filter(
        (rpcMessage) =>
          rpcMessage.method === "thread/resume" &&
          rpcMessage.params.threadId === "child",
      ),
    ).toHaveLength(1);
  } finally {
    await setup.client.close();
  }
});

test("persistent child startup error keeps runtime excluded instead of accepting output", async () => {
  const setup = fixture({
    delayed: true,
    childStartupError: "list_turns is not supported yet",
    childStartupFailures: Infinity,
    unconfirmed: true,
    pending: true,
  });

  try {
    await expect(
      setup.client.runDelegatedStage(
        setup.agentInput,
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("runtime_state_unknown");
  } finally {
    await setup.client.close();
  }
});

test("already cancelled input does not start a parent", async () => {
  const setup = fixture(),
    abort = new AbortController();
  abort.abort();

  try {
    await expect(
      setup.client.runDelegatedStage(setup.agentInput, () => {}, abort.signal),
    ).rejects.toThrow("interrupted");
    expect(setup.sent).toHaveLength(0);
  } finally {
    await setup.client.close();
  }
});

test.each([false, true])(
  "parent cannot reactivate a previous stage child; cancellation includes that writer (native=%s)",
  async (nativeInteraction) => {
    const setup = fixture({ bad: "reuse", nativeInteraction });

    try {
      await expect(
        setup.client.runDelegatedStage(
          setup.agentInput,
          () => {},
          new AbortController().signal,
        ),
      ).rejects.toThrow("subagent_reuse_violation");
      expect(
        setup.sent.some(
          (rpcMessage) =>
            rpcMessage.method === "turn/interrupt" &&
            rpcMessage.params.threadId === "old",
        ),
      ).toBe(true);
    } finally {
      await setup.client.close();
    }
  },
);

test("failure to inspect a resumed parent's tree retains unknown writer exclusion", async () => {
  const setup = fixture({ bad: "preflight" });

  try {
    await expect(
      setup.client.runDelegatedStage(
        { ...setup.agentInput, threadId: "parent" },
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("runtime_state_unknown");
    expect(
      setup.sent.some((rpcMessage) => rpcMessage.method === "turn/start"),
    ).toBe(false);
  } finally {
    await setup.client.close();
  }
});

test("unreadable runtime rollout evidence rejects without unhandled stream errors", async () => {
  await expect(
    durableSpawnEvidence(
      "/private/tmp/harness-rollout-does-not-exist.jsonl",
      "turn",
      "spawn",
      20,
    ),
  ).rejects.toThrow();
});

test("cancellation waits for a pending turn/start before confirming the parent stopped", async () => {
  const abort = new AbortController();
  const setup = fixture({
    pendingStart: true,
    onStart: () => setTimeout(() => abort.abort(), 0),
  });

  try {
    await expect(
      setup.client.runDelegatedStage(setup.agentInput, () => {}, abort.signal),
    ).rejects.toThrow("interrupted");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      setup.sent.some(
        (rpcMessage) =>
          rpcMessage.method === "turn/interrupt" &&
          rpcMessage.params.threadId === "parent",
      ),
    ).toBe(true);
  } finally {
    await setup.client.close();
  }
});

test("child completion while its status is being read cannot lose the verification wakeup", async () => {
  const setup = fixture({ pending: true, completionRace: true });

  try {
    const run = await setup.client.runDelegatedStage(
      setup.agentInput,
      () => {},
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
  } finally {
    await setup.client.close();
  }
});

test("spawn event can precede durable child rollout creation", async () => {
  const setup = fixture({ delayed: true });

  try {
    const run = await setup.client.runDelegatedStage(
      setup.agentInput,
      () => {},
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
  } finally {
    await setup.client.close();
  }
});

test("an existing active parent is excluded before another turn can start", async () => {
  const setup = fixture({ bad: "active-parent" });

  try {
    await expect(
      setup.client.runDelegatedStage(
        { ...setup.agentInput, threadId: "parent" },
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("runtime_state_unknown");
    expect(
      setup.sent.some((rpcMessage) => rpcMessage.method === "turn/start"),
    ).toBe(false);
  } finally {
    await setup.client.close();
  }
});

test("loaded parent permissions are updated and verified before review can spawn", async () => {
  const setup = fixture({ bad: "sticky-sandbox" });

  try {
    const run = await setup.client.runDelegatedStage(
      { ...setup.agentInput, threadId: "parent" },
      () => {},
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
    expect(
      setup.sent.find(
        (rpcMessage) => rpcMessage.method === "thread/settings/update",
      )!.params,
    ).toMatchObject({
      sandboxPolicy: { type: "readOnly", networkAccess: false },
      cwd: "/fixture",
    });
    expect(
      setup.sent.findIndex(
        (rpcMessage) => rpcMessage.method === "thread/settings/update",
      ),
    ).toBeLessThan(
      setup.sent.findIndex((rpcMessage) => rpcMessage.method === "turn/start"),
    );
  } finally {
    await setup.client.close();
  }
});

test("an acknowledged settings update can be briefly stale; spawn waits for verified permissions", async () => {
  const setup = fixture({ bad: "sticky-sandbox", staleSettingsReads: 2 });

  try {
    const run = await setup.client.runDelegatedStage(
      { ...setup.agentInput, threadId: "parent" },
      () => {},
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
    const updateIndex = setup.sent.findIndex(
      (rpcMessage) => rpcMessage.method === "thread/settings/update",
    );
    const startIndex = setup.sent.findIndex(
      (rpcMessage) => rpcMessage.method === "turn/start",
    );
    expect(
      setup.sent
        .slice(updateIndex + 1, startIndex)
        .filter((rpcMessage) => rpcMessage.method === "thread/resume"),
    ).toHaveLength(3);
  } finally {
    await setup.client.close();
  }
});

test("persistent settings mismatch never starts a parent turn", async () => {
  const setup = fixture({
    bad: "sticky-sandbox",
    staleSettingsReads: Infinity,
  });

  try {
    await expect(
      setup.client.runDelegatedStage(
        { ...setup.agentInput, threadId: "parent" },
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("subagent_capability_unavailable");
    expect(
      setup.sent.some((rpcMessage) => rpcMessage.method === "turn/start"),
    ).toBe(false);
  } finally {
    await setup.client.close();
  }
});

test("resumed local parent verifies native spawn from its durable rollout when raw streaming is absent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harness-spawn-evidence-")),
    rolloutPath = join(dir, "rollout.jsonl");
  await writeFile(
    rolloutPath,
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "function_call",
        name: "spawn_agent",
        call_id: "spawn",
        internal_chat_message_metadata_passthrough: { turn_id: "parent-turn" },
        arguments: JSON.stringify({
          task_name: "analyze_a1",
          fork_turns: "none",
          model: "gpt-6-luna",
          reasoning_effort: "medium",
          message: "gAAAAABmock_ciphertext_from_native_runtime==",
        }),
      },
    }) + "\n",
  );
  const setup = fixture({ rolloutPath });

  try {
    const run = await setup.client.runDelegatedStage(
      { ...setup.agentInput, threadId: "parent" },
      () => {},
      new AbortController().signal,
    );
    expect(run.result).toEqual({ ok: true });
  } finally {
    await setup.client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
