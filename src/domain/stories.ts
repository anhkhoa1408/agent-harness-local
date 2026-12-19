import { DomainErrorCode } from "./constants/domain-error-code";
import { type Plan, type Story, type StorySelection } from "./contracts";

export function validateStories(plan: Plan): string[] {
  if (!plan.stories) return [];
  const stories = plan.stories;
  const errors: string[] = [];
  const ids = new Set(stories.map((story) => story.id));
  if (ids.size !== stories.length) errors.push("story_duplicate_id");

  for (const story of stories) {
    if (story.dependsOn.some((id) => !ids.has(id) || id === story.id))
      errors.push(`story_dependency:${story.id}`);
    if (new Set(story.dependsOn).size !== story.dependsOn.length)
      errors.push(`story_duplicate_dependency:${story.id}`);
    for (const [mapping, source] of [
      [story.criterionIds, plan.criteria],
      [story.stepIds, plan.steps],
    ] as const)
      if (
        !mapping.length ||
        new Set(mapping).size !== mapping.length ||
        mapping.some((id) => !source.some((x) => x.id === id))
      )
        errors.push(`story_mapping:${story.id}`);
  }

  for (const [key, source] of [
    ["criterionIds", plan.criteria],
    ["stepIds", plan.steps],
  ] as const)
    for (const item of source)
      if (stories.filter((story) => story[key].includes(item.id)).length !== 1)
        errors.push(`story_coverage:${item.id}`);
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function visit(id: string): void {
    if (visiting.has(id)) {
      errors.push(DomainErrorCode.STORY_CYCLE);

      return;
    }

    if (visited.has(id)) return;
    visiting.add(id);
    stories.find((story) => story.id === id)?.dependsOn.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }

  stories.forEach((story) => visit(story.id));

  for (const step of plan.steps) {
    const owner = stories.find((story) => story.stepIds.includes(step.id));

    for (const dependency of step.dependsOn) {
      const other = stories.find((story) => story.stepIds.includes(dependency));
      if (!other || (other !== owner && !owner?.dependsOn.includes(other.id)))
        errors.push(`story_step_dependency:${step.id}`);
    }
  }

  return [...new Set(errors)];
}

export function selectedStories(plan: Plan, raw: StorySelection): Story[] {
  const selection = raw;
  if (selection.planVersion !== plan.version)
    throw new Error(DomainErrorCode.STALE_PLAN);
  const errors = validateStories(plan);
  if (errors.length || !plan.stories)
    throw new Error(`invalid_stories:${errors.join(",")}`);
  const ids = new Set(selection.storyIds);
  if (
    ids.size !== selection.storyIds.length ||
    selection.storyIds.some(
      (id) => !plan.stories!.some((story) => story.id === id),
    )
  )
    throw new Error(DomainErrorCode.INVALID_STORY_SELECTION);
  const remaining = plan.stories.filter((story) => ids.has(story.id));
  const ordered: Story[] = [];
  if (remaining.some((story) => story.dependsOn.some((id) => !ids.has(id))))
    throw new Error(DomainErrorCode.STORY_DEPENDENCY_REQUIRED);

  while (remaining.length) {
    const index = remaining.findIndex((story) =>
      story.dependsOn.every((id) =>
        ordered.some((currentStory) => currentStory.id === id),
      ),
    );
    if (index < 0) throw new Error(DomainErrorCode.STORY_CYCLE);
    ordered.push(...remaining.splice(index, 1));
  }

  return ordered;
}

function project(plan: Plan, stories: Story[], baselineCommit: string): Plan {
  const criterionIds = new Set(stories.flatMap((story) => story.criterionIds));
  const stepIds = new Set(stories.flatMap((story) => story.stepIds));
  const criteria = plan.criteria.filter((criterion) =>
    criterionIds.has(criterion.id),
  );
  const checkIds = new Set(criteria.flatMap((criterion) => criterion.checkIds));
  const screenshots =
    plan.uiVerification?.screenshots.filter((screenshot) =>
      screenshot.criterionIds.every((id) => criterionIds.has(id)),
    ) ?? [];
  screenshots.forEach((screenshot) => checkIds.add(screenshot.checkId));
  // Unmapped required checks are global; selecting stories must not silently skip them.
  const mappedCheckIds = new Set(
    plan.criteria.flatMap((criterion) => criterion.checkIds),
  );
  plan.checks
    .filter(
      (check) =>
        check.required &&
        (!mappedCheckIds.has(check.id) ||
          ["build", "typecheck"].includes(check.kind)),
    )
    .forEach((check) => checkIds.add(check.id));

  return {
    ...plan,
    stories: undefined,
    sourceCommit: baselineCommit,
    scope: stories.length === 1 ? stories[0].outcome : plan.scope,
    criteria,
    steps: plan.steps
      .filter((step) => stepIds.has(step.id))
      .map((step) => ({
        ...step,
        dependsOn: step.dependsOn.filter((id) => stepIds.has(id)),
      })),
    checks: plan.checks.filter((check) => checkIds.has(check.id)),
    uiVerification: screenshots.length ? { screenshots } : null,
  };
}

export function projectStoryPlan(
  plan: Plan,
  storyId: string,
  baselineCommit: string,
): Plan {
  const story = plan.stories?.find(
    (currentStory) => currentStory.id === storyId,
  );
  if (!story) throw new Error(DomainErrorCode.STORY_NOT_FOUND);

  return project(plan, [story], baselineCommit);
}

export function projectSelectedPlan(
  plan: Plan,
  selection: StorySelection,
): Plan {
  return project(plan, selectedStories(plan, selection), plan.sourceCommit);
}
