import { describe, expect, it } from "vitest";

import { createExclusiveLock, createShareMutex } from "./export-guard";

describe("createExclusiveLock", () => {
  it("lets only one caller acquire until release", () => {
    const lock = createExclusiveLock();
    expect(lock.locked).toBe(false);
    expect(lock.tryAcquire()).toBe(true);
    expect(lock.locked).toBe(true);
    // A second tap in the same frame sees the synchronous lock, not stale state.
    expect(lock.tryAcquire()).toBe(false);
    lock.release();
    expect(lock.locked).toBe(false);
    expect(lock.tryAcquire()).toBe(true);
  });
});

describe("createShareMutex", () => {
  it("serializes share-sheet calls so a second never overlaps the first", async () => {
    const mutex = createShareMutex();
    const events: string[] = [];
    let finishFirst!: () => void;
    const first = mutex.run(async () => {
      events.push("first:start");
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      events.push("first:end");
      return 1;
    });
    const second = mutex.run(async () => {
      events.push("second:start");
      events.push("second:end");
      return 2;
    });
    await Promise.resolve();
    expect(events).toEqual(["first:start"]);
    expect(mutex.busy).toBe(true);
    finishFirst();
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(events).toEqual([
      "first:start",
      "first:end",
      "second:start",
      "second:end",
    ]);
    expect(mutex.busy).toBe(false);
  });

  it("keeps the queue moving after a rejected share", async () => {
    const mutex = createShareMutex();
    const first = mutex.run(async () => {
      throw new Error("sheet dismissed");
    });
    const second = mutex.run(async () => "ok");
    await expect(first).rejects.toThrow("sheet dismissed");
    await expect(second).resolves.toBe("ok");
    expect(mutex.busy).toBe(false);
  });
});
