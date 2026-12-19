import type {
  Task,
  NewTask,
  Plan,
  Repository,
  RepoProfile,
  PlanComment,
  StoryRun,
  StoryExecution,
  Review,
  Analysis,
  ModelChoice,
  ModelMap,
  ExecutionMode,
  Stage,
  ControlCommand,
  Event,
} from "../domain/contracts";
import type { ProviderId } from "../domain/constants/provider";
import type { CheckResult } from "../domain/evidence";
import type { Bundle, NativeChildResult } from "./execution-contracts";
import type { Attempt } from "./pipeline-contracts";
export type Delivery = {
  mode: "github" | "local";
  commit: string;
  reportPath: string;
  prUrl: string | null;
};
export type StoryEvidence = {
  storyId: string | null;
  planVersion: number | null;
  baselineCommit: string;
};
export type AcceptanceRecord = {
  passed: boolean;
  errors: string[];
  fingerprint: string;
};
export type EffectRecord = {
  state: string;
  parent?: string;
  commit?: string;
  head?: string;
  url?: string;
  headCommit?: string;
  base?: string;
  [key: string]: unknown;
};
export type ArtifactRecord = {
  id: string;
  taskId: string;
  path: string;
  type: string;
};
export type RuntimeRecord = {
  stage: Stage;
  model: ModelChoice;
  bundleHash: string;
  attemptId: string;
  state: "preparing" | "running" | "stopped" | "unknown";
  threadId: string | null;
  turnId?: string | null;
  child?:
    | NativeChildResult
    | { threadId: string; parentThreadId: string; model: ModelChoice };
  parentModel?: ModelChoice;
  usage?: unknown;
  provider?: ProviderId;
  routeReason?: string;
};
export type ParentRecord = { threadId: string; model?: ModelChoice };
export type ApprovalRecord = {
  id: string;
  taskId: string;
  requestId: string | number;
  method: string;
  params: unknown;
  decision: string | null;
};
export type HealthRecord = { at: number; owner?: string };
export type OwnershipRecord = { bootId: string | null; workerPid: number };
export type ExclusionRecord = {
  taskId: string;
  reason: string;
  bootId: string | null;
};
export type PreparationRecord = {
  path: string;
  sourceCommit: string;
  baseCommit: string;
};
export type AnswerRecord = { answer: string; at: number };
// Legacy rows from the removed Settings page; stored but no longer read.
export type SettingsRecord = { models: ModelMap; executionMode: ExecutionMode };
export type SessionRecord = { csrf: string; expiresAt: number };
// Typed key/value slice over one record kind. A type only, not a base repository.
export type RecordSlice<Value> = {
  get(id: string): Value | null;
  put(id: string, value: Value): void;
  list(): Value[];
  delete(id: string): void;
};
export interface UnitOfWork {
  atomic<T>(work: () => T): T;
}
export interface ApplicationStore extends UnitOfWork {
  tasks: {
    get(id: string): Task;
    list(): Task[];
    create(task: NewTask): Task;
    update(
      id: string,
      expectedRevision: number,
      patch: Partial<Task>,
      event: { type: string; data: unknown },
    ): Task;
  };
  events: {
    add(taskId: string, type: string, data: unknown): void;
    list(taskId: string, after: number): Event[];
  };
  commands: {
    enqueue(command: ControlCommand): boolean;
    next(): ControlCommand | null;
    running(): ControlCommand[];
    finish(id: string, outcome: unknown): void;
  };
  registry: { remove(repositoryId: string): string[] };
  plans: RecordSlice<Plan>;
  repositories: RecordSlice<Repository>;
  settings: RecordSlice<SettingsRecord>;
  profiles: RecordSlice<RepoProfile>;
  planComments: RecordSlice<PlanComment>;
  storyRuns: RecordSlice<StoryRun>;
  storyExecutions: RecordSlice<StoryExecution>;
  storyEvidence: RecordSlice<StoryEvidence>;
  checks: RecordSlice<CheckResult[]>;
  reviews: RecordSlice<Review>;
  acceptance: RecordSlice<AcceptanceRecord>;
  deliveries: RecordSlice<Delivery>;
  effects: RecordSlice<EffectRecord>;
  artifacts: RecordSlice<ArtifactRecord>;
  analyses: RecordSlice<Analysis>;
  bundles: RecordSlice<Bundle>;
  attempts: RecordSlice<Attempt>;
  runtimes: RecordSlice<RuntimeRecord>;
  parents: RecordSlice<ParentRecord>;
  approvals: RecordSlice<ApprovalRecord>;
  health: RecordSlice<HealthRecord>;
  ownership: RecordSlice<OwnershipRecord>;
  exclusions: RecordSlice<ExclusionRecord>;
  preparations: RecordSlice<PreparationRecord>;
  answers: RecordSlice<AnswerRecord>;
  sessions: RecordSlice<SessionRecord>;
}
export interface StoryRepositoryPort {
  resolveCommit(
    root: string,
    ref: string,
    signal?: AbortSignal,
  ): Promise<string>;
  validateBranch(root: string, branch: string): Promise<void>;
  fetchBranch(
    root: string,
    remote: string,
    branch: string,
    signal?: AbortSignal,
  ): Promise<void>;
  assertAncestor(
    root: string,
    ancestor: string,
    commit: string,
    signal?: AbortSignal,
  ): Promise<void>;
  head(root: string): Promise<string>;
  headParent(root: string): Promise<string>;
  headMessage(root: string): Promise<string>;
  fingerprintWorktree(
    root: string,
    excluded: string[],
    sourceCommit: string,
  ): Promise<string>;
}
