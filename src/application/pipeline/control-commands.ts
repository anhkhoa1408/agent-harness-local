import { ApplicationErrorCode, EventType } from "../constants/index";
import { TaskStatus } from "../../domain/constants/task-status";
import type { PlanService } from "../planning";
import type { StoryService } from "../stories";
import type { ApplicationStore } from "../ports";
import type { RuntimePort } from "../runtime";
import type { ValidationPort } from "../validation";
import type { ProviderResolutionResult } from "../providers";
import type { ControlCommand } from "../../domain/contracts";
import type { ActiveStageAttempt } from "../pipeline-contracts";
import { processTaskControl } from "./task-control";
import { processPlanControl } from "./plan-control";

export function processControlCommand(
  store: ApplicationStore,
  storyService: StoryService,
  planService: PlanService,
  active: ActiveStageAttempt | null,
  controlCommand: ControlCommand,
  validation: ValidationPort,
  runtime: RuntimePort,
  providerResolution?: ProviderResolutionResult,
) {
  try {
    const task = store.tasks.get(controlCommand.taskId);
    if (task.revision !== controlCommand.expectedRevision)
      throw new Error(ApplicationErrorCode.REVISION_CONFLICT);
    if (
      [TaskStatus.COMPLETED, TaskStatus.CANCELLED].some(
        (value) => value === task.status,
      )
    )
      throw new Error(ApplicationErrorCode.TERMINAL_TASK);
    if (
      controlCommand.kind === "pause" ||
      controlCommand.kind === "cancel" ||
      controlCommand.kind === "configure" ||
      controlCommand.kind === "resume" ||
      controlCommand.kind === "start"
    ) {
      processTaskControl(
        store,
        storyService,
        active,
        task,
        controlCommand,
        validation,
        runtime,
        providerResolution,
      );
    } else if (
      controlCommand.kind === "approve" ||
      controlCommand.kind === "comment" ||
      controlCommand.kind === "revise" ||
      controlCommand.kind === "answer"
    ) {
      processPlanControl(
        store,
        storyService,
        planService,
        task,
        controlCommand,
        validation,
        runtime,
      );
    } else if (controlCommand.kind === "grant") {
      const payload = controlCommand.payload as {
        id: string;
        decision: string;
      };
      const approval = store.approvals.get(payload.id);
      if (
        !approval ||
        approval.taskId !== task.id ||
        approval.decision ||
        !["accept", "decline"].includes(payload.decision)
      )
        throw new Error(ApplicationErrorCode.APPROVAL_REQUEST_EXPIRED);
      store.approvals.put(payload.id, {
        ...approval,
        decision: payload.decision,
      });
    } else throw new Error(ApplicationErrorCode.APPROVAL_REQUEST_EXPIRED);
    store.commands.finish(controlCommand.id, { ok: true });
  } catch (error) {
    store.commands.finish(controlCommand.id, { error: String(error) });
    store.events.add(controlCommand.taskId, EventType.COMMAND_REJECTED, {
      commandId: controlCommand.id,
      error: String(error),
    });
  }
}
