import type { Plan } from "../../domain/contracts";
import { AllowedCommandPolicy } from "./constants";

function basename(executable: string) {
  return executable.split(/[/\\]/).pop() ?? "";
}

function launchesInterpreter(args: string[]) {
  return args
    .slice(0, AllowedCommandPolicy.MAX_PREFIX_TOKENS - 1)
    .map(basename)
    .some(
      (name) =>
        AllowedCommandPolicy.INTERPRETERS.includes(name) ||
        AllowedCommandPolicy.LAUNCHED_INTERPRETERS.includes(name),
    );
}

function launcherPrefix(executable: string, args: string[]) {
  if (launchesInterpreter(args)) return null;

  const tokens = [executable];

  for (const argument of args) {
    if (
      tokens.length >= AllowedCommandPolicy.MAX_PREFIX_TOKENS ||
      AllowedCommandPolicy.STOP_ARGUMENT.test(argument)
    )
      break;

    tokens.push(argument);
  }

  const isScriptRunner = AllowedCommandPolicy.SCRIPT_RUNNERS.includes(
    tokens[1] ?? "",
  );

  // A bare launcher or a bare `run` would grant every subcommand or script.
  if (tokens.length < 2 || (isScriptRunner && tokens.length < 3)) return null;

  return tokens.join(" ");
}

// Command prefix granted for one plan check, or null when no safe grant exists.
export function allowedCommandPrefix(
  executable: string,
  args: string[],
): string | null {
  if (!executable.trim()) return null;

  const name = basename(executable);

  if (AllowedCommandPolicy.INTERPRETERS.includes(name)) return null;

  const prefix = AllowedCommandPolicy.LAUNCHERS.includes(name)
    ? launcherPrefix(executable, args)
    : AllowedCommandPolicy.TEST_TOOLS.includes(executable)
      ? executable
      : null;

  return prefix && !AllowedCommandPolicy.INVALID_ENTRY.test(prefix)
    ? prefix
    : null;
}

// Entries the Claude client would reject are skipped instead of failing the run.
export function allowedCommands(plan: Plan | null): string[] {
  const prefixes = new Set<string>();

  for (const check of plan?.checks ?? []) {
    const prefix = allowedCommandPrefix(check.executable, check.args);

    if (prefix) prefixes.add(prefix);
  }

  return [...prefixes];
}
