import { StoryRunState } from "./constants/story-run-state";
import { DomainErrorCode } from "./constants/domain-error-code";
import type { Plan, StoryRun } from "./contracts";
import { projectStoryPlan } from "./stories";

function comparable(plan: Plan) {
  const {
    taskId: _id,
    version: _version,
    sourceCommit: _source,
    ...scope
  } = plan;

  return JSON.stringify(scope);
}

export function assertCompletedStoryScopeUnchanged(
  previous: Plan,
  plan: Plan,
  runs: StoryRun[],
) {
  for (const run of runs.filter(
    (currentRun) => currentRun.state === StoryRunState.COMPLETED,
  )) {
    if (
      !plan.stories?.some((story) => story.id === run.storyId) ||
      comparable(
        projectStoryPlan(previous, run.storyId, previous.sourceCommit),
      ) !== comparable(projectStoryPlan(plan, run.storyId, plan.sourceCommit))
    )
      throw new Error(DomainErrorCode.COMPLETED_STORY_CHANGED);
    const old = previous.stories!.find((story) => story.id === run.storyId)!;
    const next = plan.stories!.find((story) => story.id === run.storyId)!;
    if (JSON.stringify(old) !== JSON.stringify(next))
      throw new Error(DomainErrorCode.COMPLETED_STORY_CHANGED);
  }
}
