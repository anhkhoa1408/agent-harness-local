# Provider Router Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run Claude (discover/analyze/plan/implement/repair) and Codex (review, verify image check, prepare conflict) through their official CLIs. Resolve a provider fallback once at run start. Let a pure router choose model and effort for each attempt. Remove the Settings page.

**Architecture:** Two pure domain policies (`model-router.ts`, `provider-policy.ts`) decide model/effort and provider. `StageAgentExecutor` selects the provider for the runtime stage. It calls the existing Codex delegated path, or a new `ClaudeCliClient` that spawns `claude -p`. Availability is checked once when a run starts, and the result is stored on the task.

**Tech Stack:** TypeScript (strict, ESM), Node.js `>=24.18.0 <25`, Vitest, Next.js 16 (read `node_modules/next/dist/docs/` before touching UI), Zod validation adapters, SQLite store.

**Spec:** [2026-12-12-provider-router-design.md](../specs/2026-12-12-provider-router-design.md)

## Global Constraints

- Follow `rules/backend-coding-conventions.md`: domain is pure; application owns ports; infrastructure owns process/RPC; constants are classes with `static readonly` and private constructors; no new DI framework.
- No abbreviated names; blank lines around blocks and before `return` (user code style).
- Default provider per runtime stage: Claude = discover, analyze, plan, implement, repair; Codex = review, verify (image check), prepare (conflict).
- Fallback only at run start (and on Resume at a stage boundary). Never switch provider mid-stage.
- Only one provider ready: it runs every AI stage; review still runs, emits `self_review` event, no approval wait.
- No provider ready: `blocked`, reason `provider_unavailable`.
- Router chooses model + effort only, never provider. Tiers: `strong` / `standard`. Claude `strong` = Opus, `standard` = Sonnet. Codex `strong` = `gpt-6-astra`, `standard` = `gpt-6-luna`.
- Model unavailable: `blocked`, reason `model_unavailable`; never downgrade tier.
- Never read, store or log tokens. Login is done by the user with each CLI.
- Worker/runner still runs tests and commit/push/PR; no model call there.
- Settings page and `/api/settings` are removed. Execution mode moves to the create-task form, default `manual`.
- Tests: write tests for the new behavior only. Run affected tests, `npm run typecheck`, `npm run lint`.

## Decision: Claude permissions (chosen 2026-12-12: A)

Manual mode routes tool approvals to the dashboard through Codex app-server RPC. `claude -p` has no equivalent RPC. Options considered:

- **A (recommended for v1):** Claude stages always run with a fixed allow-list (`--permission-mode acceptEdits` plus `--allowedTools` limited to read/edit/run inside the worktree). Any other tool is denied. Harness records `approval.auto_declined`, the same as Auto mode. Manual mode then applies only to Codex stages. The dashboard shows a note about this.
- **B:** Bridge Claude permission prompts to the dashboard with `--permission-prompt-tool` and a local MCP server. Adds about 2–3 days.

The user chose **A**. This plan implements A.

---

### Task 0: Verify Claude CLI contract (spike, no production code)

**Files:**

- Create: `docs/verification/2026-12-12-claude-cli.md`

The plan depends on CLI flags that change between versions. Verify each one on this machine and record the exact command, version and output in the verification file.

- [ ] **Step 1:** Run `claude --version` and record it.
- [ ] **Step 2:** Find the auth status command. Try `claude auth status`. If it does not exist, record a cheap read-only probe instead, for example `claude -p "ok" --output-format json --max-turns 1`, and the exact stderr/exit code when logged out (run it with `HOME` pointed at an empty temp directory).
- [ ] **Step 3:** Confirm these flags with `claude --help` and one real run: `-p`, `--output-format stream-json`, `--verbose`, `--model <alias>`, `--permission-mode`, `--allowedTools`, `--append-system-prompt`, `--json-schema` (structured output), `--effort` (or the equivalent setting). For any flag that does not exist, record the replacement.
- [ ] **Step 4:** Record the stream-json event shapes for: init (session id), assistant text, tool use, final `result` (structured output field, usage, `is_error`).
- [ ] **Step 5:** Record whether `--model opus` / `--model sonnet` aliases work. If a model list command exists, record it.
- [ ] **Step 6:** Update Task 3 constants (`ClaudeCliFlag`) and the parser in Task 3 to match the recorded output. Commit.

