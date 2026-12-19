import { CheckStatus } from "../../domain/constants/check-status";
import { ApplicationErrorCode } from "../constants/index";
import type { Task, Plan, VisualReview } from "../../domain/contracts";
import type { CheckResult } from "../../domain/evidence";
type Image = { path: string; sha256: string };
export type ScreenshotEvidence = {
  id: string;
  viewport: { width: number; height: number };
  criterionIds: string[];
  actual: Image;
  reference: Image | null;
};

export function visualChecks(
  task: Task,
  plan: Plan,
  fingerprint: string,
  shots: ScreenshotEvidence[],
  verdict: VisualReview,
): CheckResult[] {
  if (
    verdict.screenshots.length !== shots.length ||
    new Set(verdict.screenshots.map((screenshot) => screenshot.id)).size !==
      shots.length ||
    shots.some(
      (shot) =>
        !verdict.screenshots.some((screenshot) => screenshot.id === shot.id),
    )
  )
    throw new Error(ApplicationErrorCode.UI_VERDICT_INCOMPLETE);

  return shots.map((shot) => {
    const finding = verdict.screenshots.find(
      (screenshot) => screenshot.id === shot.id,
    )!;

    return {
      id: `ui:${shot.id}`,
      taskId: task.id,
      planVersion: plan.version,
      fingerprint,
      status: finding.passed ? CheckStatus.PASSED : CheckStatus.FAILED,
      executed: null,
      exitCode: null,
      evidencePath: shot.actual.path,
      reason: finding.evidence,
      imageEvidence: [shot.actual, ...(shot.reference ? [shot.reference] : [])],
    };
  });
}
