import { StoryRunState } from "../../domain/constants/story-run-state";
import { AttemptStatus } from "../../domain/constants/attempt-status";
import { TaskReason } from "../../domain/constants/task-reason";
import { WorkerLease } from "../../domain/constants/worker-lease";
import {
  ApplicationErrorCode,
  EventType,
  WorkerTiming,
} from "../constants/index";
import { TaskStatus } from "../../domain/constants/task-status";
import { PipelineStage } from "../../domain/constants/pipeline-stage";
import type { ApplicationStore } from "../ports";
import type { RuntimePort, Lease } from "../runtime";
import type { ValidationPort } from "../validation";
import type { PlanService } from "../planning";
import type {
  ProviderResolution,
  ProviderResolutionResult,
} from "../providers";
import { StoryService, storyKey } from "../stories";

import { applyEffortPolicy } from "../../domain/model-policy";
import type { Task } from "../../domain/contracts";
import type {
  Attempt,
  Handlers,
  ActiveStageAttempt,
} from "../pipeline-contracts";
import { workerEvent as event } from "./events";
import { restoreInterruptedTasks } from "./recover-state";
import { processControlCommand } from "./control-commands";
import { executeStageAttempt, findStoryRun } from "./attempt-execution";
import {
  blockWithoutProvider,
  needsInitialProviders,
  providerResolvedEvent,
  resolvesOnCommand,
} from "./provider-assignment";
export interface WorkerLeasePort {
  claim(owner: string, now: number, ttl: number): Lease | null;
  renew(lease: Lease, now: number, ttl: number): boolean;
  release(lease: Lease): void;
  scope(lease: Lease): {
    store: ApplicationStore;
    handlers: Handlers;
    storyService: StoryService;
    planService: PlanService;
  };
}
type WorkerScope = ReturnType<WorkerLeasePort["scope"]>;
type PendingProviders = {
  task: Task;
  resolution: ProviderResolutionResult;
};
const storyRunStages: readonly Task["stage"][] = [
  PipelineStage.IMPLEMENT,
  PipelineStage.REPAIR,
  PipelineStage.VERIFY,
  PipelineStage.REVIEW,
];

// Oldest queued task first; the claim and its provider peek share this rule.
function nextQueuedTask(store: ApplicationStore) {
  return store.tasks
    .list()
    .reverse()
    .find((task) => task.status === TaskStatus.QUEUED);
}

