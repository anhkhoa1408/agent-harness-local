import { planFixture } from "./task-fixture";

export function storiesPlan() {
  const fixture = planFixture();

  return {
    ...fixture,
    criteria: [
      ...fixture.criteria,
      { id: "AC-2", description: "Second", checkIds: ["second"] },
    ],
    steps: [
      ...fixture.steps,
      {
        ...fixture.steps[0],
        id: "two",
        dependsOn: ["one"],
        files: ["second.js"],
      },
    ],
    checks: [...fixture.checks, { ...fixture.checks[0], id: "second" }],
    stories: [
      {
        id: "A",
        title: "First",
        outcome: "First works",
        points: 2 as const,
        dependsOn: [],
        criterionIds: ["AC-1"],
        stepIds: ["one"],
      },
      {
        id: "B",
        title: "Second",
        outcome: "Second works",
        points: 3 as const,
        dependsOn: ["A"],
        criterionIds: ["AC-2"],
        stepIds: ["two"],
      },
    ],
  };
}
