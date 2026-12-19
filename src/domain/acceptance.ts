import { CheckStatus } from "./constants/check-status";
import { DomainErrorCode } from "./constants/domain-error-code";
import { validateStories } from "./stories";
import { type Plan, type Task, type Review } from "./contracts";
import type { CheckResult } from "./evidence";

export function validatePlan(plan: Plan): string[] {
  const errors: string[] = validateStories(plan);
  if (plan.unresolved.length) errors.push("unresolved_questions");
  if (!plan.criteria.length || !plan.steps.length || !plan.checks.length)
    errors.push("incomplete_plan");
  for (const list of [plan.steps, plan.checks, plan.criteria])
    if (new Set(list.map((x) => x.id)).size !== list.length)
      errors.push("duplicate_id");
  for (const criterion of plan.criteria)
    if (
      !criterion.checkIds.length ||
      criterion.checkIds.some(
        (id) => !plan.checks.some((check) => check.id === id && check.required),
      )
    )
      errors.push(`missing_evidence:${criterion.id}`);

  for (const check of plan.checks) {
    if (check.id.startsWith("ui:"))
      errors.push(`reserved_check_id:${check.id}`);
    if (!["build", "typecheck"].includes(check.kind) && check.minimumTests < 1)
      errors.push(`minimum_tests:${check.id}`);
    if (
      check.reportFormat === "exit-code" &&
      !["build", "typecheck"].includes(check.kind) &&
      !check.successPattern
    )
      errors.push(`missing_success_evidence:${check.id}`);
    if (check.reportFormat === "junit" && !check.reportPath)
      errors.push(`missing_report:${check.id}`);
  }

  const screenshots = plan.uiVerification?.screenshots ?? [];
  if (
    new Set(screenshots.map((screenshot) => screenshot.id)).size !==
      screenshots.length ||
    new Set(screenshots.map((screenshot) => screenshot.path)).size !==
      screenshots.length
  )
    errors.push("ui_duplicate_selection");
  const safePath = (path: string) =>
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path
      .split("/")
      .some((segment) => segment === ".." || segment === "." || !segment);

  for (const shot of screenshots) {
    if (
      !plan.checks.some(
        (check) =>
          check.id === shot.checkId && check.required && check.kind === "e2e",
      )
    )
      errors.push(`ui_e2e_required:${shot.id}`);
    if (
      shot.criterionIds.some(
        (id) =>
          !plan.criteria.some(
            (criterion) =>
              criterion.id === id && criterion.checkIds.includes(shot.checkId),
          ),
      )
    )
      errors.push(`ui_criterion:${shot.id}`);
    if (
      !safePath(shot.path) ||
      !shot.path.endsWith(".png") ||
      (shot.referencePath &&
        (!safePath(shot.referencePath) ||
          !shot.referencePath.endsWith(".png"))) ||
      screenshots.some(
        (screenshot) => screenshot.referencePath === shot.path,
      ) ||
      plan.checks.some((check) => check.reportPath === shot.path)
    )
      errors.push(`ui_path:${shot.id}`);
  }

  const visited = new Set<string>();
  const active = new Set<string>();

  function visit(id: string) {
    if (active.has(id)) {
      errors.push("dependency_cycle");

      return;
    }

    if (visited.has(id)) return;
    const step = plan.steps.find((currentStep) => currentStep.id === id);

    if (!step) {
      errors.push(`unknown_dependency:${id}`);

      return;
    }

    active.add(id);
    step.dependsOn.forEach(visit);
    active.delete(id);
    visited.add(id);
  }

  plan.steps.forEach((step) => visit(step.id));

  return [...new Set(errors)];
}

export function acceptanceErrors(
  task: Task,
  plan: Plan,
  checks: CheckResult[],
  review: Review,
  fingerprint: string,
): string[] {
  const errors = validatePlan(plan);
  if (
    task.id !== plan.taskId ||
    task.planVersion !== plan.version ||
    task.approvedPlanVersion !== plan.version ||
    task.sourceCommit !== plan.sourceCommit
  )
    errors.push(DomainErrorCode.PLAN_NOT_APPROVED);
  if (
    review.taskId !== task.id ||
    review.planVersion !== plan.version ||
    review.fingerprint !== fingerprint
  )
    errors.push(DomainErrorCode.STALE_REVIEW);
  if (review.verdict !== "pass") errors.push("review_not_passed");
  if (
    review.findings.some(
      (finding) =>
        finding.severity !== "minor" && finding.status !== "resolved",
    )
  )
    errors.push("unresolved_findings");

  for (const spec of plan.checks.filter((check) => check.required)) {
    const matching = checks.filter((check) => check.id === spec.id);
    if (
      matching.length !== 1 ||
      !matching.every(
        (checkResult) =>
          checkResult.taskId === task.id &&
          checkResult.planVersion === plan.version &&
          checkResult.fingerprint === fingerprint &&
          checkResult.status === CheckStatus.PASSED &&
          checkResult.evidencePath,
      )
    )
      errors.push(`required_check:${spec.id}`);
  }

  for (const criterion of plan.criteria) {
    const matches = review.criteria.filter(
      (currentCriterion) => currentCriterion.id === criterion.id,
    );
    if (
      matches.length !== 1 ||
      !matches.every((match) => match.passed && match.evidence.trim())
    )
      errors.push(`criterion:${criterion.id}`);
  }

  for (const shot of plan.uiVerification?.screenshots ?? []) {
    const matching = checks.filter((check) => check.id === `ui:${shot.id}`);
    if (
      matching.length !== 1 ||
      !matching.every(
        (checkResult) =>
          checkResult.taskId === task.id &&
          checkResult.planVersion === plan.version &&
          checkResult.fingerprint === fingerprint &&
          checkResult.status === CheckStatus.PASSED &&
          checkResult.evidencePath &&
          checkResult.imageEvidence?.length,
      )
    )
      errors.push(`required_ui:${shot.id}`);
  }

  return errors;
}
