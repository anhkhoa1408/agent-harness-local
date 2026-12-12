import type { AiStage, StoryRun } from "../contracts";

export function planKey(taskId: string, version: number | null): string {
  return `${taskId}:${version}`;
}

export function bundleKey(taskId: string, stage: AiStage): string {
  return `${taskId}:${stage}`;
}

export function profileKey(repositoryId: string, sourceCommit: string): string {
  return `${repositoryId}:${sourceCommit}`;
}

export function storyKey(
  run: Pick<StoryRun, "featureId" | "planVersion" | "storyId">,
): string {
  return `${run.featureId}:${run.planVersion}:${run.storyId}`;
}
