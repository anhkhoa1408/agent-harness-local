import { test, expect } from "vitest";
import {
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
