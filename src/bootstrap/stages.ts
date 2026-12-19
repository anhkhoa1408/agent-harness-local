import { createStageContext } from "./stage-context";
import type { Store } from "../infrastructure/persistence/store";
import type { AgentClient } from "../infrastructure/codex/types";
import type { AgentExecutionPort } from "../application/execution-contracts";
import { StageAgentExecutor } from "../application/agent-execution";
import { ModelService } from "../application/models";
import { createHandlers as handlers } from "../application/pipeline";
import {
  contextIO,
  packetIO,
  supportsApproval,
} from "../infrastructure/context/preparation";
import { systemRuntime } from "../infrastructure/runtime/system";
const unavailableClaude: Pick<AgentExecutionPort, "runDirectTurn"> = {
  runDirectTurn: async () => {
    throw new Error("Claude runner is not configured");
  },
};
export { unavailableHandlers } from "../application/pipeline";

export function createHandlers(
  store: Store,
  client: AgentClient,
  data: string,
  claude: Pick<AgentExecutionPort, "runDirectTurn"> = unavailableClaude,
) {
  const base = createStageContext(store, data);

  return handlers({
    ...base,
    executor: new StageAgentExecutor(
      base,
      client,
      claude,
      new ModelService({ get: () => null, put: () => {} }, client),
      contextIO,
      packetIO,
      systemRuntime,
      supportsApproval,
    ),
  });
}
