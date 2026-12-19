import type { Plan } from "../../domain/contracts";

const invalidCommandPattern = /[(),*\n\r]/;

// Command prefixes (executable plus a leading subcommand) of the plan's checks.
// Entries the Claude client would reject are skipped instead of failing the run.
export function allowedCommands(plan: Plan | null): string[] {
  const prefixes = new Set<string>();

  for (const check of plan?.checks ?? []) {
    const subcommand = check.args[0];
    const prefix =
      subcommand && !subcommand.startsWith("-")
        ? `${check.executable} ${subcommand}`
        : check.executable;

    if (prefix.trim() && !invalidCommandPattern.test(prefix))
      prefixes.add(prefix);
  }

  return [...prefixes];
}
