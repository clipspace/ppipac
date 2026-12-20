import { describe, expect, it } from "vitest";

import {
  MAX_PHOTO_ATTACHMENTS,
  planPhotoBatch,
  photoBatchRoom,
  SerialTaskQueue,
} from "./upload-batch";

describe("photo batch cap", () => {
  it("keeps the ten-photo ceiling across pasted and picked assets", () => {
    expect(MAX_PHOTO_ATTACHMENTS).toBe(10);
    expect(photoBatchRoom(0)).toBe(10);
    expect(photoBatchRoom(9)).toBe(1);
    expect(photoBatchRoom(10)).toBe(0);
    expect(photoBatchRoom(12)).toBe(0);
    expect(planPhotoBatch(["a", "b", "c"], 8)).toEqual(["a", "b"]);
    expect(planPhotoBatch(["a", "b", "c"], 10)).toEqual([]);
  });

  it("treats malformed counts as a full or empty batch safely", () => {
    expect(photoBatchRoom(-3)).toBe(10);
    expect(photoBatchRoom(Number.NaN)).toBe(0);
    expect(photoBatchRoom(0, -1)).toBe(0);
  });
});

describe("serial upload queue", () => {
  it("runs batches in order and never drops one that is queued mid-upload", async () => {
    const queue = new SerialTaskQueue();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = queue.enqueue(async () => {
      events.push("first-start");
      await gate;
      events.push("first-end");
      return "one";
    });
    const second = queue.enqueue(async () => {
      events.push("second-start");
      events.push("second-end");
      return "two";
    });
    await Promise.resolve();
    expect(events).toEqual(["first-start"]);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual(["one", "two"]);
    expect(events).toEqual([
      "first-start",
      "first-end",
      "second-start",
      "second-end",
    ]);
  });

  it("continues after a failed task", async () => {
    const queue = new SerialTaskQueue();
    const failed = queue.enqueue(async () => {
      throw new Error("boom");
    });
    const next = queue.enqueue(async () => "ok");
    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ok");
  });
});
