import { PipelineStage } from "./constants/pipeline-stage";
import { Provider, type ProviderId } from "./constants/provider";

type Stage = (typeof PipelineStage.ALL)[number];

export type Availability =
  "ready" | "unauthenticated" | "not_installed" | "unavailable";
export type ProviderAssignment = {
  mode: "split" | "claude_only" | "codex_only";
  selfReview: boolean;
};

const codexStages: readonly Stage[] = [
  PipelineStage.REVIEW,
  PipelineStage.VERIFY,
  PipelineStage.PREPARE,
];

export function resolveProviders(
  availability: Record<ProviderId, Availability>,
): ProviderAssignment | null {
  const claudeReady = availability.claude === "ready";
  const codexReady = availability.codex === "ready";

  if (claudeReady && codexReady) return { mode: "split", selfReview: false };

  if (claudeReady) return { mode: "claude_only", selfReview: true };

  if (codexReady) return { mode: "codex_only", selfReview: true };

  return null;
}

export function providerForStage(
  runtimeStage: Stage,
  assignment: ProviderAssignment,
): ProviderId {
  if (assignment.mode === "claude_only") return Provider.CLAUDE;

  if (assignment.mode === "codex_only") return Provider.CODEX;

  return codexStages.includes(runtimeStage) ? Provider.CODEX : Provider.CLAUDE;
}
