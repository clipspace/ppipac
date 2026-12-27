import { describe, expect, it } from "vitest";

import { RetryLatch, retryLatchKey, runLatchedRetry } from "./retry-latch";

describe("retry latch", () => {
  it("keys by the idempotency key when present and row id otherwise", () => {
    expect(retryLatchKey({ id: "server-1", client_id: " cid-1 " })).toBe(
      "cid-1",
    );
    expect(retryLatchKey({ id: "local:1:2", client_id: null })).toBe(
      "local:1:2",
    );
    expect(retryLatchKey({ id: "server-2", client_id: "  " })).toBe(
      "server-2",
    );
  });

  it("runs only one request on a rapid double-tap and releases after settle", async () => {
    const latch = new RetryLatch();
    let calls = 0;
    let duplicates = 0;
    let resolveFirst!: () => void;
    let started!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const first = runLatchedRetry(
      latch,
      "cid-1",
      async () => {
        calls += 1;
        started();
        await new Promise<void>((resolve) => {
          resolveFirst = resolve;
        });
        return "sent";
      },
      () => {
        duplicates += 1;
      },
    );
    await firstStarted;
    expect(latch.has("cid-1")).toBe(true);
    const second = await runLatchedRetry(
      latch,
      "cid-1",
      async () => {
        calls += 1;
        return "duplicate";
      },
      () => {
        duplicates += 1;
      },
    );
    expect(second).toBeUndefined();
    expect(calls).toBe(1);
    expect(duplicates).toBe(1);
    resolveFirst();
    await expect(first).resolves.toBe("sent");
    expect(latch.size).toBe(0);

    const third = await runLatchedRetry(latch, "cid-1", async () => {
      calls += 1;
      return "retry-again";
    });
    expect(third).toBe("retry-again");
    expect(calls).toBe(2);
  });

  it("releases the key when the task rejects", async () => {
    const latch = new RetryLatch();
    await expect(
      runLatchedRetry(latch, "cid-fail", async () => {
        throw new Error("network down");
      }),
    ).rejects.toThrow("network down");
    expect(latch.has("cid-fail")).toBe(false);
    expect(latch.begin("cid-fail")).toBe(true);
    latch.end("cid-fail");
    expect(latch.has("cid-fail")).toBe(false);
  });
});
