import { CheckStatus } from "./constants/check-status";
import type { CheckSpec } from "./contracts";
import type { CheckResult } from "./evidence";
type Counts = { executed: number | null; failed: number; skipped: number };

export function evaluateCheck(
  spec: CheckSpec,
  error: Counts & {
    exitCode: number | null;
    timedOut: boolean;
    successMatched: boolean;
  },
): CheckResult["status"] {
  if (error.timedOut || error.exitCode === null) return CheckStatus.BLOCKED;
  if (error.exitCode !== 0 || error.failed > 0) return CheckStatus.FAILED;
  if (spec.kind === "build" || spec.kind === "typecheck")
    return CheckStatus.PASSED;
  if (error.executed === null)
    return error.successMatched ? CheckStatus.PASSED : CheckStatus.BLOCKED;
  if (error.executed < spec.minimumTests || error.skipped > 0)
    return CheckStatus.BLOCKED;

  return CheckStatus.PASSED;
}
