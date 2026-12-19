import { TaskReason } from "../../domain/constants/task-reason";
import { StoryMode } from "../../domain/constants/story-mode";
import { StoryRunState } from "../../domain/constants/story-run-state";
import { TaskStatus } from "../../domain/constants/task-status";
import { PipelineStage } from "../../domain/constants/pipeline-stage";
import {
  commitEffectKey,
  planKey,
  storyKey,
} from "../../domain/utils/record-key";
import { selectedStories } from "../../domain/stories";
import { evidenceExclusions } from "../../domain/evidence";
import {
  ApplicationErrorCode,
  EffectState,
  EventType,
} from "../constants/index";
import type { Task } from "../../domain/contracts";
import type { ApplicationStore, StoryRepositoryPort } from "../ports";
import type { ValidationPort } from "../validation";
import type { RuntimePort } from "../runtime";
import type { StoryStatePort } from "./state";

export function assertEvidence(
  store: ApplicationStore,
  stories: StoryStatePort,
  task: Task,
) {
  const execution = stories.getExecution(task.id);
  if (!execution || execution.selection.mode !== StoryMode.SHARED_PR) return;
  const expected = {
    storyId: execution.aggregate ? null : execution.activeStoryId,
    planVersion: task.planVersion,
    baselineCommit: task.sourceCommit,
  };
  if (
    JSON.stringify(store.storyEvidence.get(task.id)) !==
    JSON.stringify(expected)
  )
    throw new Error(ApplicationErrorCode.STALE_STORY_EVIDENCE);
}

export function recordEvidence(
  store: ApplicationStore,
  stories: StoryStatePort,
  task: Task,
) {
  const execution = stories.getExecution(task.id);
  if (execution?.selection.mode === StoryMode.SHARED_PR)
    store.storyEvidence.put(task.id, {
      storyId: execution.aggregate ? null : execution.activeStoryId,
      planVersion: task.planVersion,
      baselineCommit: task.sourceCommit,
    });
}

export function completeSharedStory(
  store: ApplicationStore,
  stories: StoryStatePort,
  validation: ValidationPort,
  runtime: RuntimePort,
  task: Task,
  checkpoint: {
    commit: string;
    checkpointPath: string;
    checkpointArtifactId?: string;
  },
) {
  const execution = stories.getExecution(task.id)!;
  const run = stories
    .listStoryRuns(task.id)
    .find((storyRun) => storyRun.storyId === execution.activeStoryId)!;

  return store.atomic(() => {
    store.storyRuns.put(storyKey(run), {
      ...run,
      state: StoryRunState.COMPLETED,
      ...checkpoint,
      updatedAt: runtime.now(),
    });
    const plan = validation.plan(
      store.plans.get(planKey(task.id, task.planVersion)),
    );
    const next = selectedStories(plan, execution.selection).find(
      (story) =>
        !stories
          .listStoryRuns(task.id)
          .some(
            (storyRun) =>
              storyRun.storyId === story.id &&
              storyRun.state === StoryRunState.COMPLETED,
          ),
    );
    store.storyExecutions.put(task.id, {
      ...execution,
      activeStoryId: next?.id ?? null,
      baselineCommit: checkpoint.commit,
      aggregate: !next,
    });
    store.checks.delete(task.id);
    store.reviews.delete(task.id);
    store.acceptance.delete(task.id);
    store.storyEvidence.delete(task.id);
    store.events.add(task.id, EventType.STORY_CHECKPOINT, {
      storyId: run.storyId,
      ...checkpoint,
    });
    const result = {
      stage: next ? PipelineStage.PREPARE : PipelineStage.VERIFY,
      status: execution.selection.continueAutomatically
        ? TaskStatus.QUEUED
        : TaskStatus.PAUSED,
      reason: execution.selection.continueAutomatically
        ? null
        : TaskReason.STORY_CHECKPOINT,
      output: checkpoint,
    };
    const current = store.tasks.get(task.id);
    store.tasks.update(
      task.id,
      current.revision,
      {
        stage: result.stage,
        status: result.status,
        reason: result.reason,
        resumeStage: null,
      },
      {
        type: EventType.STORY_ADVANCED,
        data: { storyId: next?.id ?? null, aggregate: !next },
      },
    );

    return result;
  });
}

export async function assertSharedHead(
  store: ApplicationStore,
  stories: StoryStatePort,
  repository: StoryRepositoryPort,
  task: Task,
  delivery = false,
) {
  const execution = stories.getExecution(task.id);
  if (execution?.selection.mode !== StoryMode.SHARED_PR || !task.worktree)
    return;
  const head = await repository.head(task.worktree);
  if (head === execution.baselineCommit) return;

  if (delivery && execution.aggregate) {
    const plan = stories.getExecutionPlan(task);
    const fingerprint = await repository.fingerprintWorktree(
      task.worktree,
      evidenceExclusions(plan),
      task.sourceCommit,
    );
    const effect = store.effects.get(commitEffectKey(task.id, fingerprint));
    if (effect?.state === EffectState.CONFIRMED && effect.commit === head)
      return;
    if (
      effect?.state === EffectState.INTENT &&
      effect.parent === execution.baselineCommit &&
      (await repository.headParent(task.worktree)) === effect.parent &&
      (await repository.headMessage(task.worktree)) ===
        `feat: ${task.title}\n\nHarness-Task: ${task.id}`
    )
      return;
  }

  throw new Error(ApplicationErrorCode.STORY_HEAD_CHANGED);
}
