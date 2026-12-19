import { test, expect } from "vitest";
import { routeModel, type RouteInput } from "../../src/domain/model-router";

const base: RouteInput = {
  stage: "plan",
  runtimeStage: "plan",
  provider: "claude",
  areaCount: 2,
  criterionCount: 3,
  hasNewDependency: false,
  hasMigration: false,
  securitySensitive: false,
  diffLineCount: 0,
  repairRound: 0,
  isReplan: false,
};

test("plan uses strong tier and high effort by default", () => {
  expect(routeModel(base)).toMatchObject({
    model: "opus",
    tier: "strong",
    effort: "high",
  });
});

test("small plan uses medium effort but keeps strong tier", () => {
  expect(routeModel({ ...base, areaCount: 1 })).toMatchObject({
    tier: "strong",
    effort: "medium",
  });
});

test("implement is standard medium unless the plan is wide or migrates", () => {
  const implement = {
    ...base,
    stage: "implement",
    runtimeStage: "implement",
  } as const;

  expect(routeModel({ ...implement, areaCount: 1 })).toMatchObject({
    model: "sonnet",
    effort: "medium",
  });
  expect(routeModel({ ...implement, areaCount: 3 })).toMatchObject({
    model: "opus",
    effort: "high",
  });
  expect(
    routeModel({ ...implement, areaCount: 1, hasMigration: true }),
  ).toMatchObject({
    effort: "high",
  });
});

test("repair escalates from round 3", () => {
  const repair = { ...base, stage: "repair", runtimeStage: "repair" } as const;

  expect(routeModel({ ...repair, repairRound: 2 })).toMatchObject({
    tier: "standard",
    effort: "medium",
  });
  expect(routeModel({ ...repair, repairRound: 3 })).toMatchObject({
    tier: "strong",
    effort: "high",
  });
});

test("review on codex escalates for large or sensitive diffs", () => {
  const review = {
    ...base,
    stage: "review",
    runtimeStage: "review",
    provider: "codex",
  } as const;

  expect(routeModel({ ...review, diffLineCount: 100 })).toMatchObject({
    model: "gpt-6-luna",
    effort: "medium",
  });
  expect(routeModel({ ...review, diffLineCount: 800 })).toMatchObject({
    model: "gpt-6-astra",
    effort: "high",
  });
  expect(routeModel({ ...review, securitySensitive: true })).toMatchObject({
    effort: "high",
  });
});

test("discover and analyze are standard medium", () => {
  for (const stage of ["discover", "analyze"] as const)
    expect(routeModel({ ...base, stage, runtimeStage: stage })).toMatchObject({
      tier: "standard",
      effort: "medium",
    });
});

test("reason explains the chosen rule", () => {
  expect(
    routeModel({
      ...base,
      stage: "repair",
      runtimeStage: "repair",
      repairRound: 4,
    }).reason,
  ).toContain("repair round 4");
});
