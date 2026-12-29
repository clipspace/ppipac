import { describe, expect, it } from "vitest";

import {
  applyNoticeOps,
  coalesceRealtimeEvents,
  deltaOnReady,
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

describe("delta after a socket connects", () => {
  it("never skips the gap between the bootstrap and the first socket", () => {
    expect(deltaOnReady(1, true)).toBe("now");
    expect(deltaOnReady(1, false)).toBe("after-bootstrap");
    expect(deltaOnReady(2, false)).toBe("now");
  });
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

  it("coalesces repeated receipts for one message to the latest receipt", () => {
    const events: RealtimeEvent[] = [
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m1"],
          status: "pending",
          timestamp: "2026-12-09T10:00:00.000Z",
        },
      },
      messageNew("m2"),
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m1"],
          status: "delivered",
          timestamp: "2026-12-09T10:00:00.050Z",
        },
      },
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m1"],
          status: "read",
          timestamp: "2026-12-09T10:00:00.080Z",
        },
      },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual([
      messageNew("m2"),
      events[3],
    ]);
  });

  it("keeps receipts for different chats and messages", () => {
    const events: RealtimeEvent[] = [
      {
        type: "receipt",
        data: { chat_id: "c1", message_ids: ["m1"], status: "sent" },
      },
      {
        type: "receipt",
        data: { chat_id: "c1", message_ids: ["m2"], status: "sent" },
      },
      {
        type: "receipt",
        data: { chat_id: "c2", message_ids: ["m1"], status: "sent" },
      },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual(events);
  });

  it("folds statuses with the same forward-only and failed rules as receipts", () => {
    const receipt = (status: string): RealtimeEvent => ({
      type: "receipt",
      data: { chat_id: "c1", message_ids: ["m1"], status },
    });
    const only = (events: RealtimeEvent[]) => {
      const out = coalesceRealtimeEvents(events);
      expect(out).toHaveLength(1);
      return (out[0]!.data as { status: string }).status;
    };
    expect(only([receipt("read"), receipt("delivered")])).toBe("read");
    expect(only([receipt("read"), receipt("failed")])).toBe("failed");
    expect(only([receipt("read"), receipt("failed"), receipt("sent")])).toBe(
      "sent",
    );
  });

  it("keeps partial readers when a delivered receipt is coalesced with another delivery", () => {
    const partial = {
      type: "receipt",
      data: {
        chat_id: "c1",
        message_ids: ["m1"],
        status: "delivered",
        reads: [
          { message_id: "m1", remote_id: "u1", name: "Ina", read_at: "t1" },
        ],
      },
    } satisfies RealtimeEvent;
    const delivery = {
      type: "receipt",
      data: { chat_id: "c1", message_ids: ["m1"], status: "delivered" },
    } satisfies RealtimeEvent;
    const out = coalesceRealtimeEvents([partial, delivery]);
    expect(out).toHaveLength(1);
    const data = out[0]!.data as { status: string; reads?: unknown[] };
    expect(data.status).toBe("delivered");
    expect(data.reads).toEqual([
      { message_id: "m1", remote_id: "u1", name: "Ina", read_at: "t1" },
    ]);
  });

  it("keeps partial readers when a later receipt promotes the group to read", () => {
    const partial = {
      type: "receipt",
      data: {
        chat_id: "c1",
        message_ids: ["m1"],
        status: "delivered",
        reads: [
          { message_id: "m1", remote_id: "u1", name: "Ina", read_at: "t1" },
        ],
      },
    } satisfies RealtimeEvent;
    const full = {
      type: "receipt",
      data: {
        chat_id: "c1",
        message_ids: ["m1"],
        status: "read",
        reads: [
          { message_id: "m1", remote_id: "u2", name: "Adam", read_at: "t2" },
        ],
      },
    } satisfies RealtimeEvent;
    const out = coalesceRealtimeEvents([partial, full]);
    expect(out).toHaveLength(1);
    const data = out[0]!.data as { status: string; reads?: unknown[] };
    expect(data.status).toBe("read");
    expect(data.reads).toEqual([
      { message_id: "m1", remote_id: "u2", name: "Adam", read_at: "t2" },
      { message_id: "m1", remote_id: "u1", name: "Ina", read_at: "t1" },
    ]);
  });

  it("keeps read readers on a surviving coalesced receipt with another final status", () => {
    const read = {
      type: "receipt",
      data: {
        chat_id: "c1",
        message_ids: ["m1"],
        status: "read",
        reads: [{ message_id: "m1", remote_id: "u1", read_at: "t1" }],
      },
    } satisfies RealtimeEvent;
    const failed = {
      type: "receipt",
      data: { chat_id: "c1", message_ids: ["m1"], status: "failed" },
    } satisfies RealtimeEvent;
    const out = coalesceRealtimeEvents([read, failed]);
    expect(out).toHaveLength(1);
    const data = out[0]!.data as { status: string; reads?: unknown[] };
    expect(data.status).toBe("failed");
    expect(data.reads).toEqual([
      { message_id: "m1", remote_id: "u1", read_at: "t1" },
    ]);
  });

  it("keeps uncovered ids of a multi-message receipt and carries readers forward", () => {
    const events: RealtimeEvent[] = [
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m1", "m2"],
          status: "read",
          reads: [
            { message_id: "m1", remote_id: "u1", read_at: "t1" },
            { message_id: "m2", remote_id: "u2", read_at: "t2" },
          ],
        },
      },
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m1"],
          status: "read",
          reads: [{ message_id: "m1", remote_id: "u3", read_at: "t3" }],
        },
      },
    ];
    expect(coalesceRealtimeEvents(events)).toEqual([
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m2"],
          status: "read",
          reads: [{ message_id: "m2", remote_id: "u2", read_at: "t2" }],
        },
      },
      {
        type: "receipt",
        data: {
          chat_id: "c1",
          message_ids: ["m1"],
          status: "read",
          reads: [
            { message_id: "m1", remote_id: "u3", read_at: "t3" },
            { message_id: "m1", remote_id: "u1", read_at: "t1" },
          ],
        },
      },
    ]);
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
