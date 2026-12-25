import { describe, expect, it } from "vitest";

import { SendIdempotency } from "../src/send-idempotency.js";
import type { SendResult } from "../src/types.js";

function result(id: string): SendResult {
  return { remote_message_id: id, timestamp: "2026-01-01T00:00:00.000Z" };
}

describe("SendIdempotency", () => {
  it("returns the cached result for retries with the same client_id", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    const op = async (): Promise<SendResult> => {
      calls += 1;
      return result(`r-${calls}`);
    };
    const first = await idempotency.run("chat-1", "client-1", op);
    const second = await idempotency.run("chat-1", "  client-1 ", op);
    expect(first).toEqual(result("r-1"));
    expect(second).toEqual(result("r-1"));
    expect(calls).toBe(1);
    const otherChat = await idempotency.run("chat-2", "client-1", op);
    expect(otherChat.remote_message_id).toBe("r-2");
    const otherClient = await idempotency.run("chat-1", "client-2", op);
    expect(otherClient.remote_message_id).toBe("r-3");
    expect(calls).toBe(3);
  });

  it("coalesces concurrent in-flight sends with the same client_id", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const op = async (): Promise<SendResult> => {
      calls += 1;
      await gate;
      return result("inflight");
    };
    const first = idempotency.run("chat-1", "same", op);
    const second = idempotency.run("chat-1", "same", op);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([
      result("inflight"),
      result("inflight"),
    ]);
    expect(calls).toBe(1);
    expect(idempotency.size).toBe(1);
  });

  it("does not cache rejected sends and ignores empty client ids", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    await expect(
      idempotency.run("chat-1", "retry-me", async () => {
        calls += 1;
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const retried = await idempotency.run("chat-1", "retry-me", async () => {
      calls += 1;
      return result("ok");
    });
    expect(retried.remote_message_id).toBe("ok");
    expect(calls).toBe(2);

    await idempotency.run("chat-1", "", async () => result("a"));
    await idempotency.run("chat-1", "", async () => result("b"));
    expect(idempotency.size).toBe(1);
  });

  it("expires entries by TTL and evicts past maxEntries", async () => {
    let clock = 1_000;
    const idempotency = new SendIdempotency({
      ttlMs: 100,
      maxEntries: 2,
      now: () => clock,
    });
    let calls = 0;
    const op = async (): Promise<SendResult> => {
      calls += 1;
      return result(`r-${calls}`);
    };
    await idempotency.run("chat-1", "c1", op);
    expect((await idempotency.run("chat-1", "c1", op)).remote_message_id).toBe("r-1");
    clock += 101;
    expect((await idempotency.run("chat-1", "c1", op)).remote_message_id).toBe("r-2");

    await idempotency.run("chat-1", "c2", op);
    await idempotency.run("chat-1", "c3", op);
    expect(idempotency.size).toBe(2);
    expect((await idempotency.run("chat-1", "c1", op)).remote_message_id).toBe("r-5");
  });
});
