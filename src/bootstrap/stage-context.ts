import {
  stageArtifactSegments,
  stageTaskSummary,
} from "../application/pipeline";
import { join } from "node:path";
import type { Store } from "../infrastructure/persistence/store";
import type { Task, Plan, Repository } from "../domain/contracts";
import { evidenceExclusions } from "../domain/evidence";
import { validation } from "../infrastructure/validation/gateway";
import { contextIO } from "../infrastructure/context/preparation";
import { verificationIO } from "../infrastructure/execution/verification";
import { deliveryIO } from "../infrastructure/delivery/adapters";
import { prepareWorktree } from "../infrastructure/repositories/worktree";
import { synchronizeBase } from "../infrastructure/repositories/prepare-base";
import { sourceDocuments } from "../infrastructure/repositories/inspect";
import { gitText } from "../infrastructure/repositories/git";
import { fingerprintWorktree } from "../infrastructure/repositories/fingerprint";
import { createServices } from "./services";

export function createStageContext(raw: Store, data: string) {
  const services = createServices(raw, data);
  const store = services.store;
  const storyService = services.stories;
  const planService = services.plans;

  const artifacts = (task: Task) =>
    join(
      data,
      ...stageArtifactSegments(task, storyService.getExecution(task.id)),
    );

  const repository = (task: Task) => ({
    ...validation.repository(store.repositories.get(task.repositoryId)),
    head: task.sourceCommit,
  });
  const planOf = (task: Task) => storyService.getExecutionPlan(task);
  const stageTask = (task: Task) =>
    stageTaskSummary(task, storyService.getExecution(task.id));
  const fingerprint = (task: Task, plan: Plan) =>
    fingerprintWorktree(
      task.worktree!,
      evidenceExclusions(plan),
      task.sourceCommit,
    );

  return {
    store,
    contextIO,
    verificationIO,
    deliveryIO: deliveryIO(data),
    repositoryIO: {
      sourceDocuments,
      prepareWorktree: (repo: Repository, task: Task) =>
        prepareWorktree(repo, task, join(data, "worktrees")),
      synchronizeBase: (
        repo: Repository,
        task: Task,
        path: string,
        signal: AbortSignal,
        resolve: (conflicts: string[]) => Promise<void>,
      ) =>
        synchronizeBase(
          repo,
          task,
          path,
          join(data, "worktrees"),
          signal,
          resolve,
        ),
      diff: (root: string, source: string) =>
        gitText(root, ["diff", source, "--"]),
    },
    validation,
    storyService,
    planService,
    artifacts,
    repository,
    planOf,
    stageTask,
    fingerprint,
  };
}