```bash
git add docs/verification/2026-12-12-claude-cli.md
git commit -m "docs: record claude cli contract for provider router"
```

---

### Task 1: Model router (domain)

**Files:**

- Create: `src/domain/model-router.ts`
- Create: `src/domain/constants/model-tier.ts`
- Create: `src/domain/constants/provider.ts`
- Test: `tests/unit/model-router.test.ts`

**Interfaces:**

- Produces:
  - `Provider` class: `Provider.CLAUDE = "claude"`, `Provider.CODEX = "codex"`, `Provider.ALL`; type `ProviderId`.
  - `ModelTier` class: `STRONG`, `STANDARD`, `MODELS: Record<ProviderId, Record<"strong" | "standard", string>>`.
  - `type RouteInput = { stage: AiStage; runtimeStage: Stage; provider: ProviderId; areaCount: number; criterionCount: number; hasNewDependency: boolean; hasMigration: boolean; securitySensitive: boolean; diffLineCount: number; repairRound: number; isReplan: boolean }`
  - `type Route = { model: string; effort: "medium" | "high"; tier: "strong" | "standard"; reason: string }`
  - `function routeModel(input: RouteInput): Route`

- [ ] **Step 1: Write the failing test**

```ts
import { test, expect } from "vitest";
import { routeModel, type RouteInput } from "../../src/domain/model-router";

const base: RouteInput = {
  stage: "plan",
  runtimeStage: "plan",
  provider: "claude",
  areaCount: 2,
  criterionCount: 3,
  hasNewDependency: false,
  hasMigration: false,
  securitySensitive: false,
  diffLineCount: 0,
  repairRound: 0,
  isReplan: false,
};

test("plan uses strong tier and high effort by default", () => {
  expect(routeModel(base)).toMatchObject({
    model: "opus",
    tier: "strong",
    effort: "high",
  });
});

test("small plan uses medium effort but keeps strong tier", () => {
  expect(routeModel({ ...base, areaCount: 1 })).toMatchObject({
    tier: "strong",
    effort: "medium",
  });
});

test("implement is standard medium unless the plan is wide or migrates", () => {
  const implement = {
    ...base,
    stage: "implement",
    runtimeStage: "implement",
  } as const;

  expect(routeModel({ ...implement, areaCount: 1 })).toMatchObject({
    model: "sonnet",
    effort: "medium",
  });
  expect(routeModel({ ...implement, areaCount: 3 })).toMatchObject({
    model: "opus",
    effort: "high",
  });
  expect(
    routeModel({ ...implement, areaCount: 1, hasMigration: true }),
  ).toMatchObject({
    effort: "high",
  });
});

test("repair escalates from round 3", () => {
  const repair = { ...base, stage: "repair", runtimeStage: "repair" } as const;

  expect(routeModel({ ...repair, repairRound: 2 })).toMatchObject({
    tier: "standard",
    effort: "medium",
  });
  expect(routeModel({ ...repair, repairRound: 3 })).toMatchObject({
    tier: "strong",
    effort: "high",
  });
});

test("review on codex escalates for large or sensitive diffs", () => {
  const review = {
    ...base,
    stage: "review",
    runtimeStage: "review",
    provider: "codex",
  } as const;

  expect(routeModel({ ...review, diffLineCount: 100 })).toMatchObject({
    model: "gpt-6-luna",
    effort: "medium",
  });
  expect(routeModel({ ...review, diffLineCount: 800 })).toMatchObject({
    model: "gpt-6-astra",
    effort: "high",
  });
  expect(routeModel({ ...review, securitySensitive: true })).toMatchObject({
    effort: "high",
  });
});

test("discover and analyze are standard medium", () => {
  for (const stage of ["discover", "analyze"] as const)
    expect(routeModel({ ...base, stage, runtimeStage: stage })).toMatchObject({
      tier: "standard",
      effort: "medium",
    });
});

test("reason explains the chosen rule", () => {
  expect(
    routeModel({
      ...base,
      stage: "repair",
      runtimeStage: "repair",
      repairRound: 4,
    }).reason,
  ).toContain("repair round 4");
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/model-router.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Write constants**

`src/domain/constants/provider.ts`:

```ts
export class Provider {
  private constructor() {}
  static readonly CLAUDE = "claude" as const;
  static readonly CODEX = "codex" as const;
  static readonly ALL = [Provider.CLAUDE, Provider.CODEX] as const;
}

