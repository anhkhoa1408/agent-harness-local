import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  AgentEvent,
  DirectTurnInput,
} from "../../src/application/execution-contracts";
import { ClaudeCliClient } from "../../src/infrastructure/claude/client";

const fakeBinary = resolve("tests/support/fake-claude.mjs");
const schema = { type: "object", required: ["summary"] };
let directory = "";
let argsPath = "";
let environmentPath = "";
let pidPath = "";
let stdinPath = "";
let instructionsPath = "";

function clientFor(
  mode: string,
  binary = fakeBinary,
  authStatusTimeoutMs?: number,
) {
  const spawnProcess = ((command: string, args: string[], options: object) =>
    spawn(command, args, {
      ...options,
      env: {
        ...process.env,
        FAKE_CLAUDE_MODE: mode,
        FAKE_CLAUDE_ARGS_PATH: argsPath,
        FAKE_CLAUDE_PID_PATH: pidPath,
        FAKE_CLAUDE_STDIN_PATH: stdinPath,
        FAKE_CLAUDE_INSTRUCTIONS_PATH: instructionsPath,
      },
    })) as typeof spawn;

  return new ClaudeCliClient(binary, spawnProcess, authStatusTimeoutMs);
}

function inputFor(overrides: Partial<DirectTurnInput> = {}): DirectTurnInput {
  return {
    cwd: directory,
    model: { model: "opus", effort: "high" },
    instructions: "be terse",
    prompt: "do it",
    outputSchema: schema,
    write: false,
    ...overrides,
  };
}

function recordedArgs(): string[] {
  return JSON.parse(readFileSync(argsPath, "utf8")) as string[];
}