export class WorkerRuntime {
  private active: ActiveStageAttempt | null = null;
  private lost = false;
  constructor(
    private readonly leases: WorkerLeasePort,
    private readonly runtime: RuntimePort,
    private readonly validation: ValidationPort,
    private readonly signal: AbortSignal,
    private readonly providerResolution?: ProviderResolution,
  ) {}
  async run() {
    const { runtime, signal } = this;
    const lease = this.leases.claim(
      runtime.id(),
      runtime.now(),
      WorkerLease.WORKER_LEASE_TTL_MS,
    );

    if (!lease) throw new Error(ApplicationErrorCode.WORKER_ALREADY_RUNNING);
    const scope = this.leases.scope(lease);
    const { store } = scope;
    const bootId = runtime.bootIdentity();
    store.health.put("worker", { at: runtime.now(), owner: lease.owner });
    const stopHeartbeat = this.startHeartbeat(lease, store);
    const stop = () => this.active?.abort.abort();
    signal.addEventListener("abort", stop);
    restoreInterruptedTasks(store, bootId);

    try {
      while (!signal.aborted && !this.lost) {
        await this.processPendingCommands(scope);

        if (signal.aborted) break;
        await this.reconcileRunningFeatures(scope);

        if (!this.active && !store.exclusions.list().length) {
          const pending = await this.resolveNextQueuedTask(store);

          if (signal.aborted) break;
          const claimed = this.claimNextQueuedTask(
            scope,
            lease,
            bootId,
            pending,
          );

          if (claimed) this.startAttempt(scope, bootId, claimed);
        }

        await runtime.sleep(WorkerTiming.WORKER_POLL_INTERVAL_MS);
      }

      const pending = this.active;

      if (pending) {
        pending.abort.abort();
        await pending.promise;
      }
    } finally {
      stopHeartbeat();
      signal.removeEventListener("abort", stop);
      if (!this.lost) store.health.put("worker", { at: 0, owner: lease.owner });
      this.leases.release(lease);
    }
  }
  // Renews the lease; on loss, aborts the active attempt and stops the loop.
  private startHeartbeat(lease: Lease, store: ApplicationStore) {
    const { runtime } = this;

    return runtime.every(WorkerLease.WORKER_HEARTBEAT_INTERVAL_MS, () => {
      if (
        !this.leases.renew(
          lease,
          runtime.now(),
          WorkerLease.WORKER_LEASE_TTL_MS,
        )
      ) {
        this.lost = true;
        this.active?.abort.abort();
      } else
        store.health.put("worker", {
          at: runtime.now(),
          owner: lease.owner,
        });
    });
  }
  private async processPendingCommands(scope: WorkerScope) {
    const { store, storyService, planService } = scope;
    let command;

    while ((command = store.commands.next())) {
      // Availability checks are async: finish them before any SQLite write.
      const providerResolution =
        this.providerResolution && resolvesOnCommand(store, command)
          ? await this.providerResolution.resolve(this.signal)
          : undefined;

      processControlCommand(
        store,
        storyService,
        planService,
        this.active,
        command,
        this.validation,
        this.runtime,
        providerResolution,
      );
    }
  }
  // Peeks the task the next claim would take and, when it is brand-new, runs
  // the async availability checks before the claim transaction.
  private async resolveNextQueuedTask(
    store: ApplicationStore,
  ): Promise<PendingProviders | null> {
    if (!this.providerResolution) return null;

    const next = nextQueuedTask(store);

    if (!next || !needsInitialProviders(store, next)) return null;
    const resolution = await this.providerResolution.resolve(this.signal);

    return { task: next, resolution };
  }
  private async reconcileRunningFeatures(scope: WorkerScope) {
    const { store, storyService } = scope;
    const features = store.tasks
      .list()
      .filter(
        (task) =>
          task.splitIntoStories &&
          task.status === TaskStatus.BLOCKED &&
          task.reason === TaskReason.STORY_RUNNING,
      );

    for (const feature of features)
      await storyService.reconcileFeatureStories(feature.id, this.signal);
  }
  // One transaction: mark the task running, record the attempt, the story run
  // and the boot ownership. Write order is part of the recovery contract.
  private claimNextQueuedTask(
    scope: WorkerScope,
    lease: Lease,
    bootId: string | null,
    pending: PendingProviders | null,
  ) {
    const { store, storyService } = scope;
    const { runtime } = this;

    return store.atomic(() => {
      let next = nextQueuedTask(store);

      if (!next) return null;

      if (this.providerResolution && needsInitialProviders(store, next)) {
        // The peeked task changed since its checks ran: the next tick resolves again.
        if (
          pending?.task.id !== next.id ||
          pending.task.revision !== next.revision
        )
          return null;

        if (!pending.resolution.assignment) {
          blockWithoutProvider(store, next, pending.resolution);

          return null;
        }

        next = store.tasks.update(
          next.id,
          next.revision,
          { providers: pending.resolution.assignment },
          providerResolvedEvent(pending.resolution),
        );
      }

      const abort = new AbortController();
      const execution = storyService.getExecution(next.id);
      const attempt: Attempt = {
        id: runtime.id(),
        taskId: next.id,
        storyId: execution?.activeStoryId ?? next.storyId ?? null,
        planVersion: next.planVersion,
        baselineCommit: execution?.baselineCommit ?? next.sourceCommit,
        stage: next.stage,
        leaseEpoch: lease.epoch,
        status: AttemptStatus.RUNNING,
        output: null,
        model:
          applyEffortPolicy(next.models)[next.stage as keyof Task["models"]] ??
          null,
        bundleHash: null,
        threadId: null,
        turnId: null,
        fingerprint: null,
      };
      const task = store.tasks.update(
        next.id,
        next.revision,
        {
          status: TaskStatus.RUNNING,
          repairCount:
            next.repairCount + (next.stage === PipelineStage.REPAIR ? 1 : 0),
        },
        event(EventType.STAGE_STARTED, {
          attemptId: attempt.id,
          stage: next.stage,
          model: attempt.model,
        }),
      );
      store.attempts.put(attempt.id, attempt);
      const storyRun = findStoryRun(storyService, next, attempt);

      if (
        storyRun &&
        !storyRun.childTaskId &&
        storyRunStages.includes(next.stage)
      )
        store.storyRuns.put(storyKey(storyRun), {
          ...storyRun,
          state: StoryRunState.RUNNING,
          baselineCommit: attempt.baselineCommit!,
          updatedAt: runtime.now(),
        });
      store.ownership.put(next.id, {
        bootId,
        workerPid: runtime.pid,
      });

      return { next, task, attempt, abort };
    });
  }
  private startAttempt(
    scope: WorkerScope,
    bootId: string | null,
    claimed: NonNullable<ReturnType<WorkerRuntime["claimNextQueuedTask"]>>,
  ) {
    const { next, task, attempt, abort } = claimed;
    const entry = {
      taskId: next.id,
      abort,
      stop: null as "paused" | "cancelled" | null,
      promise: Promise.resolve(),
    };
    this.active = entry;
    entry.promise = this.executeAttempt(
      scope.store,
      scope.handlers,
      scope.storyService,
      bootId,
      next,
      attempt,
      task,
      entry,
    );
  }
  private async executeAttempt(
    store: ApplicationStore,
    handlers: Handlers,
    storyService: StoryService,
    bootId: string | null,
    next: Task,
    attempt: Attempt,
    task: Task,
    entry: ActiveStageAttempt,
  ) {
    try {
      await executeStageAttempt({
        store,
        handlers,
        storyService,
        bootId,
        queuedTask: next,
        runningTask: task,
        attempt,
        entry,
        signal: this.signal,
        hasLostLease: () => this.lost,
        runtime: this.runtime,
      });
    } finally {
      if (this.active === entry) this.active = null;
    }
  }
}
