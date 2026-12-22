//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  buildConversationItems,
  isNearInvertedTop,
  OLDER_LOAD_GAP_MS,
  planOlderPageLoad,
} from "./conversation";
import type { BetaMessage } from "./types";

function message(
  id: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    timestamp: "2026-12-09T10:00:00.000Z",
    direction: "incoming",
    kind: "text",
    status: "sent",
    text: id,
    media: null,
    poll: null,
    reactions: [],
    ...overrides,
  } as BetaMessage;
}

/** The list is newest-first, as the API returns it. */
function flags(items: ReturnType<typeof buildConversationItems>) {
  return items
    .filter((item) => item.kind === "message")
    .map((item) => ({
      id: item.message.id,
      showMeta: item.showMeta,
      showTime: item.showTime,
    }));
}

describe("buildConversationItems", () => {
  it("groups consecutive messages from the same sender", () => {
    const items = buildConversationItems([
      message("newest"),
      message("middle"),
      message("oldest"),
    ]);
    expect(flags(items)).toEqual([
      { id: "newest", showMeta: false, showTime: true },
      { id: "middle", showMeta: false, showTime: false },
      { id: "oldest", showMeta: true, showTime: false },
    ]);
  });

  it("keeps one run across replies, media and polls", () => {
    const items = buildConversationItems([
      message("reply", { reply_to: "x" }),
      message("media", { media: { id: "m" } as BetaMessage["media"] }),
      message("poll", { poll: { id: "p" } as BetaMessage["poll"] }),
      message("plain"),
    ]);
    expect(flags(items)).toEqual([
      { id: "reply", showMeta: false, showTime: true },
      { id: "media", showMeta: false, showTime: false },
      { id: "poll", showMeta: false, showTime: false },
      { id: "plain", showMeta: true, showTime: false },
    ]);
  });

  it("still stands a deleted placeholder alone", () => {
    const items = buildConversationItems([
      message("deleted", { deleted: true }),
      message("plain"),
    ]);
    expect(flags(items)).toEqual([
      { id: "deleted", showMeta: true, showTime: true },
      { id: "plain", showMeta: true, showTime: true },
    ]);
  });

  it("breaks the group when the sender or direction changes", () => {
    const items = buildConversationItems([
      message("mine", { direction: "outgoing", sender_id: "me" }),
      message("theirs"),
    ]);
    expect(flags(items)).toEqual([
      { id: "mine", showMeta: true, showTime: true },
      { id: "theirs", showMeta: true, showTime: true },
    ]);
  });

  it("breaks the group across a day separator", () => {
    const items = buildConversationItems([
      message("today", { timestamp: "2026-12-09T10:00:00.000Z" }),
      message("yesterday", { timestamp: "2026-12-08T10:00:00.000Z" }),
    ]);
    expect(flags(items)).toEqual([
      { id: "today", showMeta: true, showTime: true },
      { id: "yesterday", showMeta: true, showTime: true },
    ]);
    expect(items.some((item) => item.kind === "day")).toBe(true);
  });

  it("breaks the group after five minutes", () => {
    const items = buildConversationItems([
      message("late", { timestamp: "2026-12-09T10:06:00.000Z" }),
      message("early", { timestamp: "2026-12-09T10:00:00.000Z" }),
    ]);
    expect(flags(items).map((item) => item.showMeta)).toEqual([true, true]);
  });

  it("keeps the keys stable when a newer message is inserted", () => {
    const before = buildConversationItems([message("b"), message("a")]);
    const after = buildConversationItems([
      message("new"),
      message("b"),
      message("a"),
    ]);
    // Only the head changes: the existing rows keep their keys so FlashList
    // does not remount them (which made the list jump after a send).
    expect(after[0]!.key).toBe("new");
    expect(after.slice(1).map((item) => item.key)).toEqual(
      before.map((item) => item.key),
    );
    expect(new Set(after.map((item) => item.key)).size).toBe(after.length);
    expect(after.filter((item) => item.kind === "day")).toHaveLength(1);
  });

  it("keeps one run header across media from the same sender", () => {
    const media = message("photo", {
      kind: "image",
      media: { id: "m1" } as BetaMessage["media"],
    });
    const items = buildConversationItems([message("caption"), media]);
    expect(flags(items)).toEqual([
      { id: "caption", showMeta: false, showTime: true },
      { id: "photo", showMeta: true, showTime: false },
    ]);
  });

  it("merges consecutive photos into one album in send order", () => {
    const photo = (id: string) =>
      message(id, {
        kind: "image",
        text: null,
        media: { id: `m-${id}` } as BetaMessage["media"],
      });
    const items = buildConversationItems([photo("c"), photo("b"), photo("a")]);
    expect(items.filter((item) => item.kind === "message")).toHaveLength(0);
    const albums = items.filter((item) => item.kind === "album");
    expect(albums).toHaveLength(1);
    expect(albums[0]!.messages.map((item) => item.id)).toEqual(["a", "b", "c"]);
    // The album key follows the oldest photo, so a newer one does not remount.
    expect(albums[0]!.key).toBe("album-a");
  });

  it("keeps reacted and read photos out of albums so their chrome is not lost", () => {
    const photo = (id: string, overrides: Partial<BetaMessage> = {}) =>
      message(id, {
        kind: "image",
        text: null,
        media: { id: `m-${id}` } as BetaMessage["media"],
        ...overrides,
      });
    // A reacted photo stays its own message row (reaction chips preserved).
    const reacted = buildConversationItems([
      photo("b"),
      photo("a", {
        reactions: [
          {
            emoji: "❤️",
            sender_id: "u2",
            timestamp: "2026-12-09T10:01:00.000Z",
          },
        ],
      }),
    ]);
    expect(reacted.filter((item) => item.kind === "album")).toHaveLength(0);
    expect(reacted.filter((item) => item.kind === "message")).toHaveLength(2);

    // An outgoing photo with read receipts stays out too (seen-by preserved).
    const read = buildConversationItems([
      photo("b", { direction: "outgoing", sender_id: "me" }),
      photo("a", {
        direction: "outgoing",
        sender_id: "me",
        status: "read",
        reads: [
          {
            remote_id: "u2@s.whatsapp.net",
            name: "Bob",
            read_at: "2026-12-09T10:01:00.000Z",
          },
        ],
      }),
    ]);
    expect(read.filter((item) => item.kind === "album")).toHaveLength(0);
    expect(read.filter((item) => item.kind === "message")).toHaveLength(2);

    // Two plain photos on either side of an ineligible one stay separate.
    const split = buildConversationItems([
      photo("c"),
      photo("b", {
        reactions: [
          {
            emoji: "👍",
            sender_id: "u2",
            timestamp: "2026-12-09T10:01:00.000Z",
          },
        ],
      }),
      photo("a"),
    ]);
    expect(split.filter((item) => item.kind === "album")).toHaveLength(0);
    expect(split.filter((item) => item.kind === "message")).toHaveLength(3);

    // Still merges when the album members carry neither reactions nor reads.
    const clean = buildConversationItems([photo("b"), photo("a")]);
    expect(clean.filter((item) => item.kind === "album")).toHaveLength(1);
  });

  it("keeps failed photos out of albums so retry actions stay reachable", () => {
    const photo = (id: string, overrides: Partial<BetaMessage> = {}) =>
      message(id, {
        kind: "image",
        text: null,
        media: { id: `m-${id}` } as BetaMessage["media"],
        ...overrides,
      });
    const failed = buildConversationItems([
      photo("b", { status: "failed", direction: "outgoing", sender_id: "me" }),
      photo("a", { direction: "outgoing", sender_id: "me" }),
    ]);
    expect(failed.filter((item) => item.kind === "album")).toHaveLength(0);
    expect(failed.filter((item) => item.kind === "message")).toHaveLength(2);
  });

  it("does not merge across a text, a sender or the group window", () => {
    const photo = (id: string, timestamp?: string) =>
      message(id, {
        kind: "image",
        text: null,
        timestamp: timestamp ?? "2026-12-09T10:00:00.000Z",
        media: { id: `m-${id}` } as BetaMessage["media"],
      });
    // A text between two photos breaks the run.
    expect(
      buildConversationItems([photo("b"), message("text"), photo("a")]).filter(
        (item) => item.kind === "album",
      ),
    ).toHaveLength(0);
    // So does another sender.
    expect(
      buildConversationItems([
        photo("b"),
        photo("a", undefined),
        message("other", { sender_id: "u2" }),
      ]).filter((item) => item.kind === "album"),
    ).toHaveLength(1);
    // And a photo six minutes later.
    expect(
      buildConversationItems([
        photo("late", "2026-12-09T10:06:00.000Z"),
        photo("early"),
      ]).filter((item) => item.kind === "album"),
    ).toHaveLength(0);
  });

  it("groups by the resolved author, not only by the stored sender id", () => {
    // Two people whose rows share one sender id (the older bridge wrote the
    // group JID for everyone): only the resolved name tells them apart.
    const items = buildConversationItems(
      [
        message("newest", { sender_id: "u1", sender_name: "Lucie" }),
        message("older", { sender_id: "u1", sender_name: "Honza" }),
      ],
      (item) => item.sender_name ?? item.sender_id,
    );
    expect(flags(items)).toEqual([
      { id: "newest", showMeta: true, showTime: true },
      { id: "older", showMeta: true, showTime: true },
    ]);
  });
});

