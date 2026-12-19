import { TaskStatus } from "../../domain/constants/task-status";
import { TaskReason } from "../../domain/constants/task-reason";
import type { ControlCommand, Task } from "../../domain/contracts";
import { EventType, ProviderLoginHint } from "../constants/index";
import type { ApplicationStore } from "../ports";
import type { ProviderResolutionResult } from "../providers";
import { workerEvent as event } from "./events";

export function providerResolvedEvent({
  assignment,
  availability,
}: ProviderResolutionResult) {
  return event(EventType.PROVIDER_RESOLVED, {
    assignment,
    availability,
    loginHints: {
      claude: ProviderLoginHint.CLAUDE,
      codex: ProviderLoginHint.CODEX,
    },
  });
}

// No provider is ready: the task waits for the user to log in, keeping its stage.
export function blockWithoutProvider(
  store: ApplicationStore,
  task: Task,
  resolution: ProviderResolutionResult,
) {
  return store.tasks.update(
    task.id,
    task.revision,
    { status: TaskStatus.BLOCKED, reason: TaskReason.PROVIDER_UNAVAILABLE },
    providerResolvedEvent(resolution),
  );
}

// Start/resume re-resolve only routed tasks. A task without providers is either
// legacy (keeps Codex) or brand-new (resolved when the worker first claims it).
export function resolvesOnCommand(
  store: ApplicationStore,
  command: ControlCommand,
) {
  if (command.kind !== "start" && command.kind !== "resume") return false;

  const task = store.tasks
    .list()
    .find((candidate) => candidate.id === command.taskId);

  return Boolean(task?.providers);
}

// A brand-new task has never run an attempt; legacy tasks with attempts and no
// providers stay on the Codex path for good.
export function needsInitialProviders(store: ApplicationStore, task: Task) {
  return (
    !task.providers &&
    !store.attempts.list().some((attempt) => attempt.taskId === task.id)
  );
}
