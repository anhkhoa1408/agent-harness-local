import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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

function clientFor(mode: string, binary = fakeBinary) {
  const spawnProcess = ((command: string, args: string[], options: object) =>
    spawn(command, args, {
      ...options,
      env: {
        ...process.env,
        FAKE_CLAUDE_MODE: mode,
        FAKE_CLAUDE_ARGS_PATH: argsPath,
      },
    })) as typeof spawn;

  return new ClaudeCliClient(binary, spawnProcess);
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

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fake-claude-"));
  argsPath = join(directory, "args.json");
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
    expect(args.at(-1)).toBe("--allowedTools");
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

  it("kills the process and rejects when aborted", async () => {
    const controller = new AbortController();
    const pending = clientFor("hang").runDirectTurn(
      inputFor(),
      (event) => {
        if (event.type === "started") controller.abort();
      },
      controller.signal,
    );

    await expect(pending).rejects.toThrow();
  });
});