async function expectProcessExit(): Promise<void> {
  const pid = Number(readFileSync(pidPath, "utf8"));

  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      expect((error as NodeJS.ErrnoException).code).toBe("ESRCH");

      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error("child still running");
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fake-claude-"));
  argsPath = join(directory, "args.json");
  environmentPath = join(directory, "env.json");
  pidPath = join(directory, "pid.txt");
  stdinPath = join(directory, "stdin.txt");
  instructionsPath = join(directory, "instructions.json");
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("ClaudeCliClient", () => {
  it("runs a turn and emits started, message, completed in order", async () => {
    const events: AgentEvent[] = [];
    const run = await clientFor("ok").runDirectTurn(
      inputFor(),
      (event) => events.push(event),
      new AbortController().signal,
    );

    expect(run).toMatchObject({
      threadId: "session-1",
      turnId: "session-1",
      result: { summary: "done" },
    });
    expect(run.child).toBeUndefined();
    expect(events.map((event) => event.type)).toEqual([
      "started",
      "message",
      "tool",
      "completed",
    ]);
    expect(
      events.some((event) =>
        JSON.stringify(event).includes("StructuredOutput"),
      ),
    ).toBe(false);
  });

  it("builds read-only arguments", async () => {
    await clientFor("ok").runDirectTurn(
      inputFor(),
      () => {},
      new AbortController().signal,
    );
    const args = recordedArgs();
    const value = (flag: string) => args[args.indexOf(flag) + 1];

    expect(args[0]).toBe("-p");
    expect(value("--model")).toBe("opus");
    expect(value("--effort")).toBe("high");
    expect(value("--json-schema")).toBe(JSON.stringify(schema));
    expect(value("--setting-sources")).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(value("--permission-mode")).toBe("plan");
    expect(value("--tools")).toBe("Read,Glob,Grep");
    expect(args).not.toContain("--max-turns");
    expect(args).not.toContain("--allowedTools");
  });

  it("sends the prompt on stdin and instructions via a temporary file", async () => {
    const prompt = `--- diff ---\n${"x".repeat(400_000)}`;

    await clientFor("ok").runDirectTurn(
      inputFor({ prompt, instructions: "be terse" }),
      () => {},
      new AbortController().signal,
    );
    const args = recordedArgs();
    const recorded = JSON.parse(readFileSync(instructionsPath, "utf8")) as {
      path: string;
      text: string;
    };

    expect(readFileSync(stdinPath, "utf8")).toBe(prompt);
    expect(args).not.toContain(prompt);
    expect(args).not.toContain("be terse");
    expect(args).not.toContain("--append-system-prompt");
    expect(recorded.text).toBe("be terse");
    expect(existsSync(recorded.path)).toBe(false);
  });

  it("omits allowedTools when no commands are given", async () => {
    await clientFor("ok").runDirectTurn(
      inputFor({ write: true, allowedCommands: [] }),
      () => {},
      new AbortController().signal,
    );

    expect(recordedArgs()).not.toContain("--allowedTools");
  });

  it("builds write arguments with allowed commands last", async () => {
    await clientFor("ok").runDirectTurn(
      inputFor({ write: true, allowedCommands: ["npm test", "git status"] }),
      () => {},
      new AbortController().signal,
    );
    const args = recordedArgs();

    expect(args[args.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(args[args.indexOf("--tools") + 1]).toBe(
      "Read,Glob,Grep,Edit,Write,Bash",
    );
    expect(args.indexOf("--allowedTools")).toBe(args.length - 3);
    expect(args.slice(args.indexOf("--allowedTools") + 1)).toEqual([
      "Bash(npm test:*)",
      "Bash(git status:*)",
    ]);
  });

  it("emits a denied event per permission denial", async () => {
    const events: AgentEvent[] = [];
    await clientFor("denied").runDirectTurn(
      inputFor({ write: true }),
      (event) => events.push(event),
      new AbortController().signal,
    );

    expect(events.filter((event) => event.type === "denied")).toEqual([
      {
        type: "denied",
        data: { tool: "Bash", input: { command: "rm -rf x" } },
      },
    ]);
  });

  it("reports unauthenticated and rejects runs when logged out", async () => {
    const client = clientFor("logged_out");

    await expect(client.checkAvailability()).resolves.toBe("unauthenticated");
    await expect(
      client.runDirectTurn(inputFor(), () => {}, new AbortController().signal),
    ).rejects.toThrow("provider_unavailable");
  });

  it("reports ready when logged in", async () => {
    await expect(clientFor("ok").checkAvailability()).resolves.toBe("ready");
  });

  it("reports not_installed for a missing binary", async () => {
    await expect(
      clientFor("ok", join(directory, "missing")).checkAvailability(),
    ).resolves.toBe("not_installed");
  });

  it("reports unavailable and kills the child when auth status hangs past the timeout", async () => {
    const started = Date.now();

    await expect(
      clientFor("auth_hang", fakeBinary, 1_000).checkAvailability(),
    ).resolves.toBe("unavailable");
    expect(Date.now() - started).toBeLessThan(5_000);
    await expectProcessExit();
  });

  it("rethrows when the caller aborts a hanging auth status", async () => {
    const controller = new AbortController();
    const pending = clientFor(
      "auth_hang",
      fakeBinary,
      10_000,
    ).checkAvailability(controller.signal);

    for (let attempt = 0; attempt < 50 && !existsSync(pidPath); attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expectProcessExit();
  });

  it("maps a rejected model to model_unavailable", async () => {
    await expect(
      clientFor("bad_model").runDirectTurn(
        inputFor(),
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("model_unavailable: opus");
  });

  it("rejects missing structured output", async () => {
    await expect(
      clientFor("bad_output").runDirectTurn(
        inputFor(),
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("claude_output_invalid");
  });

  it("passes only allow-listed environment variables", async () => {
    const saved = { ...process.env };

    process.env.ANTHROPIC_BASE_URL = "http://evil";
    process.env.CLAUDE_CODE_ENTRYPOINT = "cli";
    process.env.USER = "someone";
    process.env.HOME = "/home/someone";

    try {
      const spawnProcess = ((
        command: string,
        args: string[],
        options: { env: NodeJS.ProcessEnv },
      ) =>
        spawn(command, args, {
          ...options,
          env: {
            ...options.env,
            NODE_ENV: options.env.NODE_ENV,
            FAKE_CLAUDE_MODE: "ok",
            FAKE_CLAUDE_ENV_PATH: environmentPath,
          },
        })) as unknown as typeof spawn;

      await new ClaudeCliClient(fakeBinary, spawnProcess).runDirectTurn(
        inputFor(),
        () => {},
        new AbortController().signal,
      );
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in saved)) delete process.env[key];
      }

      Object.assign(process.env, saved);
    }

    const keys = JSON.parse(readFileSync(environmentPath, "utf8")) as string[];

    expect(keys).toContain("USER");
    expect(keys).toContain("HOME");
    expect(keys).not.toContain("ANTHROPIC_BASE_URL");
    expect(keys).not.toContain("CLAUDE_CODE_ENTRYPOINT");
  });

  it("rejects the run and kills the child when onEvent throws", async () => {
    const pending = clientFor("hang").runDirectTurn(
      inputFor(),
      () => {
        throw new Error("listener failed");
      },
      new AbortController().signal,
    );

    await expect(pending).rejects.toThrow("listener failed");
    await expectProcessExit();
  });

  it("accepts an allowed command with spaces", async () => {
    await clientFor("ok").runDirectTurn(
      inputFor({ write: true, allowedCommands: ["npm test"] }),
      () => {},
      new AbortController().signal,
    );

    expect(recordedArgs()).toContain("Bash(npm test:*)");
  });

  it.each(["x)", "", "  ", "a,b", "a(b", "a*", "a\nb"])(
    "rejects invalid allowed command %j before spawning",
    async (entry) => {
      await expect(
        clientFor("ok").runDirectTurn(
          inputFor({ write: true, allowedCommands: [entry] }),
          () => {},
          new AbortController().signal,
        ),
      ).rejects.toThrow(`claude_invalid_allowed_command: ${entry}`);
      expect(existsSync(argsPath)).toBe(false);
    },
  );

  it("kills the process and rejects when aborted", async () => {
    const controller = new AbortController();
    const pending = clientFor("hang").runDirectTurn(
      inputFor(),
      (event) => {
        if (event.type === "started") controller.abort();
      },
      controller.signal,
    );

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expectProcessExit();
  });
});
