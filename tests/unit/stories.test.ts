import { test, expect } from "vitest";
import {
  PlanSchema,
  StorySchema,
  StorySelectionSchema,
  TaskSchema,
} from "../../src/infrastructure/validation/contracts";
import {
  validateStories,
  selectedStories,
  projectStoryPlan,
  projectSelectedPlan,
} from "../../src/domain/stories";
import { planFixture, taskFixture } from "../support/task-fixture";
import { storiesPlan } from "../support/story-fixture";
const select = (storyIds = ["A", "B"]) =>
  StorySelectionSchema.parse({ planVersion: 1, storyIds, mode: "shared_pr" });
test("legacy contracts parse, points are bounded and selection defaults to pause", () => {
  expect(TaskSchema.parse(taskFixture()).splitIntoStories).toBeUndefined();
  expect(PlanSchema.parse(planFixture()).stories).toBeUndefined();
  expect(
    StorySchema.safeParse({ ...storiesPlan().stories[0], points: 4 }).success,
  ).toBe(false);
  expect(select().continueAutomatically).toBe(false);
});
test("valid stories cover plan and topological order ignores selection order", () => {
  expect(validateStories(storiesPlan())).toEqual([]);
  expect(
    selectedStories(storiesPlan(), select(["B", "A"])).map((story) => story.id),
  ).toEqual(["A", "B"]);
});
test.each([
  "duplicate",
  "unknown",
  "self",
  "cycle",
  "missing_mapping",
  "duplicate_mapping",
  "step_dependency",
])("reject %s", (kind) => {
  const plan = storiesPlan();
  if (kind === "duplicate") plan.stories[1].id = "A";
  if (kind === "unknown") plan.stories[1].dependsOn = ["unknown"];
  if (kind === "self") plan.stories[1].dependsOn = ["B"];
  if (kind === "cycle") plan.stories[0].dependsOn = ["B"];
  if (kind === "missing_mapping") plan.stories[1].criterionIds = ["missing"];
  if (kind === "duplicate_mapping") plan.stories[1].stepIds = ["one"];
  if (kind === "step_dependency") plan.stories[1].dependsOn = [];
  expect(validateStories(plan).length).toBeGreaterThan(0);
});
test("reject empty, duplicate, unknown, incomplete and stale selections", () => {
  for (const ids of [[], ["A", "A"], ["X"], ["B"]])
    expect(() => selectedStories(storiesPlan(), select(ids))).toThrow();
  expect(() =>
    selectedStories(storiesPlan(), { ...select(), planVersion: 2 }),
  ).toThrow("stale_plan");
});
test("projection uses baseline and maps only owned criteria/checks/steps", () => {
  const plan = projectStoryPlan(storiesPlan(), "B", "b".repeat(40));
  expect(plan.sourceCommit).toBe("b".repeat(40));
  expect(plan.stories).toBeUndefined();
  expect(plan.criteria.map((criterion) => criterion.id)).toEqual(["AC-2"]);
  expect(plan.checks.map((check) => check.id)).toEqual(["second"]);
  expect(plan.steps[0].dependsOn).toEqual([]);
  expect(
    projectSelectedPlan(storiesPlan(), select(["A"])).steps.map(
      (step) => step.id,
    ),
  ).toEqual(["one"]);
});
test("screenshots requiring multiple stories only appear in aggregate projection", () => {
  const currentPlan = storiesPlan();
  currentPlan.checks[0].kind = "e2e";
  const plan = {
    ...currentPlan,
    uiVerification: {
      screenshots: [
        {
          id: "combined",
          path: "screen.png",
          checkId: "feature-unit",
          criterionIds: ["AC-1", "AC-2"],
          viewport: { width: 800, height: 600 },
          referencePath: null,
        },
      ],
    },
  };
  expect(
    projectStoryPlan(plan, "A", currentPlan.sourceCommit).uiVerification,
  ).toBeNull();
  expect(
    projectSelectedPlan(plan, select()).uiVerification?.screenshots,
  ).toHaveLength(1);
});
test("unmapped required checks remain mandatory in every delivery projection", () => {
  const plan = storiesPlan();
  plan.checks.push({ ...plan.checks[0], id: "global-security" });
  expect(
    projectStoryPlan(plan, "A", plan.sourceCommit).checks.map(
      (check) => check.id,
    ),
  ).toContain("global-security");
  expect(
    projectSelectedPlan(plan, select()).checks.map((check) => check.id),
  ).toContain("global-security");
});
