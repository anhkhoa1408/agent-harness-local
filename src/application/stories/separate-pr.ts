import { StoryMode } from "../../domain/constants/story-mode";
import { StoryRunState } from "../../domain/constants/story-run-state";
import { TaskReason } from "../../domain/constants/task-reason";
import { planKey, profileKey, storyKey } from "../../domain/utils/record-key";
import { TaskStatus } from "../../domain/constants/task-status";
import { ApplicationErrorCode, EventType } from "../constants/index";
import { ValidationLimits } from "../../domain/constants/validation-limits";
import { PipelineStage } from "../../domain/constants/pipeline-stage";
import type { ValidationPort } from "../validation";
import type { RuntimePort } from "../runtime";

import type {
  Plan,
  Repository,
  Story,
  StoryExecution,
  StoryRun,
  Task,
} from "../../domain/contracts";
import { selectedStories, projectStoryPlan } from "../../domain/stories";
import type { ApplicationStore, Delivery, StoryRepositoryPort } from "../ports";
import type { StoryStatePort } from "./state";

const attentionStatuses: readonly Task["status"][] = [
  TaskStatus.BLOCKED,
  TaskStatus.INTERRUPTED,
  TaskStatus.FAILED,
  TaskStatus.CANCELLED,
];

export async function prepareSeparateStory(
  store: ApplicationStore,
  stories: StoryStatePort,
  repository: StoryRepositoryPort,
  validation: ValidationPort,
  runtime: RuntimePort,
  task: Task,
  signal: AbortSignal,
): Promise<StoryRun> {
  const execution = stories.getExecution(task.id)!;
  const plan = validation.plan(
    store.plans.get(planKey(task.id, execution.selection.planVersion)),
  );
  const run = selectedStories(plan, execution.selection)
    .map((story) =>
      stories
        .listStoryRuns(task.id)
        .find((candidate) => candidate.storyId === story.id)!,
    )
    .find((candidate) => candidate.state !== StoryRunState.COMPLETED);

  if (!run) throw new Error(ApplicationErrorCode.STORIES_COMPLETE);

  if (run.childTaskId) return run;
  const repositoryRecord = validation.repository(
    store.repositories.get(task.repositoryId),
  );
  const story = plan.stories!.find(
    (candidate) => candidate.id === run.storyId,
  )!;
  const source = story.dependsOn.length
    ? await integratedTargetCommit(
        stories,
        repository,
        repositoryRecord,
        task,
        story,
        signal,
      )
    : task.sourceCommit;
  signal.throwIfAborted();

  return store.atomic(() => {
    const current = store.storyRuns.get(storyKey(run)) as StoryRun;

    if (current.childTaskId) return current;
    const child = createStoryChildTask(store, task, plan, story, source);
    const updated = {
      ...run,
      state: StoryRunState.RUNNING,
      childTaskId: child.id,
      baselineCommit: source,
      updatedAt: runtime.now(),
    };
    store.storyRuns.put(storyKey(updated), updated);
    store.storyExecutions.put(task.id, {
      ...execution,
      activeStoryId: story.id,
    });
    store.events.add(task.id, EventType.STORY_CHILD_CREATED, {
      storyId: story.id,
      childTaskId: child.id,
    });

    return updated;
  });
}

// A story that depends on others starts from the target branch, which must
// already contain every dependency's delivered commit.
async function integratedTargetCommit(
  stories: StoryStatePort,
  repository: StoryRepositoryPort,
  repositoryRecord: Repository,
  task: Task,
  story: Story,
  signal: AbortSignal,
) {
  const { root, remote } = repositoryRecord;

  if (remote)
    await repository.fetchBranch(root, remote, task.targetBranch, signal);
  const source = await repository.resolveCommit(
    root,
    remote
      ? `refs/remotes/${remote}/${task.targetBranch}`
      : `refs/heads/${task.targetBranch}`,
    signal,
  );

  for (const id of story.dependsOn) {
    const previous = stories
      .listStoryRuns(task.id)
      .find((candidate) => candidate.storyId === id);

    if (previous?.state !== StoryRunState.COMPLETED || !previous.commit)
      throw new Error(`story_dependency_not_integrated:${id}`);

    try {
      await repository.assertAncestor(root, previous.commit, source, signal);
    } catch {
      signal.throwIfAborted();
      throw new Error(`story_dependency_not_integrated:${id}`);
    }
  }

  return source;
}

