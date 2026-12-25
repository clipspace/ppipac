import { describe, expect, it } from "vitest";

import { RateLimitedError } from "../src/errors.js";
import { SendQueue } from "../src/snapchat/send-queue.js";

describe("SendQueue", () => {
  it("serializes sends and enforces the minimum interval between starts", async () => {
    let clock = 1_000;
    const sleeps: number[] = [];
    const order: string[] = [];
    const starts: number[] = [];
    const queue = new SendQueue({
      minIntervalMs: 1_000,
      maxQueue: 4,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    const first = queue.enqueue(async () => {
      order.push("first-start");
      starts.push(clock);
      clock += 50;
      order.push("first-end");
      return 1;
    });
    const second = queue.enqueue(async () => {
      order.push("second-start");
      starts.push(clock);
      return 2;
    });
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(order).toEqual([
      "first-start",
      "first-end",
      "second-start",
    ]);
    expect(starts[0]).toBe(1_000);
    expect(starts[1]).toBe(2_000);
    expect(sleeps).toEqual([950]);
    expect(queue.pending).toBe(0);
  });

  it("rejects when the bounded queue is full", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = new SendQueue({ minIntervalMs: 0, maxQueue: 1 });
    const running = queue.enqueue(async () => {
      await gate;
      return "ok";
    });
    await expect(queue.enqueue(async () => "second")).rejects.toBeInstanceOf(
      RateLimitedError,
    );
    expect(queue.pending).toBe(1);
    release();
    await expect(running).resolves.toBe("ok");
    await expect(queue.enqueue(async () => "third")).resolves.toBe("third");
  });

  it("keeps serving later sends after a failed task", async () => {
    const queue = new SendQueue({ minIntervalMs: 0, maxQueue: 2 });
    const failed = queue.enqueue(async () => {
      throw new Error("boom");
    });
    const next = queue.enqueue(async () => "next");
    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe("next");
  });
});
