import {
  spawn,
  type ChildProcess,
  type SpawnOptions,
} from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type {
  AgentEvent,
  AgentRun,
  DirectTurnInput,
} from "../../application/execution-contracts";
import type { Availability } from "../../domain/provider-policy";
import { ClaudeCliFlag } from "./constants/claude-cli-flag";
import { ClaudeEnvironment } from "./constants/claude-environment";
import { ClaudeErrorCode } from "./constants/claude-error-code";
import { ClaudeLimits } from "./constants/claude-limits";
import { parseClaudeLine, type ClaudeResultLine } from "./stream";

type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

const unauthenticatedPrefix = "Not logged in";
const modelRejectedText = "issue with the selected model";
const modelRejectedStatuses = [404, 429];
const invalidCommandPattern = /[(),*\n\r]/;

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class ClaudeCliClient {
  constructor(
    private readonly binary: string,
    private readonly spawnProcess: SpawnProcess = spawn,
    private readonly authStatusTimeoutMs = ClaudeLimits.AUTH_STATUS_TIMEOUT_MS,
  ) {}

  // A hanging `auth status` (keychain prompt, network) is killed after the
  // timeout and reported as unavailable; only the caller's abort is rethrown.
  async checkAvailability(signal?: AbortSignal): Promise<Availability> {
    const deadline = AbortSignal.timeout(this.authStatusTimeoutMs);

    try {
      const child = this.spawnProcess(this.binary, ["auth", "status"], {
        env: this.environment(),
        stdio: ["ignore", "pipe", "ignore"],
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      let stdout = "";

      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk;
      });
      await new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", () => resolve());
      });

      const status: unknown = JSON.parse(stdout);

      if (!isRecord(status)) return "unavailable";

      return status.loggedIn === true ? "ready" : "unauthenticated";
    } catch (error) {
      if (signal?.aborted) throw error;

      if (isErrnoException(error) && error.code === "ENOENT") {
        return "not_installed";
      }

      return "unavailable";
    }
  }

  async runDirectTurn(
    input: DirectTurnInput,
    onEvent: (event: AgentEvent) => void,
    signal: AbortSignal,
  ): Promise<AgentRun> {
    // Prompt goes through stdin and instructions through a file, so large
    // diffs cannot overflow argv (E2BIG) or show up in `ps`.
    const directory = await mkdtemp(join(tmpdir(), "claude-turn-"));

    try {
      const instructionsPath = join(directory, "instructions.md");

      await writeFile(instructionsPath, input.instructions, { mode: 0o600 });

      return await this.spawnTurn(
        input,
        this.buildArguments(input, instructionsPath),
        onEvent,
        signal,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async spawnTurn(
    input: DirectTurnInput,
    args: string[],
    onEvent: (event: AgentEvent) => void,
    signal: AbortSignal,
  ): Promise<AgentRun> {
    const child = this.spawnProcess(this.binary, args, {
      cwd: input.cwd,
      env: this.environment(),
      stdio: ["pipe", "pipe", "ignore"],
      signal,
    });

    if (!child.stdout || !child.stdin) {
      throw new Error(ClaudeErrorCode.OUTPUT_INVALID);
    }

    // The child may exit before reading stdin; its exit path reports the failure.
    child.stdin.on("error", () => {});
    child.stdin.end(input.prompt);

    const lines = createInterface({ input: child.stdout });
    let sessionId = "";
    let authFailed = false;
    let finalResult: ClaudeResultLine | null = null;

    try {
      await new Promise<void>((resolve, reject) => {
        lines.on("line", (line) => {
          try {
            for (const item of parseClaudeLine(line)) {
              if (item.type === "auth_failed") {
                authFailed = true;
              } else if (item.type === "result") {
                finalResult = item;
              } else {
                if (item.type === "started") sessionId = item.data.threadId;

                onEvent(item);
              }
            }
          } catch (error) {
            child.kill();
            reject(error);
          }
        });
        child.once("error", reject);
        child.once("close", () => resolve());
      });
    } finally {
      lines.close();
    }

    return this.finish(input, finalResult, authFailed, sessionId, onEvent);
  }

  private finish(
    input: DirectTurnInput,
    result: ClaudeResultLine | null,
    authFailed: boolean,
    sessionId: string,
    onEvent: (event: AgentEvent) => void,
  ): AgentRun {
    if (authFailed || result?.text.startsWith(unauthenticatedPrefix)) {
      throw new Error(ClaudeErrorCode.UNAUTHENTICATED);
    }

    if (!result) throw new Error(ClaudeErrorCode.OUTPUT_INVALID);

    if (result.isError) {
      if (
        (result.apiErrorStatus !== null &&
          modelRejectedStatuses.includes(result.apiErrorStatus)) ||
        result.text.includes(modelRejectedText)
      ) {
        throw new Error(
          `${ClaudeErrorCode.MODEL_UNAVAILABLE}: ${input.model.model}`,
        );
      }

      throw new Error(ClaudeErrorCode.OUTPUT_INVALID);
    }

    if (!isRecord(result.structuredOutput)) {
      throw new Error(ClaudeErrorCode.OUTPUT_INVALID);
    }

    for (const denial of result.denials) {
      onEvent({ type: "denied", data: denial });
    }

    const run: AgentRun = {
      threadId: sessionId,
      turnId: sessionId,
      result: result.structuredOutput,
      usage: result.usage,
    };

    onEvent({ type: "completed", data: run });

    return run;
  }

  private buildArguments(
    input: DirectTurnInput,
    instructionsPath: string,
  ): string[] {
    const tools = input.write
      ? ClaudeCliFlag.WRITE_TOOLS
      : ClaudeCliFlag.READ_TOOLS;

    const commands = input.allowedCommands ?? [];

    for (const command of commands) {
      if (command.trim() === "" || invalidCommandPattern.test(command)) {
        throw new Error(
          `${ClaudeErrorCode.INVALID_ALLOWED_COMMAND}: ${command}`,
        );
      }
    }

    return [
      ClaudeCliFlag.PRINT,
      ClaudeCliFlag.OUTPUT_FORMAT,
      "stream-json",
      ClaudeCliFlag.VERBOSE,
      ClaudeCliFlag.MODEL,
      input.model.model,
      ClaudeCliFlag.EFFORT,
      input.model.effort,
      ClaudeCliFlag.APPEND_SYSTEM_PROMPT_FILE,
      instructionsPath,
      ClaudeCliFlag.JSON_SCHEMA,
      JSON.stringify(input.outputSchema),
      ClaudeCliFlag.PERMISSION_MODE,
      input.write ? "acceptEdits" : "plan",
      ClaudeCliFlag.SETTING_SOURCES,
      "",
      ClaudeCliFlag.STRICT_MCP_CONFIG,
      ClaudeCliFlag.TOOLS,
      tools.join(","),
      ...(commands.length > 0
        ? [
            ClaudeCliFlag.ALLOWED_TOOLS,
            ...commands.map((command) => `Bash(${command}:*)`),
          ]
        : []),
    ];
  }

  private environment(): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = { NODE_ENV: process.env.NODE_ENV };

    for (const key of ClaudeEnvironment.ALLOWED_KEYS) {
      const value = process.env[key];

      if (value !== undefined) environment[key] = value;
    }

    return environment;
  }
}