export type ProviderId = (typeof Provider.ALL)[number];
```

`src/domain/constants/model-tier.ts`:

```ts
import type { ProviderId } from "./provider";

export class ModelTier {
  private constructor() {}
  static readonly STRONG = "strong" as const;
  static readonly STANDARD = "standard" as const;
  // Large-diff threshold for review escalation.
  static readonly LARGE_DIFF_LINES = 500 as const;
  static readonly WIDE_PLAN_AREAS = 3 as const;
  static readonly REPAIR_ESCALATION_ROUND = 3 as const;
  static readonly MODELS: Record<
    ProviderId,
    Record<"strong" | "standard", string>
  > = {
    claude: { strong: "opus", standard: "sonnet" },
    codex: { strong: "gpt-6-astra", standard: "gpt-6-luna" },
  };
}
```

- [ ] **Step 4: Write router**

`src/domain/model-router.ts`:

```ts
import { ModelTier } from "./constants/model-tier";
import { PipelineStage } from "./constants/pipeline-stage";
import type { ProviderId } from "./constants/provider";
import type { AiStage, Stage } from "./contracts";

export type RouteInput = {
  stage: AiStage;
  runtimeStage: Stage;
  provider: ProviderId;
  areaCount: number;
  criterionCount: number;
  hasNewDependency: boolean;
  hasMigration: boolean;
  securitySensitive: boolean;
  diffLineCount: number;
  repairRound: number;
  isReplan: boolean;
};

export type Route = {
  model: string;
  effort: "medium" | "high";
  tier: "strong" | "standard";
  reason: string;
};

type Decision = Omit<Route, "model">;

function decide(input: RouteInput): Decision {
  if (input.stage === PipelineStage.PLAN) {
    const small = input.areaCount <= 1 && !input.hasNewDependency;

    return {
      tier: "strong",
      effort: small ? "medium" : "high",
      reason: small ? "plan: single area, no new dependency" : "plan: default",
    };
  }

  if (input.stage === PipelineStage.IMPLEMENT) {
    const wide =
      input.areaCount >= ModelTier.WIDE_PLAN_AREAS || input.hasMigration;

    return wide
      ? {
          tier: "strong",
          effort: "high",
          reason: "implement: wide plan or migration",
        }
      : { tier: "standard", effort: "medium", reason: "implement: default" };
  }

  if (input.stage === PipelineStage.REPAIR) {
    const escalated = input.repairRound >= ModelTier.REPAIR_ESCALATION_ROUND;

    return escalated
      ? {
          tier: "strong",
          effort: "high",
          reason: `repair round ${input.repairRound}: escalated`,
        }
      : {
          tier: "standard",
          effort: "medium",
          reason: `repair round ${input.repairRound}`,
        };
  }

  if (input.stage === PipelineStage.REVIEW) {
    const heavy =
      input.diffLineCount > ModelTier.LARGE_DIFF_LINES ||
      input.securitySensitive;

    return heavy
      ? {
          tier: "strong",
          effort: "high",
          reason: "review: large or security-sensitive diff",
        }
      : { tier: "standard", effort: "medium", reason: "review: default" };
  }

  return {
    tier: "standard",
    effort: "medium",
    reason: `${input.stage}: default`,
  };
}

export function routeModel(input: RouteInput): Route {
  const decision = decide(input);

  return {
    ...decision,
    model: ModelTier.MODELS[input.provider][decision.tier],
  };
}
```

- [ ] **Step 5: Run** `npx vitest run tests/unit/model-router.test.ts` — Expected: PASS.
- [ ] **Step 6: Commit** `git add src/domain/model-router.ts src/domain/constants/model-tier.ts src/domain/constants/provider.ts tests/unit/model-router.test.ts && git commit -m "feat(domain): add model and effort router"`

---

### Task 2: Provider policy (domain)

**Files:**

- Create: `src/domain/provider-policy.ts`
- Modify: `src/domain/constants/task-reason.ts` (add `PROVIDER_UNAVAILABLE`, `MODEL_UNAVAILABLE`)
- Test: `tests/unit/provider-policy.test.ts`

**Interfaces:**

- Consumes: `ProviderId` from Task 1.
- Produces:
  - `type Availability = "ready" | "unauthenticated" | "not_installed" | "unavailable"`
  - `type ProviderAssignment = { mode: "split" | "claude_only" | "codex_only"; selfReview: boolean }`
  - `function resolveProviders(availability: Record<ProviderId, Availability>): ProviderAssignment | null` (null = none ready)
  - `function providerForStage(runtimeStage: Stage, assignment: ProviderAssignment): ProviderId`

- [ ] **Step 1: Write the failing test**

```ts
import { test, expect } from "vitest";
import {
  resolveProviders,
  providerForStage,
} from "../../src/domain/provider-policy";

