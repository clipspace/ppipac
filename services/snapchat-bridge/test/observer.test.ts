import { describe, expect, it } from "vitest";

import type { SnapSnapshot } from "../src/mapper.js";
import { SnapchatObserver } from "../src/snapchat/observer.js";
import { defaultSnapshot, testLogger } from "./helpers.js";

function snapshotWith(
  messages: Array<Record<string, unknown>>,
  overrides: Record<string, unknown> = {},
): SnapSnapshot {
  return defaultSnapshot({
    conversations: [
      {
        id: "conv-1",
        title: "Alice",
        kind: "direct",
        participants: [
          { id: "11111111-1111-4111-8111-111111111111", name: "Me", username: "me" },
          { id: "friend-1", name: "Alice", username: "alice" },
        ],
        messages: messages.map((message) => ({
          id: "m1",
          senderId: "friend-1",
          senderName: "Alice",
          createdAt: 1_700_000_000_000,
          contentType: 2,
          text: "hi",
          hasMedia: false,
          remoteMediaCount: 0,
          quotedId: "",
          quotedSenderId: "",
          ...message,
        })),
        lastAt: 1,
      },
    ],
    ...overrides,
  }) as unknown as SnapSnapshot;
}

describe("SnapchatObserver", () => {
  it("uses the first snapshot as a baseline and emits only new messages in order", async () => {
    const emitted: Array<{ id: string; conversationId: string }> = [];
    let snapshot = snapshotWith([{ id: "m1" }, { id: "m2", createdAt: 1_700_000_001_000 }]);
    const observer = new SnapchatObserver({
      poll: async () => snapshot,
      onMessage: (context) => {
        emitted.push({
          id: context.message.id,
          conversationId: context.conversation.id,
        });
      },
      pollIntervalMs: 100,
      logger: testLogger(),
    });
    await observer.start();
    expect(emitted).toEqual([]);
    expect(observer.seenCount).toBe(2);

    snapshot = snapshotWith([
      { id: "m1" },
      { id: "m2", createdAt: 1_700_000_001_000 },
      { id: "m3", createdAt: 1_700_000_003_000, text: "newest" },
      { id: "m4", createdAt: 1_700_000_002_000, text: "middle" },
    ]);
    await observer.processSnapshot(snapshot);
    expect(emitted).toEqual([
      { id: "m4", conversationId: "conv-1" },
      { id: "m3", conversationId: "conv-1" },
    ]);

    // Second pass over the same snapshot must deduplicate.
    await observer.processSnapshot(snapshot);
    expect(emitted).toHaveLength(2);
    observer.stop();
  });

  it("does not emit messages already marked as sent locally", async () => {
    const emitted: string[] = [];
    const observer = new SnapchatObserver({
      poll: async () => snapshotWith([{ id: "m1" }]),
      onMessage: (context) => {
        emitted.push(context.message.id);
      },
      pollIntervalMs: 100,
      logger: testLogger(),
    });
    await observer.start();
    observer.markSent("conv-1", "m2");
    await observer.processSnapshot(snapshotWith([{ id: "m1" }, { id: "m2" }]));
    expect(emitted).toEqual([]);
  });

  it("suppresses self-authored echoes during a local send window", async () => {
    let clock = 10_000;
    const emitted: string[] = [];
    const selfId = "11111111-1111-4111-8111-111111111111";
    const observer = new SnapchatObserver({
      poll: async () =>
        snapshotWith([{ id: "m1" }], { userId: selfId }),
      onMessage: (context) => {
        emitted.push(context.message.id);
      },
      pollIntervalMs: 100,
      logger: testLogger(),
      now: () => clock,
    });
    await observer.start();
    observer.suppressLocalSends("conv-1", 5_000);
    await observer.processSnapshot(
      snapshotWith(
        [{ id: "m1" }, { id: "self-echo", senderId: selfId }],
        { userId: selfId },
      ),
    );
    expect(emitted).toEqual([]);
    // After the window expires a new message from another device is emitted.
    clock = 20_000;
    await observer.processSnapshot(
      snapshotWith(
        [
          { id: "m1" },
          { id: "self-echo", senderId: selfId },
          { id: "self-other-device", senderId: selfId },
        ],
        { userId: selfId },
      ),
    );
    expect(emitted).toEqual(["self-other-device"]);
  });

  it("reports poll errors and keeps polling through the scheduler", async () => {
    const errors: unknown[] = [];
    let calls = 0;
    let scheduled: (() => void) | null = null;
    const observer = new SnapchatObserver({
      poll: async () => {
        calls += 1;
        throw new Error("snapshot boom");
      },
      onMessage: () => {},
      onPollError: (error) => errors.push(error),
      pollIntervalMs: 100,
      logger: testLogger(),
      schedule: (fn) => {
        scheduled = fn;
        return {} as ReturnType<typeof setTimeout>;
      },
      cancel: () => {},
    });
    await expect(observer.start()).rejects.toThrow("snapshot boom");

    // Start fails before baseline; a fresh observer with baseline then timer.
    calls = 0;
    const observer2 = new SnapchatObserver({
      poll: async () => {
        calls += 1;
        if (calls === 1) return snapshotWith([]);
        throw new Error("poll boom");
      },
      onMessage: () => {},
      onPollError: (error) => errors.push(error),
      pollIntervalMs: 100,
      logger: testLogger(),
      schedule: (fn) => {
        scheduled = fn;
        return {} as ReturnType<typeof setTimeout>;
      },
      cancel: () => {},
    });
    await observer2.start();
    expect(scheduled).toBeTypeOf("function");
    scheduled?.();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(errors).toHaveLength(1);
    observer.stop();
    observer2.stop();
  });

  it("does not process an in-flight poll result after stop()", async () => {
    const emitted: string[] = [];
    let releasePoll!: () => void;
    const gate = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    let pollCalls = 0;
    const observer = new SnapchatObserver({
      poll: async () => {
        pollCalls += 1;
        if (pollCalls === 1) return snapshotWith([]);
        await gate;
        return snapshotWith([{ id: "late" }]);
      },
      onMessage: (context) => {
        emitted.push(context.message.id);
      },
      pollIntervalMs: 100,
      logger: testLogger(),
      schedule: () => ({}) as ReturnType<typeof setTimeout>,
      cancel: () => {},
    });
    await observer.start();
    const polling = observer.pollOnce();
    observer.stop();
    releasePoll();
    await polling;
    expect(emitted).toEqual([]);
    expect(observer.seenCount).toBe(0);
  });

  it("stops emitting remaining messages when stop() lands mid-batch", async () => {
    const emitted: string[] = [];
    let observerRef: SnapchatObserver | null = null;
    const observer = new SnapchatObserver({
      poll: async () => snapshotWith([]),
      onMessage: (context) => {
        emitted.push(context.message.id);
        observerRef?.stop();
      },
      pollIntervalMs: 100,
      logger: testLogger(),
    });
    observerRef = observer;
    await observer.start();
    await observer.processSnapshot(snapshotWith([{ id: "first" }, { id: "second" }]));
    expect(emitted).toEqual(["first"]);
  });

  it("retries failed handlers on later snapshots, then drops after three attempts", async () => {
    const emitted: string[] = [];
    let badAttempts = 0;
    const observer = new SnapchatObserver({
      poll: async () => snapshotWith([]),
      onMessage: (context) => {
        if (context.message.id === "bad") {
          badAttempts += 1;
          throw new Error("bad");
        }
        emitted.push(context.message.id);
      },
      pollIntervalMs: 100,
      logger: testLogger(),
    });
    await observer.start();
    const snapshot = snapshotWith([{ id: "bad" }, { id: "good" }]);
    expect(await observer.processSnapshot(snapshot)).toBe(1);
    expect(emitted).toEqual(["good"]);
    expect(await observer.processSnapshot(snapshot)).toBe(0);
    expect(badAttempts).toBe(2);
    expect(await observer.processSnapshot(snapshot)).toBe(0);
    expect(badAttempts).toBe(3);
    // Dropped after the third failure; no more attempts or duplicates.
    expect(await observer.processSnapshot(snapshot)).toBe(0);
    expect(badAttempts).toBe(3);
    expect(emitted).toEqual(["good"]);
  });
});
