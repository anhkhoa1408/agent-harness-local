import { test, expect } from "vitest";
import {
  agentStartedRoute,
  claudeManualNote,
  formatRouteLabel,
  providerModeSummary,
  selfReviewLabel,
} from "../../src/components/organisms/task-detail/route-label";
import { taskReasonHelp } from "../../src/components/organisms/task-detail/reason-help";

test("formats provider, model and effort with capitalised provider", () => {
  expect(
    formatRouteLabel({ provider: "claude", model: "opus", effort: "high" }),
  ).toBe("Claude · opus · high");
  expect(
    formatRouteLabel({
      provider: "codex",
      model: "gpt-6-luna",
      effort: "medium",
    }),
  ).toBe("Codex · gpt-6-luna · medium");
});

test("legacy values never render undefined", () => {
  expect(formatRouteLabel({})).toBeNull();
  expect(formatRouteLabel({ model: "opus", effort: "high" })).toBe(
    "opus · high",
  );
  expect(formatRouteLabel({ provider: "claude" })).toBe("Claude");
  expect(formatRouteLabel({ provider: "gemini", model: "x" })).toBe("x");
});

test("reads route and reason from agent.started event data", () => {
  expect(
    agentStartedRoute({
      stage: "plan",
      provider: "claude",
      model: { model: "opus", effort: "high" },
      routeReason: "plan on strongest model",
    }),
  ).toEqual({
    label: "Claude · opus · high",
    reason: "plan on strongest model",
    provider: "claude",
  });
  expect(agentStartedRoute({ model: { model: "m", effort: "low" } })).toEqual({
    label: "m · low",
    reason: null,
    provider: null,
  });
  expect(agentStartedRoute(null)).toBeNull();
  expect(agentStartedRoute({ stage: "plan" })).toBeNull();
});

test("self review label and manual claude note", () => {
  expect(selfReviewLabel()).toBe("Review cùng provider với người viết code");
  expect(claudeManualNote("claude", "manual")).toBe(
    "Claude chạy với quyền cố định; yêu cầu quyền khác bị từ chối",
  );
  expect(claudeManualNote("claude", undefined)).toBe(
    "Claude chạy với quyền cố định; yêu cầu quyền khác bị từ chối",
  );
  expect(claudeManualNote("claude", "auto")).toBeNull();
  expect(claudeManualNote("codex", "manual")).toBeNull();
  expect(claudeManualNote(null, "manual")).toBeNull();
});

test("provider mode summary", () => {
  expect(providerModeSummary({ mode: "split", selfReview: false })).toBe(
    "Claude viết plan và code, Codex review",
  );
  expect(providerModeSummary({ mode: "claude_only", selfReview: true })).toBe(
    "Chỉ Claude khả dụng: Claude chạy mọi stage",
  );
  expect(providerModeSummary({ mode: "codex_only", selfReview: true })).toBe(
    "Chỉ Codex khả dụng: Codex chạy mọi stage",
  );
  expect(providerModeSummary(undefined)).toBeNull();
});

test("help text for provider and model unavailable reasons", () => {
  expect(taskReasonHelp("provider_unavailable")).toContain("login");
  expect(taskReasonHelp("provider_unavailable")).toContain("Tiếp tục");
  expect(taskReasonHelp("model_unavailable")).toContain("không khả dụng");
});
