//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { isHeadStale, type MessagePages } from "./message-cache";
import type { BetaChat, BetaMessage, ChatRow } from "./types";

function message(id: string, timestamp: string): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    timestamp,
    direction: "incoming",
    kind: "text",
    status: "delivered",
    text: id,
    media: null,
    poll: null,
    reactions: [],
  } as unknown as BetaMessage;
}

/** Pages are newest-first, the shape the message query stores. */
function pages(newest: BetaMessage | null): MessagePages {
  return {
    pages: [
      {
        messages: newest ? [newest] : [],
        has_more: false,
        next_cursor: null,
      },
    ],
    pageParams: [null],
  } as MessagePages;
}

function row(lastMessage: BetaMessage | null, lastMessageAt?: string): ChatRow {
  return {
    chat: {
      id: "c1",
      title: "Chat",
      kind: "direct",
      last_message_at: lastMessageAt ?? null,
    } as BetaChat,
    last_message: lastMessage,
  };
}

describe("isHeadStale", () => {
  it("is stale when the inbox knows a newer message than the cache", () => {
    expect(
      isHeadStale(
        pages(message("m1", "2026-12-11T16:35:00.000Z")),
        row(message("m2", "2026-12-11T18:33:00.000Z")),
      ),
    ).toBe(true);
  });

  it("is fresh when the cache already has the newest message", () => {
    expect(
      isHeadStale(
        pages(message("m2", "2026-12-11T18:33:00.000Z")),
        row(message("m2", "2026-12-11T18:33:00.000Z")),
      ),
    ).toBe(false);
  });

  it("falls back to the chat timestamp when the row has no last message", () => {
    expect(
      isHeadStale(
        pages(message("m1", "2026-12-11T16:35:00.000Z")),
        row(null, "2026-12-11T18:33:00.000Z"),
      ),
    ).toBe(true);
  });

  it("prefers whichever timestamp is newer", () => {
    // `chat.updated` moves `last_message_at` without repeating the body.
    expect(
      isHeadStale(
        pages(message("m1", "2026-12-11T16:35:00.000Z")),
        row(message("m1", "2026-12-11T16:35:00.000Z"), "2026-12-11T18:33:00.000Z"),
      ),
    ).toBe(true);
  });

  it("has nothing to compare against for an empty or unknown chat", () => {
    const empty = { pages: [], pageParams: [] } as unknown as MessagePages;
    expect(isHeadStale(empty, row(null))).toBe(false);
    expect(isHeadStale(undefined, row(message("m1", "2026-12-11T18:33:00.000Z")))).toBe(
      false,
    );
    expect(
      isHeadStale(pages(null), row(message("m1", "2026-12-11T18:33:00.000Z"))),
    ).toBe(true);
  });
});
