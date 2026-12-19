import { Provider, type ProviderId } from "../../domain/constants/provider";
import { TaskReason } from "../../domain/constants/task-reason";
import { routeModel } from "../../domain/model-router";
import { buildRouteInput } from "./route-input";
import { ApplicationErrorCode } from "../constants/index";
import {
  parentAgentModel,
  resolveModel,
  type ModelInfo,
} from "../../domain/model-policy";
import {
  type AiStage,
  type ModelMap,
  type ModelChoice,
  type Plan,
  type Stage,
  type Task,
} from "../../domain/contracts";
export interface ModelCatalogPort {
  listModels(): Promise<ModelInfo[]>;
}
export class ModelService {
  constructor(private readonly catalog: ModelCatalogPort) {}
  async resolveAttempt(role: AiStage, models: ModelMap, parent: ModelChoice) {
    const catalog = await this.catalog.listModels();
    if (
      !catalog.some(
        (modelInfo) =>
          modelInfo.id === parent.model &&
          modelInfo.efforts.includes(parent.effort),
      )
    )
      throw new Error(ApplicationErrorCode.PARENT_MODEL_UNAVAILABLE);

    return resolveModel(role, models, {}, catalog);
  }
  // Routes model and effort for one run. Codex models are checked against the
  // catalog and never downgraded; Claude models are validated by the CLI.
  async route(
    task: Task,
    stage: AiStage,
    runtimeStage: Stage,
    provider: ProviderId,
    plan: Plan | null = null,
  ): Promise<ModelChoice & { reason: string }> {
    const route = routeModel(
      buildRouteInput(task, stage, runtimeStage, provider, plan),
    );

    if (provider === Provider.CODEX) {
      const catalog = await this.catalog.listModels();
      const info = catalog.find((modelInfo) => modelInfo.id === route.model);

      if (!info)
        throw new Error(`${TaskReason.MODEL_UNAVAILABLE}: ${route.model}`);

      if (!info.efforts.includes(route.effort))
        throw new Error(
          `${TaskReason.MODEL_UNAVAILABLE}: ${route.model} does not support effort ${route.effort}`,
        );

      if (
        !catalog.some(
          (modelInfo) =>
            modelInfo.id === parentAgentModel.model &&
            modelInfo.efforts.includes(parentAgentModel.effort),
        )
      )
        throw new Error(ApplicationErrorCode.PARENT_MODEL_UNAVAILABLE);
    }

    return { model: route.model, effort: route.effort, reason: route.reason };
  }
}
