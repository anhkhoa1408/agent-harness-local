import { resolve, join } from "node:path";
import { openStore } from "../infrastructure/persistence/store";
import { runWorker } from "./worker";
import { createHandlers } from "./stages";
import { connectCodex } from "../infrastructure/codex/client";
import type { AgentClient } from "../infrastructure/codex/types";
import { CodexLogin } from "../infrastructure/codex/login";
import { ClaudeCliClient } from "../infrastructure/claude/client";
import { CliProviderAvailability } from "../infrastructure/providers/availability";
import { FixedProviderAvailability } from "../infrastructure/providers/fixed-availability";
import { Provider } from "../domain/constants/provider";
import type { AgentExecutionPort } from "../application/execution-contracts";
import { ProviderResolution } from "../application/providers";

export async function startWorker() {
  const data = resolve(process.env.HARNESS_DATA_DIR ?? ".harness");
  const store = openStore(join(data, "harness.db"));
  const abort = new AbortController();
  process.on("SIGINT", () => abort.abort());
  process.on("SIGTERM", () => abort.abort());
  let connected: AgentClient | undefined;

  const get = async (): Promise<AgentClient> => {
    if (connected) return connected;
    connected =
      process.env.HARNESS_TEST_MODE === "1"
        ? await import("../../tests/support/e2e-agent").then((message) =>
            message.createFixtureAgent(),
          )
        : await connectCodex();

    return connected!;
  };

  const client: AgentClient = {
    listModels: async () => (await get()).listModels(),
    runDelegatedStage: async (...args) =>
      (await get()).runDelegatedStage(...args),
    respondToApproval: async (...args) =>
      (await get()).respondToApproval(...args),
    interruptTurn: async (...args) => (await get()).interruptTurn(...args),
    runDirectTurn: async (...args) => (await get()).runDirectTurn(...args),
    close: async () => {
      await connected?.close();
    },
  };

  const testMode = process.env.HARNESS_TEST_MODE === "1";
  const claudeClient = testMode
    ? null
    : new ClaudeCliClient(process.env.CLAUDE_BIN ?? "claude");
  // Test mode resolves to codex_only, so a Claude turn must never be requested.
  const claude: Pick<AgentExecutionPort, "runDirectTurn"> = {
    runDirectTurn: async (...args) => {
      if (!claudeClient) throw new Error("Claude is unavailable in test mode");

      return claudeClient.runDirectTurn(...args);
    },
  };

  const providerResolution = new ProviderResolution(
    claudeClient
      ? new CliProviderAvailability(claudeClient, new CodexLogin())
      : new FixedProviderAvailability({
          [Provider.CLAUDE]: "not_installed",
          [Provider.CODEX]: "ready",
        }),
  );

  try {
    await runWorker(
      store,
      (currentStore) => createHandlers(currentStore, client, data, claude),
      abort.signal,
      providerResolution,
    );
  } finally {
    await client.close();
    store.close();
  }
}