test("both ready splits roles", () => {
  const assignment = resolveProviders({ claude: "ready", codex: "ready" })!;

  expect(assignment).toEqual({ mode: "split", selfReview: false });
  for (const stage of [
    "discover",
    "analyze",
    "plan",
    "implement",
    "repair",
  ] as const)
    expect(providerForStage(stage, assignment)).toBe("claude");
  for (const stage of ["review", "verify", "prepare"] as const)
    expect(providerForStage(stage, assignment)).toBe("codex");
});

test("single provider runs everything and marks self review", () => {
  const claudeOnly = resolveProviders({
    claude: "ready",
    codex: "unauthenticated",
  })!;
  const codexOnly = resolveProviders({
    claude: "not_installed",
    codex: "ready",
  })!;

  expect(claudeOnly).toEqual({ mode: "claude_only", selfReview: true });
  expect(providerForStage("review", claudeOnly)).toBe("claude");
  expect(codexOnly).toEqual({ mode: "codex_only", selfReview: true });
  expect(providerForStage("plan", codexOnly)).toBe("codex");
});

test("no provider ready returns null", () => {
  expect(
    resolveProviders({ claude: "unavailable", codex: "unauthenticated" }),
  ).toBeNull();
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/provider-policy.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**

```ts
import { PipelineStage } from "./constants/pipeline-stage";
import { Provider, type ProviderId } from "./constants/provider";
import type { Stage } from "./contracts";

export type Availability =
  "ready" | "unauthenticated" | "not_installed" | "unavailable";
export type ProviderAssignment = {
  mode: "split" | "claude_only" | "codex_only";
  selfReview: boolean;
};

const codexStages: readonly Stage[] = [
  PipelineStage.REVIEW,
  PipelineStage.VERIFY,
  PipelineStage.PREPARE,
];

export function resolveProviders(
  availability: Record<ProviderId, Availability>,
): ProviderAssignment | null {
  const claudeReady = availability.claude === "ready";
  const codexReady = availability.codex === "ready";

  if (claudeReady && codexReady) return { mode: "split", selfReview: false };

  if (claudeReady) return { mode: "claude_only", selfReview: true };

  if (codexReady) return { mode: "codex_only", selfReview: true };

  return null;
}

export function providerForStage(
  runtimeStage: Stage,
  assignment: ProviderAssignment,
): ProviderId {
  if (assignment.mode === "claude_only") return Provider.CLAUDE;

  if (assignment.mode === "codex_only") return Provider.CODEX;

  return codexStages.includes(runtimeStage) ? Provider.CODEX : Provider.CLAUDE;
}
```

Add to `TaskReason`:

```ts
  static readonly PROVIDER_UNAVAILABLE = "provider_unavailable" as const;
  static readonly MODEL_UNAVAILABLE = "model_unavailable" as const;
```

(Before adding `MODEL_UNAVAILABLE`, run `rg -n "model_unavailable" src` and reuse an existing constant if one exists.)

- [ ] **Step 4: Run** test — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(domain): add provider assignment and fallback policy"`

---

### Task 3: Claude CLI client (infrastructure)

**Files:**

- Create: `src/infrastructure/claude/client.ts`
- Create: `src/infrastructure/claude/stream.ts` (parse stream-json lines into `AgentEvent`)
- Create: `src/infrastructure/claude/constants/claude-cli-flag.ts`
- Create: `src/infrastructure/claude/constants/claude-error-code.ts`
- Create: `tests/support/fake-claude.mjs` (fake binary)
- Test: `tests/integration/claude-cli.test.ts`

**Interfaces:**

- Consumes: `DirectTurnInput`, `AgentEvent`, `AgentRun` from `src/application/execution-contracts.ts`; `Availability` from Task 2; results of Task 0.
- Produces:
  - `class ClaudeCliClient { constructor(binary: string, spawnProcess = spawn); checkAvailability(signal?: AbortSignal): Promise<Availability>; runDirectTurn(input: DirectTurnInput, onEvent: (event: AgentEvent) => void, signal: AbortSignal): Promise<AgentRun> }`
  - `AgentRun.threadId` = Claude session id; `turnId` = session id; `child` is undefined.

Arguments built by `runDirectTurn` (verified against claude 2.1.319 in `docs/verification/2026-12-12-claude-cli.md`):

```ts
const args = [
  ClaudeCliFlag.PRINT, // "-p"
  input.prompt,
  ClaudeCliFlag.OUTPUT_FORMAT, // "--output-format"
  "stream-json",
  ClaudeCliFlag.VERBOSE, // "--verbose", required with stream-json in print mode
  ClaudeCliFlag.MODEL, // "--model"
  input.model.model, // alias "opus" | "sonnet" or full name
  ClaudeCliFlag.EFFORT, // "--effort": low | medium | high | xhigh | max (unknown values only warn, validate in the router)
  input.model.effort,
  ClaudeCliFlag.APPEND_SYSTEM_PROMPT, // "--append-system-prompt"
  input.instructions,
  ClaudeCliFlag.JSON_SCHEMA, // "--json-schema", inline JSON string
  JSON.stringify(input.outputSchema),
  ClaudeCliFlag.PERMISSION_MODE, // "--permission-mode"
  input.write ? "acceptEdits" : "plan", // valid: acceptEdits, auto, bypassPermissions, manual, dontAsk, plan
  ClaudeCliFlag.SETTING_SOURCES, // "--setting-sources", value "" : ignore user settings and hooks
  "",
  ClaudeCliFlag.STRICT_MCP_CONFIG, // "--strict-mcp-config" : no user MCP servers
  ClaudeCliFlag.TOOLS, // "--tools" : restricts which built-in tools exist
  (input.write ? ClaudeCliFlag.WRITE_TOOLS : ClaudeCliFlag.READ_TOOLS).join(
    ",",
  ),
  ClaudeCliFlag.ALLOWED_TOOLS, // "--allowedTools", variadic: keep it LAST so it cannot swallow other args
  ...(input.allowedCommands ?? []).map((command) => `Bash(${command}:*)`),
];
```

Notes from Task 0:

- Do NOT pass `--max-turns` (not in `--help`; a structured-output run needs about 4 turns and exits 1 with `subtype: "error_max_turns"` when the limit is hit). Use `--max-budget-usd` if a cap is needed.
- Structured output arrives in the final `result` line as `structured_output` (object); `result` is the same JSON as a string. The synthetic `StructuredOutput` tool_use/tool_result lines must not be emitted as tool events.
- Exit code is 0 when `result.is_error === false`, 1 otherwise. `subtype` stays `"success"` on API/auth errors, so check `is_error`.
- `READ_TOOLS = ["Read", "Glob", "Grep"]`; `WRITE_TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "Bash"]`. `--allowedTools` only pre-approves; `--tools` is what restricts (verification doc section 7). Without `--tools`, Bash runs even when not allowed.
- `DirectTurnInput` gains optional `allowedCommands?: string[]` (command prefixes such as `npm test`, taken from the approved plan's test-plan commands in Task 5). Each becomes `Bash(<prefix>:*)`. No entries means every non-read-only Bash command is denied. Read-only shell commands stay allowed (CLI default).
- Denials: for every entry of `result.permission_denials`, emit a `{ type: "denied", data: { tool: tool_name, input: tool_input } }` event. The executor (Task 5) records each as `approval.auto_declined`. The CLI also returns `tool_result` `This command requires approval` with `is_error: true` to the model.
- Add `denied` to the `AgentEvent` union in `src/application/execution-contracts.ts` as part of this task.
- Isolated runs cost about 0.034 USD; default-settings runs cost 0.11 to 0.20 USD.

Process is spawned with `cwd: input.cwd`, `signal` forwarded, stdin closed. Do not pass environment variables containing tokens; inherit `HOME` only so the CLI finds its own login.

Availability: run `claude auth status` (JSON on stdout, exit 0 logged in, exit 1 logged out). Parse stdout: `loggedIn: false` → `unauthenticated`.

Error mapping (`ClaudeErrorCode`):

- spawn `ENOENT` → availability `not_installed`.
- logged out: `claude auth status` → `{"loggedIn":false,...}` exit 1; during a run the `assistant` line has `error: "authentication_failed"` and the `result` line has `is_error: true`, `result: "Not logged in · Please run /login"`, `terminal_reason: "api_error"`, process exit 1, stderr empty → `unauthenticated`; during a run throw `Error("provider_unavailable: claude unauthenticated")`.
- model rejected: `result.is_error` with `api_error_status: 404` and text `There's an issue with the selected model (<model>)...` (stderr `[claude-code:unrecognized_model]`), or `api_error_status: 429` with text `... requires usage credits` → throw `Error("model_unavailable: <model>")`.
- final `result` with other `is_error`, missing `structured_output`, or invalid structured output → throw `Error("claude_output_invalid")`.

- [ ] **Step 1: Write fake binary** `tests/support/fake-claude.mjs`. It reads `FAKE_CLAUDE_MODE` (`ok`, `logged_out`, `bad_model`, `bad_output`) and prints the stream-json lines recorded in Task 0 (`system/init` with `session_id: "session-1"`, one `assistant` text content block, final `result` with `is_error: false`, `structured_output: { summary: "done" }`, `usage`). `logged_out` prints the auth-failure lines and exits 1; `auth status` mode prints `{"loggedIn":false}` and exits 1. It also writes the received argv as JSON to `FAKE_CLAUDE_ARGS_PATH`.
- [ ] **Step 2: Write failing tests** in `tests/integration/claude-cli.test.ts`:
  - `ok` mode: `runDirectTurn` returns `{ threadId: "session-1", result: { summary: "done" } }` and emits `started`, `message`, `completed` events in order.
  - argv contains `--model opus`, the effort, `--json-schema` with the schema, `--setting-sources ""`, `--strict-mcp-config`, `--tools`, and `acceptEdits` only when `write: true`. `Bash` is in `--tools` only when `write: true`; each `allowedCommands` entry becomes `Bash(<entry>:*)` after `--allowedTools`.
  - `denied` mode of the fake binary prints a `result` with one `permission_denials` entry: the client emits one `denied` event.
  - `logged_out` mode: `checkAvailability()` returns `"unauthenticated"`; `runDirectTurn` rejects with `provider_unavailable`.
  - missing binary path: `checkAvailability()` returns `"not_installed"`.
  - `bad_model`: rejects with `model_unavailable: opus`.
  - `bad_output`: rejects with `claude_output_invalid`.
  - abort signal: process is killed and the promise rejects.
- [ ] **Step 3: Run** `npx vitest run tests/integration/claude-cli.test.ts` — Expected: FAIL.
- [ ] **Step 4: Implement** `stream.ts` (pure line parser, returns `AgentEvent | { type: "result"; ... } | null`) and `client.ts` (spawn, line splitting, error mapping, abort with `finally` cleanup).
- [ ] **Step 5: Run** tests — Expected: PASS. Run `npx vitest run tests/unit/backend-boundaries.test.ts` — Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(infra): add claude cli client"`

---

### Task 4: Availability port and run-start resolution

**Files:**

- Create: `src/application/providers/index.ts`
- Modify: `src/domain/contracts.ts` (add optional `providers?: ProviderAssignment` to `Task`)
- Modify: `src/application/constants/event-type.ts` (add `PROVIDER_RESOLVED = "provider.resolved"`, `SELF_REVIEW = "review.self_review"`)
- Modify: the `start` and `resume` command handler (locate with `rg -n "\"start\"|\"resume\"" src/application/pipeline`)
- Modify: `src/bootstrap/start-worker.ts` (wire `ClaudeCliClient` and Codex availability)
- Test: `tests/unit/provider-resolution.test.ts`

**Interfaces:**

- Consumes: `resolveProviders`, `Availability` (Task 2); `ClaudeCliClient.checkAvailability` (Task 3); `CodexLogin.status()` (existing, `src/infrastructure/codex/login.ts:28`).
- Produces:
  - `interface ProviderAvailabilityPort { check(provider: ProviderId, signal?: AbortSignal): Promise<Availability> }`
  - `class ProviderResolution { constructor(port: ProviderAvailabilityPort); resolve(signal?: AbortSignal): Promise<{ assignment: ProviderAssignment | null; availability: Record<ProviderId, Availability> }> }`

Codex availability mapping: `authenticated` → `ready`; `unauthenticated`/`waiting` → `unauthenticated`; `unavailable` → `not_installed`; `error` → `unavailable`.

- [ ] **Step 1: Write failing tests** with a fake port:
  - both ready → `assignment.mode === "split"`.
  - start handler with no provider ready → task `blocked` with reason `provider_unavailable`; event data lists each provider's availability and the login command (`claude`, `codex login`).
  - start handler with one provider ready → `task.providers` saved and `provider.resolved` event added in the same `store.atomic` as the status change.
  - resume re-runs resolution (task previously `claude_only`, now both ready → `split`).
  - availability checks run before `store.atomic` (no async work inside the transaction).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `ProviderResolution`, the handler change, and the `TaskSchema` validation update for the optional `providers` field (`src/infrastructure/validation/contracts.ts`).
- [ ] **Step 4: Run** tests and `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: resolve provider assignment at run start"`

---

### Task 5: Executor dispatch by provider with routed model

**Files:**

- Modify: `src/application/agent-execution/executor.ts`
- Modify: `src/application/models/index.ts` (replace `resolveAttempt` with router-based resolution)
- Modify: `src/application/ports.ts` (`RuntimeRecord`: add `provider?: ProviderId; routeReason?: string`) — edit on top of the user's uncommitted changes
- Delete: `applyEffortPolicy`, `stageEffort`, `defaultModels` usages from `src/domain/model-policy.ts` callers once nothing uses them (keep `parentAgentModel`)
- Test: `tests/unit/executor-provider.test.ts`, update `tests/unit/model-policy.test.ts`, `tests/unit/model-service.test.ts`

**Interfaces:**

- Consumes: `routeModel` (Task 1), `providerForStage` (Task 2), `ClaudeCliClient.runDirectTurn` (Task 3), `task.providers` (Task 4).
- Produces: `StageAgentExecutor` constructor gains `claude: Pick<AgentExecutionPort, "runDirectTurn">`. `ModelService.route(task: Task, stage: AiStage, runtimeStage: Stage, provider: ProviderId): Promise<ModelChoice & { reason: string }>`.

Behavior:

1. `provider = providerForStage(runtimeStage, task.providers)`. If `task.providers` is missing (task created before this change), use `codex` and the stored `task.models[stage]` exactly as today (spec: old tasks keep their snapshot).
2. Build `RouteInput` from the approved plan (area count = plan change areas, criteria count, dependencies, migration flag), current diff size (review only), `task.repairCount`, replan flag. Read the field names in `src/domain/contracts.ts` `Plan`; if a flag (migration, security) has no plan field, pass `false` and note it in the commit message.
3. Codex: validate model against `catalog.listModels()` as today; unavailable → throw `model_unavailable: <model>`. Claude: no catalog; the CLI rejects unknown models (Task 3 error).
4. Codex path: unchanged `runDelegatedStage`, still requires `run.child`.
5. Claude path: `claude.runDirectTurn({ ...input, delegation: undefined })`; no child requirement; no parent record. Approval requests do not occur (decision A). Set `allowedCommands` from the approved plan's test-plan check commands (command prefix only, for example `npm test`). Record each `denied` agent event as `approval.auto_declined`.
6. Record `provider` and `routeReason` in the runtime record and the `agent.started` event.
7. When `stage === review` and `task.providers.selfReview`, add `review.self_review` event before running.

- [ ] **Step 1: Write failing tests** with fake Codex and Claude ports:
  - split assignment, plan stage → Claude called with `{ model: "opus", effort: "high" }`; Codex not called.
  - split assignment, prepare runtime stage with repair role → Codex delegated call.
  - review with `claude_only` → Claude called and `review.self_review` event recorded.
  - task without `providers` → Codex called with stored `task.models.plan.model`.
  - Codex model missing from catalog → rejects `model_unavailable`, task handler maps it to `blocked` reason `model_unavailable`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Map `model_unavailable` and `provider_unavailable` errors to `blocked` with the matching `TaskReason` in the existing error-to-status mapping (locate with `rg -n "model_unavailable|blocked" src/application/pipeline/runtime.ts`).
- [ ] **Step 4: Run** `npx vitest run tests/unit tests/integration/pipeline.test.ts tests/integration/subagents.test.ts`, `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: dispatch stages by provider with routed model and effort"`

---

### Task 6: Remove Settings page and API

**Files:**

- Delete: `src/app/settings/page.tsx`, `src/components/pages/settings-page.tsx`, `src/presentation/http/routes/settings.ts`, `src/infrastructure/validation/settings.ts`
- Modify: `src/presentation/http/http.ts` (drop `createSettingsRoute`), `src/bootstrap/http.ts:18`, `src/bootstrap/services.ts:27-28`, `src/components/organisms/workspace-navigation.tsx:31`, `src/components/pages/workspace-page.tsx:45,122`
- Modify: `src/application/models/index.ts` (remove `Settings`, `SettingsRepository`, `getSettings`, `saveSettings`, `validateModels`)
- Modify: `src/application/tasks/service.ts` (`executionMode: raw.executionMode ?? ExecutionMode.MANUAL`; new tasks no longer require `models` from settings)
- Modify: create-task form in `src/components/pages/workspace-page.tsx`: add Manual/Auto radio, default Manual
- Keep: the `settings` record slice and stored rows (no migration; data stays unused)
- Test: update `tests/integration/http.test.ts`, `tests/unit/task-use-case.test.ts`, `tests/unit/model-service.test.ts`, `tests/unit/execution-mode.test.ts`, e2e `tests/e2e/ui.spec.ts`

Before editing UI, read the relevant guide in `node_modules/next/dist/docs/`.

- [ ] **Step 1: Write failing tests:**
  - `GET /api/settings` → 404.
  - `createTask` without `executionMode` → `manual`; with `"auto"` → `auto`.
  - e2e: navigation has no "Model & skills" link; create-task form shows Manual selected by default and creates an Auto task when Auto is chosen.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** deletions and form change. Run `rg -n "settings" src tests` and fix every remaining reference.
- [ ] **Step 4: Run** `npm run typecheck`, `npm run lint`, affected unit/integration tests, `npx playwright test tests/e2e/ui.spec.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: remove settings page; choose execution mode on task form"`

---

### Task 7: Show provider, model, effort and reason in task detail

**Files:**

- Modify: `src/presentation/dto.ts` (expose `provider`, `routeReason` from runtime record)
- Modify: `src/components/pages/task-detail-page.tsx` (or the runtime/timeline organism that shows model today; locate with `rg -n "effort" src/components`)
- Test: `tests/e2e/timeline.spec.ts`

- [ ] **Step 1: Write failing e2e assertion:** running stage shows `Claude · opus · high` and the reason text; self-review warning badge appears on review when `review.self_review` event exists; Claude stages in Manual mode show the note "Claude chạy với quyền cố định; yêu cầu quyền khác bị từ chối".
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** test, `npm run lint` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(ui): show provider and routed model per stage"`

---

### Task 8: Delivery report warning and live smoke

**Files:**

- Modify: `src/application/delivery/report.ts` (add self-review warning when the task has a `review.self_review` event)
- Modify: `docs/verification/2026-12-12-claude-cli.md` (smoke result)
- Test: `tests/unit/` delivery report test (locate existing with `rg -ln "report" tests/unit`)

- [ ] **Step 1: Write failing test:** report contains "Review do cùng provider với người viết code" when the event exists, and does not otherwise.
- [ ] **Step 2: Run** — FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Live smoke:** with real logins, run one read-only `discover` stage through Claude and one review through Codex on a temp repo. Record command, versions and outcome. If either login is missing, record "blocked" and the reason; do not mark it passed.
- [ ] **Step 6: Commit** `git commit -m "feat: warn on self review in delivery report"`

---

## Final verification

- `npm run typecheck`, `npm run lint`, `npx vitest run tests/unit`, `npx vitest run tests/integration/claude-cli.test.ts tests/integration/pipeline.test.ts tests/integration/http.test.ts`, affected Playwright specs.
- `npx prettier --check docs/superpowers` and `git diff --check`.
- Report legacy tests not run.
