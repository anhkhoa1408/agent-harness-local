import { test, expect } from "vitest";
import {
  NewTaskSchema,
  TaskSchema,
  ControlCommandSchema,
} from "../../src/infrastructure/validation/contracts";
import { taskFixture } from "../support/task-fixture";
test("old tasks remain manual; modes and feedback command kinds are validated", () => {
  expect(TaskSchema.parse(taskFixture()).executionMode ?? "manual").toBe(
    "manual",
  );
  expect(
    TaskSchema.parse(taskFixture({ executionMode: "auto" })).executionMode,
  ).toBe("auto");
  for (const kind of ["comment", "revise"])
    expect(
      ControlCommandSchema.parse({
        id: kind,
        taskId: "task",
        expectedRevision: 0,
        kind,
        payload: {},
      }).kind,
    ).toBe(kind);
});

test("new tasks accept manual and auto execution modes and reject full-access", () => {
  const {
    id,
    stage,
    status,
    reason,
    revision,
    planVersion,
    approvedPlanVersion,
    repairCount,
    worktree,
    branch,
    resumeStage,
    createdAt,
    updatedAt,
    ...newTask
  } = taskFixture();

  expect(
    NewTaskSchema.safeParse({ ...newTask, executionMode: "manual" }).success,
  ).toBe(true);
  expect(
    NewTaskSchema.safeParse({ ...newTask, executionMode: "auto" }).success,
  ).toBe(true);
  expect(
    NewTaskSchema.safeParse({ ...newTask, executionMode: "full-access" })
      .success,
  ).toBe(false);
});
