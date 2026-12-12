import { RecordKind } from "./constants/record-kind";
import type { ApplicationStore, RecordSlice } from "../../application/ports";
import type { Store } from "./store";

type SliceValue<Name extends keyof ApplicationStore> =
  ApplicationStore[Name] extends RecordSlice<infer Value> ? Value : never;

// Closures retain the supplied (possibly fenced) store and its transaction scope.
export function createRepositories(store: Store): ApplicationStore {
  function records<Value>(kind: string): RecordSlice<Value> {
    return {
      get: (id: string) => store.getRecord(kind, id) as Value | null,
      put: (id: string, value: Value) => store.putRecord(kind, id, value),
      list: () => store.listRecords(kind) as Value[],
      delete: (id: string) => store.deleteRecord(kind, id),
    };
  }

  return {
    atomic: (work) => store.atomic(work),
    tasks: {
      get: (id) => store.getTask(id),
      list: () => store.listTasks(),
      create: (task) => store.createTask(task),
      update: (...args) => store.updateTask(...args),
    },
    events: {
      add: (...args) => store.addEvent(...args),
      list: (...args) => store.events(...args),
    },
    commands: {
      enqueue: (command) => store.enqueue(command),
      next: () => store.nextCommand(),
      running: () => store.runningCommands(),
      finish: (...args) => store.finishCommand(...args),
    },
    registry: { remove: (id) => store.removeRepository(id) },
    plans: records<SliceValue<"plans">>(RecordKind.PLAN),
    repositories: records<SliceValue<"repositories">>(RecordKind.REPOSITORY),
    settings: records<SliceValue<"settings">>(RecordKind.SETTINGS),
    profiles: records<SliceValue<"profiles">>(RecordKind.PROFILE),
    planComments: records<SliceValue<"planComments">>(RecordKind.PLAN_COMMENT),
    storyRuns: records<SliceValue<"storyRuns">>(RecordKind.STORY_RUN),
    storyExecutions: records<SliceValue<"storyExecutions">>(
      RecordKind.STORY_EXECUTION,
    ),
    storyEvidence: records<SliceValue<"storyEvidence">>(
      RecordKind.STORY_EVIDENCE,
    ),
    checks: records<SliceValue<"checks">>(RecordKind.CHECKS),
    reviews: records<SliceValue<"reviews">>(RecordKind.REVIEW),
    acceptance: records<SliceValue<"acceptance">>(RecordKind.ACCEPTANCE),
    deliveries: records<SliceValue<"deliveries">>(RecordKind.DELIVERY),
    effects: records<SliceValue<"effects">>(RecordKind.EFFECT),
    artifacts: records<SliceValue<"artifacts">>(RecordKind.ARTIFACT),
    analyses: records<SliceValue<"analyses">>(RecordKind.ANALYSIS),
    bundles: records<SliceValue<"bundles">>(RecordKind.BUNDLE),
    attempts: records<SliceValue<"attempts">>(RecordKind.ATTEMPT),
    runtimes: records<SliceValue<"runtimes">>(RecordKind.RUNTIME),
    parents: records<SliceValue<"parents">>(RecordKind.PARENT),
    approvals: records<SliceValue<"approvals">>(RecordKind.APPROVAL),
    health: records<SliceValue<"health">>(RecordKind.HEALTH),
    ownership: records<SliceValue<"ownership">>(RecordKind.OWNERSHIP),
    exclusions: records<SliceValue<"exclusions">>(RecordKind.EXCLUSION),
    preparations: records<SliceValue<"preparations">>(RecordKind.PREPARATION),
    answers: records<SliceValue<"answers">>(RecordKind.ANSWER),
    sessions: records<SliceValue<"sessions">>(RecordKind.SESSION),
  };
}
