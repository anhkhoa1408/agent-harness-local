import { test, expect } from "vitest";
import { TaskService } from "../../src/application/tasks";
import { defaultModels } from "../../src/domain/model-policy";
import type { ApplicationStore } from "../../src/application/ports";
import type { ValidationPort } from "../../src/application/validation";
import type { Repository, NewTask } from "../../src/domain/contracts";
import { taskFixture } from "../support/task-fixture";

function fixture(validateBranch: () => Promise<void> = async () => {}) {
  const repo = {
    id: "repo",
    root: "/repo",
    baseBranch: "main",
    remote: null,
    head: "a".repeat(40),
    dirty: false,
  } satisfies Repository;
  let present = true;
  let created: NewTask | undefined;
  const data: Pick<ApplicationStore, "atomic" | "repositories" | "tasks"> = {
    atomic: (work) => work(),
    repositories: {
      get: () => (present ? repo : null),
      list: () => [repo],
      put() {},
      delete() {},
    },
    tasks: {
      create: (value) => {
        created = structuredClone(value);

        return taskFixture(value);
      },
      get: () => taskFixture(),
      list: () => [],
      update: () => taskFixture(),
    },
  };
  // Fake validation passes prevalidated inputs; schema tests independently cover adapter shape errors.
  const validation = {
    repository: (value: unknown) => value as Repository,
    newTask: (value: unknown) => value,
  } as ValidationPort;
  const service = new TaskService(
    data,
    {
      resolveCommit: async () => repo.head,
      validateBranch,
    },
    validation,
  );

  const hideRepository = () => {
    present = false;
  };

  return { service, created: () => created, hideRepository };
}

const request = {
  repositoryId: "repo",
  title: "feature",
  requirement: "approved",
  deliveryMode: "local",
};

test("create-task defaults to manual execution mode and accepts auto", async () => {
  const manual = fixture();
  await manual.service.createTask(request);
  expect(manual.created()?.executionMode).toBe("manual");

  const auto = fixture();
  await auto.service.createTask({ ...request, executionMode: "auto" });
  expect(auto.created()?.executionMode).toBe("auto");
});

test("create-task stores code default models and ignores models in the body", async () => {
  const setup = fixture();
  await setup.service.createTask({
    ...request,
    models: { plan: { model: "custom", effort: "low" } },
  });
  expect(setup.created()?.models).toEqual(defaultModels());
});

test("create-task checks repository again after branch validation I/O", async () => {
  let hide = () => {};

  const setup = fixture(async () => hide());
  hide = setup.hideRepository;
  await expect(
    setup.service.createTask({ repositoryId: "repo" }),
  ).rejects.toThrow("repository_not_found");
});
