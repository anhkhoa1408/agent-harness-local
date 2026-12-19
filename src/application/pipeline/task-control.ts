import { StoryMode } from "../../domain/constants/story-mode";
import {
  ApplicationErrorCode,
  EventType,
  ProviderLoginHint,
} from "../constants/index";
import { TaskStatus } from "../../domain/constants/task-status";
import { DomainErrorCode } from "../../domain/constants/domain-error-code";
import type { StoryService } from "../stories";
import type { Task, ControlCommand } from "../../domain/contracts";
import type { ApplicationStore } from "../ports";
import type { RuntimePort } from "../runtime";
import type { ValidationPort } from "../validation";
import type { ProviderResolutionResult } from "../providers";
import { workerEvent as event } from "./events";
import { TaskReason } from "../../domain/constants/task-reason";
import { StoryRunState } from "../../domain/constants/story-run-state";
import { storyKey } from "../stories";
import { applyEffortPolicy } from "../../domain/model-policy";
import type { ActiveStageAttempt } from "../pipeline-contracts";

export function processTaskControl(
  store: ApplicationStore,
  storyService: StoryService,
  active: ActiveStageAttempt | null,
  task: Task,
  controlCommand: ControlCommand,
  validation: ValidationPort,
  runtime: RuntimePort,
  providerResolution?: ProviderResolutionResult,
) {
  if (controlCommand.kind === "pause" || controlCommand.kind === "cancel") {
    for (const run of storyService
      .listStoryRuns(task.id)
      .filter(
        (storyRun) =>
          storyRun.childTaskId && storyRun.state !== StoryRunState.COMPLETED,
      )) {
      const child = store.tasks.get(run.childTaskId!);
      if (
        ![TaskStatus.COMPLETED, TaskStatus.CANCELLED].some(
          (value) => value === child.status,
        )
      )
        store.commands.enqueue({
          id: `${controlCommand.id}:child:${child.id}`,
          taskId: child.id,
          kind: controlCommand.kind,
          expectedRevision: child.revision,
          payload: {},
        });
    }

    if (active?.taskId === task.id) {
      active.stop =
        controlCommand.kind === "pause"
          ? TaskStatus.PAUSED
          : TaskStatus.CANCELLED;
      active.abort.abort();
    } else
      store.tasks.update(
        task.id,
        task.revision,
        {
          status:
            controlCommand.kind === "pause"
              ? TaskStatus.PAUSED
              : TaskStatus.CANCELLED,
          resumeStage: task.stage,
          reason: null,
        },
        event(`task.${controlCommand.kind}`),
      );

    if (!active || active.taskId !== task.id) {
      const run = storyService
        .listStoryRuns(task.featureId ?? task.id)
        .find((storyRun) =>
          task.featureId
            ? storyRun.childTaskId === task.id
            : storyRun.storyId ===
              storyService.getExecution(task.id)?.activeStoryId,
        );
      if (
        run &&
        run.state !== StoryRunState.COMPLETED &&
        run.state !== StoryRunState.PENDING
      )
        store.storyRuns.put(storyKey(run), {
          ...run,
          state: StoryRunState.INTERRUPTED,
          updatedAt: runtime.now(),
        });
    }
  } else if (controlCommand.kind === "configure") {
    if (task.status === TaskStatus.RUNNING)
      throw new Error(ApplicationErrorCode.STAGE_BOUNDARY_REQUIRED);
    const currentPayload = controlCommand.payload as {
      models?: unknown;
      deliveryMode?: unknown;
      executionMode?: unknown;
    };
    const patch: Partial<Task> = {};
    if (currentPayload.executionMode !== undefined)
      patch.executionMode = validation.executionMode(
        currentPayload.executionMode,
      );
    if (currentPayload.models)
      patch.models = applyEffortPolicy(
        validation.models(currentPayload.models),
      );
    if (
      currentPayload.deliveryMode === "local" ||
      currentPayload.deliveryMode === "github"
    )
      patch.deliveryMode = currentPayload.deliveryMode;
    store.tasks.update(
      task.id,
      task.revision,
      patch,
      event(EventType.TASK_CONFIGURED),
    );
  } else if (
    controlCommand.kind === "resume" ||
    controlCommand.kind === "start"
  ) {
    if (
      ![
        TaskStatus.PAUSED,
        TaskStatus.INTERRUPTED,
        TaskStatus.BLOCKED,
        TaskStatus.QUEUED,
      ].some((value) => value === task.status)
    )
      throw new Error(DomainErrorCode.INVALID_STATUS);
    if (task.reason === ApplicationErrorCode.RUNTIME_STATE_UNKNOWN)
      throw new Error(ApplicationErrorCode.RUNTIME_RECONCILIATION_REQUIRED);
    const execution = storyService.getExecution(task.id);
    const pending =
      execution?.selection.mode === StoryMode.SEPARATE_PR
        ? storyService
            .listStoryRuns(task.id)
            .find(
              (storyRun) =>
                storyRun.childTaskId &&
                storyRun.state !== StoryRunState.COMPLETED,
            )
        : undefined;
    if (pending) {
      const child = store.tasks.get(pending.childTaskId!);
      if (
        [TaskStatus.PAUSED, TaskStatus.INTERRUPTED, TaskStatus.BLOCKED].some(
          (value) => value === child.status,
        )
      )
        store.commands.enqueue({
          id: `${controlCommand.id}:child:${child.id}`,
          taskId: child.id,
          kind: "resume",
          expectedRevision: child.revision,
          payload: {},
        });
      store.tasks.update(
        task.id,
        task.revision,
        { status: TaskStatus.BLOCKED, reason: TaskReason.STORY_RUNNING },
        event(EventType.TASK_RESUMED),
      );
    } else if (providerResolution)
      applyProviderResolution(store, task, providerResolution);
    else
      store.tasks.update(
        task.id,
        task.revision,
        { status: TaskStatus.QUEUED, reason: null },
        event(EventType.TASK_RESUMED),
      );
  }
}

function applyProviderResolution(
  store: ApplicationStore,
  task: Task,
  { assignment, availability }: ProviderResolutionResult,
) {
  const data = {
    assignment,
    availability,
    loginHints: {
      claude: ProviderLoginHint.CLAUDE,
      codex: ProviderLoginHint.CODEX,
    },
  };

  store.atomic(() => {
    if (!assignment) {
      store.tasks.update(
        task.id,
        task.revision,
        { status: TaskStatus.BLOCKED, reason: TaskReason.PROVIDER_UNAVAILABLE },
        event(EventType.PROVIDER_RESOLVED, data),
      );

      return;
    }

    store.tasks.update(
      task.id,
      task.revision,
      { status: TaskStatus.QUEUED, reason: null, providers: assignment },
      event(EventType.TASK_RESUMED),
    );
    store.events.add(task.id, EventType.PROVIDER_RESOLVED, data);
  });
}
