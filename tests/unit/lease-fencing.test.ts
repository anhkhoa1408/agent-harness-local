import { test, expect } from "vitest";
import { openStore } from "../../src/infrastructure/persistence/store";
import {
  claimLease,
  fencedStore,
  fencedStoreMethods,
} from "../../src/infrastructure/persistence/lease";

// Methods that only read or manage the connection. A new Store method must be
// added here or to fencedStoreMethods, so no write can bypass the lease.
const unfencedStoreMethods = [
  "close",
  "db",
  "events",
  "getRecord",
  "getTask",
  "listRecords",
  "listTasks",
  "runningCommands",
];

test("every store method is either lease-fenced or explicitly read-only", () => {
  const store = openStore(":memory:");

  try {
    const classified = [...fencedStoreMethods, ...unfencedStoreMethods].sort();

    expect(classified).toEqual(Object.keys(store).sort());
  } finally {
    store.close();
  }
});

test("each fenced method refuses to run after the lease expires", () => {
  const store = openStore(":memory:");

  try {
    const lease = claimLease(store.db, "owner", 100, 100)!;
    const guarded = fencedStore(store, lease, () => 201);

    for (const method of fencedStoreMethods) {
      const call = guarded[method] as (...args: unknown[]) => unknown;

      expect(() => call(), method).toThrow("lease_lost");
    }
  } finally {
    store.close();
  }
});
