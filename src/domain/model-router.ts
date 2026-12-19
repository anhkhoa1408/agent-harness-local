import { ModelTier } from "./constants/model-tier";
import { PipelineStage } from "./constants/pipeline-stage";
import type { ProviderId } from "./constants/provider";
import type { AiStage, Stage } from "./contracts";

export type RouteInput = {
  stage: AiStage;
  runtimeStage: Stage;
  provider: ProviderId;
  areaCount: number;
  criterionCount: number;
  hasNewDependency: boolean;
  hasMigration: boolean;
  securitySensitive: boolean;
  diffLineCount: number;
  repairRound: number;
  isReplan: boolean;
};

export type Route = {
  model: string;
  effort: "medium" | "high";
  tier: "strong" | "standard";
  reason: string;
};

type Decision = Omit<Route, "model">;

function decide(input: RouteInput): Decision {
  if (input.stage === PipelineStage.PLAN) {
    const small = input.areaCount <= 1 && !input.hasNewDependency;

    return {
      tier: "strong",
      effort: small ? "medium" : "high",
      reason: small ? "plan: single area, no new dependency" : "plan: default",
    };
  }

  if (input.stage === PipelineStage.IMPLEMENT) {
    const wide =
      input.areaCount >= ModelTier.WIDE_PLAN_AREAS || input.hasMigration;

    return wide
      ? {
          tier: "strong",
          effort: "high",
          reason: "implement: wide plan or migration",
        }
      : { tier: "standard", effort: "medium", reason: "implement: default" };
  }

  if (input.stage === PipelineStage.REPAIR) {
    const escalated = input.repairRound >= ModelTier.REPAIR_ESCALATION_ROUND;

    return escalated
      ? {
          tier: "strong",
          effort: "high",
          reason: `repair round ${input.repairRound}: escalated`,
        }
      : {
          tier: "standard",
          effort: "medium",
          reason: `repair round ${input.repairRound}`,
        };
  }

  if (input.stage === PipelineStage.REVIEW) {
    const heavy =
      input.diffLineCount > ModelTier.LARGE_DIFF_LINES ||
      input.securitySensitive;

    return heavy
      ? {
          tier: "strong",
          effort: "high",
          reason: "review: large or security-sensitive diff",
        }
      : { tier: "standard", effort: "medium", reason: "review: default" };
  }

  return {
    tier: "standard",
    effort: "medium",
    reason: `${input.stage}: default`,
  };
}

export function routeModel(input: RouteInput): Route {
  const decision = decide(input);

  return {
    ...decision,
    model: ModelTier.MODELS[input.provider][decision.tier],
  };
}
