import { describe, expect, it } from "vitest";

import {
  applyNoticeOps,
  coalesceRealtimeEvents,
  REALTIME_BATCH_MAX,
  REALTIME_BATCH_MS,
  runRealtimeEvents,
  shouldFlushRealtimeEvent,
  type NoticeOp,
  type RealtimeEvent,
} from "./realtime-batch";

const messageNew = (id: string): RealtimeEvent => ({
  type: "message.new",
  data: { message: { id } },
});

describe("realtime event coalescing", () => {
  it("keeps repeated message.updated for one message only at its latest position", () => {
    const events: RealtimeEvent[] = [
      { type: "message.updated", data: { message: { id: "m1", text: "a" } } },
      messageNew("m2"),
      { type: "message.updated", data: { message: { id: "m1", text: "b" } } },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual([
      messageNew("m2"),
      { type: "message.updated", data: { message: { id: "m1", text: "b" } } },
    ]);
  });

  it("keeps one chat.updated per chat id, latest wins, different chats stay", () => {
    const events: RealtimeEvent[] = [
      { type: "chat.updated", data: { chat: { id: "c1", title: "old" } } },
      { type: "chat.updated", data: { chat: { id: "c2", title: "two" } } },
      { type: "chat.updated", data: { chat: { id: "c1", title: "new" } } },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual([
      { type: "chat.updated", data: { chat: { id: "c2", title: "two" } } },
      { type: "chat.updated", data: { chat: { id: "c1", title: "new" } } },
    ]);
  });

  it("preserves ordering and multiplicity of message.new and message.deleted", () => {
    const events: RealtimeEvent[] = [
      messageNew("m1"),
      {
        type: "message.deleted",
        data: { message_id: "m0", chat_id: "c1" },
      },
      messageNew("m2"),
      messageNew("m1"),
      { type: "receipt", data: { chat_id: "c1", message_ids: ["m1"] } },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual(events);
  });

  it("keeps unkeyed updates rather than dropping them", () => {
    const events: RealtimeEvent[] = [
      { type: "message.updated", data: {} },
      { type: "chat.updated", data: {} },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual(events);
  });

  it("handles an empty batch", () => {
    expect(coalesceRealtimeEvents([])).toEqual([]);
  });

  it("flushes immediately for ready/lock and when the batch cap is reached", () => {
    expect(shouldFlushRealtimeEvent("ready", 1)).toBe(true);
    expect(shouldFlushRealtimeEvent("vault.locked", 1)).toBe(true);
    expect(shouldFlushRealtimeEvent("message.new", 1)).toBe(false);
    expect(shouldFlushRealtimeEvent("message.new", REALTIME_BATCH_MAX)).toBe(true);
    expect(REALTIME_BATCH_MS).toBeGreaterThan(0);
    expect(REALTIME_BATCH_MS).toBeLessThanOrEqual(150);
  });
});

describe("realtime event isolation", () => {
  it("keeps running the batch when one handler throws", () => {
    const seen: string[] = [];
    const errors: string[] = [];
    runRealtimeEvents(
      [
        { type: "message.new", data: { id: "m1" } },
        { type: "message.updated", data: { id: "bad" } },
        { type: "chat.updated", data: { id: "c1" } },
      ],
      (event) => {
        if (event.type === "message.updated") throw new Error("bad payload");
        seen.push(event.type);
      },
      (_error, event) => errors.push(event.type),
    );
    expect(seen).toEqual(["message.new", "chat.updated"]);
    expect(errors).toEqual(["message.updated"]);
  });
});

describe("batch notice ops", () => {
  const notice = (chatId: string, body: string) => ({
    chatId,
    title: "t",
    body,
    at: 1,
  });
  const set = (chatId: string, body: string): NoticeOp<ReturnType<typeof notice>> => ({
    kind: "set",
    notice: notice(chatId, body),
  });

  it("keeps only the latest notice in a burst", () => {
    const result = applyNoticeOps(null, [
      set("c1", "one"),
      set("c2", "two"),
      set("c3", "three"),
    ]);
    expect(result).toEqual(notice("c3", "three"));
  });

  it("clears a matching chat's notice but leaves another chat's", () => {
    expect(
      applyNoticeOps(notice("c1", "one"), [
        set("c1", "one"),
        { kind: "clear", chatId: "c1" },
      ]),
    ).toBeNull();
    expect(
      applyNoticeOps(notice("c2", "other"), [
        set("c1", "one"),
        { kind: "clear", chatId: "c2" },
      ]),
    ).toEqual(notice("c1", "one"));
  });

  it("leaves the notice untouched when the batch has no notice ops", () => {
    const current = notice("c1", "one");
    expect(applyNoticeOps(current, [])).toBe(current);
  });
});
