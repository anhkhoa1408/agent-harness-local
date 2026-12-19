import type { Plan, Review } from "../../domain/contracts";
import type { CheckResult } from "../../domain/evidence";

export function renderReport(
  plan: Plan,
  checks: CheckResult[],
  review: Review,
  selfReview = false,
): string {
  return [
    `# ${plan.scope}`,
    `Source: ${plan.sourceCommit}; plan v${plan.version}.`,
    "## Feature checks",
    ...checks.map(
      (check) =>
        `- ${check.id}: **${check.status}**, executed=${check.executed ?? "unknown"}; ${check.reason ?? check.evidencePath}`,
    ),
    "## Acceptance",
    ...review.criteria.map(
      (criterion) =>
        `- ${criterion.id}: ${criterion.passed ? "passed" : "failed"} — ${criterion.evidence}`,
    ),
    "## Review",
    ...(selfReview
      ? [
          "> **Cảnh báo:** Review do cùng provider với người viết code, vì không có provider độc lập khả dụng; kết quả review chưa độc lập.",
        ]
      : []),
    ...review.findings.map(
      (finding) =>
        `- ${finding.severity}/${finding.status}: ${finding.description} (${finding.path}:${finding.line})`,
    ),
    "## Skipped / limitations",
    "Legacy tests outside the approved feature Test Plan were not run; they are not reported as passed.",
    ...plan.outOfScope.map((value) => `- ${value}`),
  ].join("\n\n");
}
