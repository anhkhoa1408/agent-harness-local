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

export function commitEffectKey(prefix: string, fingerprint: string): string {
  return `${prefix}:commit:${fingerprint}`;
}

export function pushEffectKey(
  taskId: string,
  commit: string,
  branch: string,
): string {
  return `${taskId}:push:${commit}:${branch}`;
}

export function pullRequestEffectKey(
  taskId: string,
  commit: string,
  branch: string,
  targetBranch: string,
): string {
  return `${taskId}:pr:${commit}:${branch}:${targetBranch}`;
}
