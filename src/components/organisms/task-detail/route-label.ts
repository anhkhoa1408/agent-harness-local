import type { Task } from "@/presentation/dto";

const separator = " · ";
const providerNames: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
};

type RouteParts = { provider?: string; model?: string; effort?: string };

export type AgentStartedRoute = {
  label: string;
  reason: string | null;
  provider: string | null;
};

function text(value: unknown) {
  return typeof value === "string" && value ? value : undefined;
}

// "Claude · opus · high"; missing parts are skipped, nothing known gives null.
export function formatRouteLabel({ provider, model, effort }: RouteParts) {
  const parts = [
    provider ? providerNames[provider] : undefined,
    model,
    effort,
  ].filter((part): part is string => !!part);

  return parts.length ? parts.join(separator) : null;
}

// Reads the display fields of an agent.started event; legacy events lack some.
export function agentStartedRoute(data: unknown): AgentStartedRoute | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  const model =
    typeof record.model === "object" && record.model !== null
      ? (record.model as Record<string, unknown>)
      : {};
  const provider = text(record.provider);
  const label = formatRouteLabel({
    provider,
    model: text(model.model),
    effort: text(model.effort),
  });

  if (!label) return null;

  return {
    label,
    reason: text(record.routeReason) ?? null,
    provider: provider && providerNames[provider] ? provider : null,
  };
}

export function selfReviewLabel() {
  return "Review cùng provider với người viết code";
}

// Manual mode runs Claude with a fixed permission set and auto-declines the rest.
export function claudeManualNote(
  provider: string | null,
  executionMode: Task["executionMode"],
) {
  if (provider !== "claude" || (executionMode ?? "manual") !== "manual")
    return null;

  return "Claude chạy với quyền cố định; yêu cầu quyền khác bị từ chối";
}

const modeSummaries = {
  split: "Claude viết plan và code, Codex review",
  claude_only: "Chỉ Claude khả dụng: Claude chạy mọi stage",
  codex_only: "Chỉ Codex khả dụng: Codex chạy mọi stage",
};

export function providerModeSummary(providers: Task["providers"]) {
  return providers ? (modeSummaries[providers.mode] ?? null) : null;
}