// Runs inside the caller's transaction. When the child starts from the plan's
// source commit it inherits the projected story plan and repository profile.
function createStoryChildTask(
  store: ApplicationStore,
  task: Task,
  plan: Plan,
  story: Story,
  source: string,
) {
  let child = store.tasks.create({
    repositoryId: task.repositoryId,
    title: `${task.title}: ${story.title}`.slice(
      0,
      ValidationLimits.MAX_TITLE_CHARACTERS,
    ),
    requirement: `Implement ONLY story ${story.id}: ${story.outcome}. Acceptance: ${plan.criteria
      .filter((criterion) => story.criterionIds.includes(criterion.id))
      .map((criterion) => criterion.description)
      .join(
        "; ",
      )}. Other stories are out of scope. Feature background: ${task.requirement}`,
    sourceCommit: source,
    targetBranch: task.targetBranch,
    deliveryMode: task.deliveryMode,
    executionMode: task.executionMode,
    models: task.models,
    featureId: task.id,
    storyId: story.id,
  });

  // Children run on the feature's assignment instead of resolving their own.
  if (task.providers)
    child = store.tasks.update(
      child.id,
      child.revision,
      { providers: task.providers },
      {
        type: EventType.STORY_PROVIDERS_INHERITED,
        data: { featureId: task.id, providers: task.providers },
      },
    );

  if (source === plan.sourceCommit) {
    const projected = {
      ...projectStoryPlan(plan, story.id, source),
      taskId: child.id,
      version: 1,
    };
    store.plans.put(planKey(child.id, 1), projected);
    store.tasks.update(
      child.id,
      child.revision,
      {
        planVersion: 1,
        approvedPlanVersion: 1,
        stage: PipelineStage.PREPARE,
      },
      {
        type: EventType.STORY_PLAN_INHERITED,
        data: {
          featureId: task.id,
          version: plan.version,
          storyId: story.id,
        },
      },
    );
    const profile = store.profiles.get(profileKey(task.repositoryId, source));

    if (profile)
      store.profiles.put(profileKey(child.repositoryId, source), profile);
  }

  return child;
}

export async function reconcileFeatureStories(
  store: ApplicationStore,
  stories: StoryStatePort,
  runtime: RuntimePort,
  featureId: string,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const task = store.tasks.get(featureId);
  const execution = stories.getExecution(featureId);

  if (
    execution?.selection.mode !== StoryMode.SEPARATE_PR ||
    task.reason !== TaskReason.STORY_RUNNING ||
    task.status !== TaskStatus.BLOCKED
  )
    return;
  const allStoriesCompleted = () =>
    stories
      .listStoryRuns(featureId)
      .every((run) => run.state === StoryRunState.COMPLETED);

  store.atomic(() => {
    const activeRuns = stories
      .listStoryRuns(featureId)
      .filter(
        (run) => run.childTaskId && run.state !== StoryRunState.COMPLETED,
      );

    // Only the first child that finished or needs attention moves the feature.
    for (const run of activeRuns) {
      const child = store.tasks.get(run.childTaskId!);
      const delivery = store.deliveries.get(child.id);

      if (child.status === TaskStatus.COMPLETED && delivery) {
        completeStoryRun(store, runtime, task, execution, run, child, delivery);
        store.tasks.update(
          task.id,
          task.revision,
          featureProgress(execution, allStoriesCompleted()),
          { type: EventType.FEATURE_PROGRESS, data: { storyId: run.storyId } },
        );

        return;
      }

      if (attentionStatuses.includes(child.status)) {
        store.storyRuns.put(storyKey(run), {
          ...run,
          state:
            child.status === TaskStatus.INTERRUPTED
              ? StoryRunState.INTERRUPTED
              : StoryRunState.BLOCKED,
          updatedAt: runtime.now(),
        });
        store.tasks.update(
          task.id,
          task.revision,
          {
            status: TaskStatus.BLOCKED,
            reason: `story_child_attention:${child.id}`,
          },
          { type: EventType.STORY_ATTENTION, data: { childTaskId: child.id } },
        );

        return;
      }
    }

    if (allStoriesCompleted())
      store.tasks.update(
        task.id,
        task.revision,
        {
          stage: PipelineStage.DELIVER,
          status: TaskStatus.COMPLETED,
          reason: null,
        },
        { type: EventType.FEATURE_COMPLETED, data: {} },
      );
  });
}

function completeStoryRun(
  store: ApplicationStore,
  runtime: RuntimePort,
  task: Task,
  execution: StoryExecution,
  run: StoryRun,
  child: Task,
  delivery: Delivery,
) {
  store.storyRuns.put(storyKey(run), {
    ...run,
    state: StoryRunState.COMPLETED,
    commit: delivery.commit,
    prUrl: delivery.prUrl,
    checkpointPath: delivery.reportPath,
    updatedAt: runtime.now(),
  });
  store.events.add(task.id, EventType.STORY_COMPLETED, {
    storyId: run.storyId,
    childTaskId: child.id,
    commit: delivery.commit,
  });
}

// Feature status after one story child delivered.
function featureProgress(execution: StoryExecution, allCompleted: boolean) {
  if (allCompleted)
    return {
      stage: PipelineStage.DELIVER,
      status: TaskStatus.COMPLETED,
      reason: null,
    };

  const { continueAutomatically } = execution.selection;

  return {
    stage: PipelineStage.PREPARE,
    status: continueAutomatically ? TaskStatus.QUEUED : TaskStatus.PAUSED,
    reason: continueAutomatically ? null : TaskReason.STORY_CHECKPOINT,
  };
}
