import { contained } from "../utils/contained-path";
import { ExecutionErrorCode } from "./constants/execution-error-code";
import { ExecutionLimits } from "./constants/execution-limits";

import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { CommandSpec } from "../../domain/contracts";
import type { ProcessResult } from "../../application/verification";

// Checks get a minimal environment plus the variables the plan names; loader
// variables that could inject code are refused.
function commandEnvironment(command: CommandSpec): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
    LANG: "en_US.UTF-8",
    CI: "1",
    NODE_ENV: process.env.NODE_ENV ?? "test",
  };

  for (const name of command.envNames) {
    if (/^(NODE_OPTIONS|LD_|DYLD_)/.test(name))
      throw new Error(ExecutionErrorCode.UNSAFE_ENVIRONMENT);

    if (process.env[name] !== undefined) env[name] = process.env[name];
  }

  return env;
}

export async function runProcess(
  command: CommandSpec,
  root: string,
  artifacts: string,
  signal: AbortSignal,
): Promise<ProcessResult> {
  const cwd = await contained(root, command.cwd);
  if (signal.aborted) throw new Error(ExecutionErrorCode.INTERRUPTED);
  await mkdir(artifacts, { recursive: true });
  const id = randomUUID();
  const stdoutPath = join(artifacts, `${id}.stdout.log`);
  const stderrPath = join(artifacts, `${id}.stderr.log`);
  const env = commandEnvironment(command);
  const stdout = createWriteStream(stdoutPath, { mode: 0o600 });
  const stderr = createWriteStream(stderrPath, { mode: 0o600 });
  const child = spawn(command.executable, command.args, {
    cwd,
    env,
    shell: false,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.pipe(stdout);
  child.stderr.pipe(stderr);
  let timedOut = false;
  let killer: NodeJS.Timeout | undefined;

  // Signals the whole process group, since checks may spawn grandchildren.
  const kill = (killSignal: NodeJS.Signals) => {
    if (child.pid)
      try {
        process.kill(-child.pid, killSignal);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
  };

  const stop = () => {
    kill("SIGTERM");
    killer ??= setTimeout(
      () => kill("SIGKILL"),
      ExecutionLimits.PROCESS_KILL_GRACE_MS,
    );
  };

  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, command.timeoutMs);

  try {
    const result = await new Promise<{
      exitCode: number | null;
      signal: string | null;
    }>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (exitCode, signal) => {
        kill("SIGTERM");
        resolve({ exitCode, signal });
      });
    });
    // A child may exit while a grandchild still holds its pipes. Bound that cleanup too.
    killer ??= setTimeout(
      () => kill("SIGKILL"),
      ExecutionLimits.PROCESS_KILL_GRACE_MS,
    );
    await Promise.all([finished(stdout), finished(stderr)]);
    kill("SIGKILL");

    return { ...result, stdoutPath, stderrPath, timedOut };
  } finally {
    clearTimeout(timer);
    if (killer) clearTimeout(killer);
    signal.removeEventListener("abort", stop);
    stdout.end();
    stderr.end();
  }
}
