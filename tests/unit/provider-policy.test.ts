import { test, expect } from "vitest";
import {
  resolveProviders,
  providerForStage,
} from "../../src/domain/provider-policy";

test("both ready splits roles", () => {
  const assignment = resolveProviders({ claude: "ready", codex: "ready" })!;

  expect(assignment).toEqual({ mode: "split", selfReview: false });
  for (const stage of [
    "discover",
    "analyze",
    "plan",
    "implement",
    "repair",
  ] as const)
    expect(providerForStage(stage, assignment)).toBe("claude");
  for (const stage of ["review", "verify", "prepare"] as const)
    expect(providerForStage(stage, assignment)).toBe("codex");
});

test("single provider runs everything and marks self review", () => {
  const claudeOnly = resolveProviders({
    claude: "ready",
    codex: "unauthenticated",
  })!;
  const codexOnly = resolveProviders({
    claude: "not_installed",
    codex: "ready",
  })!;

  expect(claudeOnly).toEqual({ mode: "claude_only", selfReview: true });
  expect(providerForStage("review", claudeOnly)).toBe("claude");
  expect(codexOnly).toEqual({ mode: "codex_only", selfReview: true });
  expect(providerForStage("plan", codexOnly)).toBe("codex");
});

test("no provider ready returns null", () => {
  expect(
    resolveProviders({ claude: "unavailable", codex: "unauthenticated" }),
  ).toBeNull();
});
