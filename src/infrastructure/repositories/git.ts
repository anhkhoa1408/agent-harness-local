import { RepositoryLimits } from "./constants/repository-limits";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

// Runs git non-interactively with the repository output and time limits.
export async function gitText(
  root: string,
  args: string[],
  signal?: AbortSignal,
): Promise<string> {
  return (
    await exec("git", ["-C", root, ...args], {
      maxBuffer: RepositoryLimits.GIT_MAX_BUFFER_BYTES,
      signal,
      timeout: RepositoryLimits.GIT_COMMAND_TIMEOUT_MS,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    })
  ).stdout.trim();
}

// Splits NUL-separated git output (-z), dropping the trailing empty entry.
export function splitNullSeparated(output: string): string[] {
  return output.split("\0").filter(Boolean);
}
