import { ModelTier } from "../../domain/constants/model-tier";
import type { ProviderId } from "../../domain/constants/provider";
import type { AiStage, Plan, Stage, Task } from "../../domain/contracts";
import type { RouteInput } from "../../domain/model-router";

// Plan-derived router signals. migration and security flags have no plan field
// yet, and the review diff size has no cheap source here, so they stay neutral.
export function buildRouteInput(
  task: Task,
  stage: AiStage,
  runtimeStage: Stage,
  provider: ProviderId,
  plan: Plan | null,
): RouteInput {
  const files = new Set(plan?.steps.flatMap((step) => step.files));

  return {
    stage,
    runtimeStage,
    provider,
    // Without a plan (the plan stage itself) the size is unknown: assume wide.
    areaCount: plan ? files.size : ModelTier.WIDE_PLAN_AREAS,
    criterionCount: plan?.criteria.length ?? 0,
    hasNewDependency: (plan?.dependencies.length ?? 0) > 0,
    hasMigration: false,
    securitySensitive: false,
    diffLineCount: 0,
    repairRound: task.repairCount,
    isReplan: (task.planVersion ?? 1) > 1,
  };
}