describe("isNearInvertedTop", () => {
  /** An inverted list: offset 0 is the newest message, max offset is the top. */
  const metrics = { offset: 0, contentHeight: 6_000, visibleLength: 800 };

  it("is true only near the maximum offset", () => {
    // 6000 - 0.5 * 800 = 5600, so the reader has to be past offset 4800.
    expect(isNearInvertedTop({ ...metrics, offset: 4_800 })).toBe(true);
    expect(isNearInvertedTop({ ...metrics, offset: 4_799 })).toBe(false);
    expect(isNearInvertedTop({ ...metrics, offset: 0 })).toBe(false);
  });

  it("trusts the list when the geometry is not measured yet", () => {
    expect(isNearInvertedTop({ offset: 0, contentHeight: 0, visibleLength: 800 })).toBe(true);
    expect(isNearInvertedTop({ offset: 0, contentHeight: 6_000, visibleLength: 0 })).toBe(true);
  });
});

describe("planOlderPageLoad", () => {
  const ready = {
    hasMore: true,
    fetching: false,
    nearTop: true,
    lastCallAt: 0,
    now: 10_000,
  };

  it("loads when the reader is at the top and no page is in flight", () => {
    expect(planOlderPageLoad(ready)).toEqual({ load: true, retryInMs: 0 });
  });

  it("never loads twice for one page", () => {
    expect(planOlderPageLoad({ ...ready, fetching: true })).toEqual({
      load: false,
      retryInMs: 0,
    });
  });

  it("does not load when the reader is away from the top of an inverted list", () => {
    // This is the reversal case: FlashList re-arms onEndReached whenever the data
    // array is replaced, and a flick back down must not start a page load.
    expect(planOlderPageLoad({ ...ready, nearTop: false })).toEqual({
      load: false,
      retryInMs: 0,
    });
  });

  it("does nothing at the start of the history", () => {
    expect(planOlderPageLoad({ ...ready, hasMore: false })).toEqual({
      load: false,
      retryInMs: 0,
    });
  });

  it("asks for one retry, not a dropped page, inside the cooldown", () => {
    const plan = planOlderPageLoad({
      ...ready,
      lastCallAt: ready.now - 100,
    });
    expect(plan).toEqual({ load: false, retryInMs: OLDER_LOAD_GAP_MS - 100 });
    expect(plan.retryInMs).toBeGreaterThan(0);
    expect(plan.retryInMs).toBeLessThanOrEqual(OLDER_LOAD_GAP_MS);
  });

  it("loads again once the cooldown has passed", () => {
    expect(
      planOlderPageLoad({ ...ready, lastCallAt: ready.now - OLDER_LOAD_GAP_MS }),
    ).toEqual({ load: true, retryInMs: 0 });
  });
});

