import { test, expect } from "vitest";
import { DashboardService } from "../../src/application/dashboard";
import { WorkerLease } from "../../src/domain/constants/worker-lease";
import type { ApplicationStore } from "../../src/application/ports";
import type { RuntimePort } from "../../src/application/runtime";
import type { ValidationPort } from "../../src/application/validation";
import type { StoryService } from "../../src/application/stories";
import type { PlanService } from "../../src/application/planning";
import type { ControlCommand } from "../../src/domain/contracts";
import { taskFixture } from "../support/task-fixture";

function dashboard(heartbeatAge: number) {
  const now = 1_000_000;
  const enqueued: ControlCommand[] = [];
  // Only the slices used by acceptCommand() and health() are needed.
  const store = {
    tasks: { get: () => taskFixture() },
    health: { get: () => ({ at: now - heartbeatAge }) },
    commands: {
      enqueue: (command: ControlCommand) => enqueued.push(command) > 0,
    },
  } as unknown as ApplicationStore;
  const validation = {
    command: (value: unknown) => value as ControlCommand,
  } as ValidationPort;
  const service = new DashboardService(
    store,
    {} as StoryService,
    {} as PlanService,
    { now: () => now } as RuntimePort,
    validation,
    { diff: async () => "" },
  );

  return { service, enqueued };
}

const command = { id: "c1", type: "pause", expectedRevision: 0 };

test("worker heartbeat younger than the lease TTL is online and accepts commands", () => {
  const { service, enqueued } = dashboard(WorkerLease.WORKER_LEASE_TTL_MS - 1);
  expect(service.health().worker).toBe("online");
  expect(service.acceptCommand("task", command)).toEqual({ accepted: true });
  expect(enqueued).toHaveLength(1);
});

test("worker heartbeat exactly at the lease TTL is offline and rejects commands", () => {
  const { service, enqueued } = dashboard(WorkerLease.WORKER_LEASE_TTL_MS);
  expect(service.health().worker).toBe("offline");
  expect(service.acceptCommand("task", command)).toEqual({
    error: "worker_unavailable",
  });
  expect(enqueued).toHaveLength(0);
});
