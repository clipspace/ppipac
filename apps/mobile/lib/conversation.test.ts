//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { buildConversationItems } from "./conversation";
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

  it("starts a new group for a reply, media, poll or a deleted message", () => {
    const items = buildConversationItems([
      message("reply", { reply_to: "x" }),
      message("media", { media: { id: "m" } as BetaMessage["media"] }),
      message("poll", { poll: { id: "p" } as BetaMessage["poll"] }),
      message("plain"),
    ]);
    expect(flags(items)).toEqual([
      { id: "reply", showMeta: true, showTime: true },
      { id: "media", showMeta: true, showTime: true },
      { id: "poll", showMeta: true, showTime: true },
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
});
