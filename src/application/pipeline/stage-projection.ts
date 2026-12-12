import { StoryMode } from "../../domain/constants/story-mode";
import type { StoryExecution, Task } from "../../domain/contracts";

// Artifact folder segments under the data directory. Shared-PR stories keep
// one folder per plan version and story (or "aggregate" for final checks).
export function stageArtifactSegments(
  task: Task,
  execution: StoryExecution | null,
): string[] {
  if (execution?.selection.mode !== StoryMode.SHARED_PR)
    return ["artifacts", task.id];

  return [
    "artifacts",
    task.id,
    `stories-v${execution.selection.planVersion}`,
    execution.aggregate ? "aggregate" : execution.activeStoryId!,
  ];
}

// Task summary sent to stage agents.
export function stageTaskSummary(task: Task, execution: StoryExecution | null) {
  return {
    id: task.id,
    title: task.title,
    requirement: task.requirement,
    sourceCommit: task.sourceCommit,
    planVersion: task.planVersion,
    splitIntoStories: task.splitIntoStories,
    storyId: execution?.activeStoryId ?? task.storyId ?? null,
  };
}
