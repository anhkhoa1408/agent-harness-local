import { StoryMode } from "../../../domain/constants/story-mode";
import { PipelineStage } from "../../../domain/constants/pipeline-stage";
import { TaskStatus } from "../../../domain/constants/task-status";
import { createStoryCheckpoint, createDelivery } from "../../delivery";

import type { StageHandlerContext } from "../context";
import type { StageHandler } from "../../pipeline-contracts";

export function createDeliverHandler(
  context: StageHandlerContext,
): StageHandler {
  const { store, planOf, storyService } = context;

  return async (task, signal) => {
    const execution = storyService.getExecution(task.id);

    if (execution?.selection.mode === StoryMode.SHARED_PR) {
      storyService.assertEvidence(task);

      if (!execution.aggregate) {
        const checkpoint = await createStoryCheckpoint(
          store,
          context.deliveryIO,
          context.validation,
          task,
          signal,
          storyService.getCheckpointContext(task),
        );
        signal.throwIfAborted();

        return storyService.completeSharedStory(task, checkpoint);
      }
    }

    await storyService.assertSharedHead(task, true);
    const delivery = await createDelivery(
      store,
      context.deliveryIO,
      context.validation,
      execution?.selection.mode === StoryMode.SHARED_PR
        ? {
            plan: planOf(task),
            reportAppendix: `\n\n## Story checkpoints\n${storyService
              .listStoryRuns(task.id)
              .map(
                (storyRun) =>
                  `- ${storyRun.storyId}: ${storyRun.state}; commit ${storyRun.commit ?? "—"}`,
              )
              .join("\n")}`,
          }
        : {},
    )(task, signal);
    store.deliveries.put(task.id, delivery);

    return {
      stage: PipelineStage.DELIVER,
      status: TaskStatus.COMPLETED,
      reason: null,
      output: delivery,
    };
  };
}