describe("conversation item key stability with client_id", () => {
  it("keeps the row key across the optimistic → saved id swap", () => {
    const optimistic = message("local:1:2", {
      client_id: "cid-1",
      direction: "outgoing",
    });
    const saved = message("server-1", {
      client_id: "cid-1",
      direction: "outgoing",
      status: "sent",
    });
    const before = buildConversationItems([optimistic]);
    const after = buildConversationItems([saved]);
    expect(before.find((item) => item.kind === "message")?.key).toBe("cid-1");
    expect(after.find((item) => item.kind === "message")?.key).toBe("cid-1");
  });

  it("keeps an album key stable when its oldest photo is reconciled", () => {
    const photo = (id: string, client_id: string, timestamp: string) =>
      message(id, {
        client_id,
        kind: "image",
        text: null,
        media: { id: `m-${client_id}` } as BetaMessage["media"],
        timestamp,
        direction: "outgoing",
      });
    const before = buildConversationItems([
      photo("local:2", "c2", "2026-12-09T10:01:00.000Z"),
      photo("local:1", "c1", "2026-12-09T10:00:00.000Z"),
    ]);
    const after = buildConversationItems([
      photo("srv-2", "c2", "2026-12-09T10:01:00.000Z"),
      photo("srv-1", "c1", "2026-12-09T10:00:00.000Z"),
    ]);
    expect(before[0]!.kind).toBe("album");
    expect(before[0]!.key).toBe("album-c1");
    expect(after[0]!.key).toBe("album-c1");
  });
});
