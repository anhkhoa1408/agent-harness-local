import {
  spawn,
  type ChildProcess,
  type SpawnOptions,
} from "node:child_process";
import { createInterface } from "node:readline";
import type {
  AgentEvent,
  AgentRun,
  DirectTurnInput,
} from "../../application/execution-contracts";
import type { Availability } from "../../domain/provider-policy";
import { ClaudeCliFlag } from "./constants/claude-cli-flag";
import { ClaudeErrorCode } from "./constants/claude-error-code";
import { parseClaudeLine, type ClaudeResultLine } from "./stream";

type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

const unauthenticatedPrefix = "Not logged in";
const modelRejectedText = "issue with the selected model";
const modelRejectedStatuses = [404, 429];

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
  ) {}

  async checkAvailability(signal?: AbortSignal): Promise<Availability> {
    try {
      const child = this.spawnProcess(this.binary, ["auth", "status"], {
        env: this.environment(),
        stdio: ["ignore", "pipe", "ignore"],
        signal,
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
    const child = this.spawnProcess(this.binary, this.buildArguments(input), {
      cwd: input.cwd,
      env: this.environment(),
      stdio: ["ignore", "pipe", "ignore"],
      signal,
    });
    if (!child.stdout) throw new Error(ClaudeErrorCode.OUTPUT_INVALID);

    const lines = createInterface({ input: child.stdout });
    let sessionId = "";
    let authFailed = false;
    let finalResult: ClaudeResultLine | null = null;

    lines.on("line", (line) => {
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
    });

    try {
      await new Promise<void>((resolve, reject) => {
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

  private buildArguments(input: DirectTurnInput): string[] {
    const tools = input.write
      ? ClaudeCliFlag.WRITE_TOOLS
      : ClaudeCliFlag.READ_TOOLS;

    return [
      ClaudeCliFlag.PRINT,
      input.prompt,
      ClaudeCliFlag.OUTPUT_FORMAT,
      "stream-json",
      ClaudeCliFlag.VERBOSE,
      ClaudeCliFlag.MODEL,
      input.model.model,
      ClaudeCliFlag.EFFORT,
      input.model.effort,
      ClaudeCliFlag.APPEND_SYSTEM_PROMPT,
      input.instructions,
      ClaudeCliFlag.JSON_SCHEMA,
      JSON.stringify(input.outputSchema),
      ClaudeCliFlag.PERMISSION_MODE,
      input.write ? "acceptEdits" : "plan",
      ClaudeCliFlag.SETTING_SOURCES,
      "",
      ClaudeCliFlag.STRICT_MCP_CONFIG,
      ClaudeCliFlag.TOOLS,
      tools.join(","),
      ClaudeCliFlag.ALLOWED_TOOLS,
      ...(input.allowedCommands ?? []).map((command) => `Bash(${command}:*)`),
    ];
  }

  private environment(): NodeJS.ProcessEnv {
    return {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      NODE_ENV: process.env.NODE_ENV,
    };
  }
}
