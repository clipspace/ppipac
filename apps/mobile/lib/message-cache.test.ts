//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  applyMessageToChats,
  applyReceipt,
  applyReceiptReaders,
  applyReceiptToChats,
  isHeadStale,
  sortChats,
  type MessagePages,
} from "./message-cache";
import type { BetaChat, BetaMessage, ChatRow } from "./types";

function message(
  id: string,
  timestamp: string,
  status: BetaMessage["status"] = "delivered",
): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    timestamp,
    direction: "incoming",
    kind: "text",
    status,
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

describe("applyMessageToChats", () => {
  function chatRow(overrides: Partial<BetaChat> = {}): ChatRow {
    return {
      chat: {
        id: "c1",
        title: "Chat",
        kind: "direct",
        source: "whatsapp",
        last_message_at: "2026-12-14T08:00:00.000Z",
        last_message_preview: "old preview",
        unread_count: 0,
        muted: false,
        archived: false,
        pinned: false,
        snoozed_until: null,
        ...overrides,
      } as BetaChat,
      last_message: null,
    };
  }

  it("does not bump unread or replace preview for a muted chat", () => {
    const rows = [chatRow({ muted: true, unread_count: 3 })];
    const incoming = message("m-new", "2026-12-14T09:00:00.000Z");
    const next = applyMessageToChats(rows, incoming, null);
    expect(next[0]!.chat.unread_count).toBe(3);
    expect(next[0]!.chat.last_message_preview).toBe("old preview");
    expect(next[0]!.last_message).toBeNull();
  });

  it("still bumps unread and preview for an unmuted chat", () => {
    const rows = [chatRow()];
    const incoming = message("m-new", "2026-12-14T09:00:00.000Z");
    const next = applyMessageToChats(rows, incoming, null);
    expect(next[0]!.chat.unread_count).toBe(1);
    expect(next[0]!.chat.last_message_preview).toBe("m-new");
    expect(next[0]!.last_message?.id).toBe("m-new");
  });

  it("does not bump unread again when the same event is replayed", () => {
    const incoming = message("m-new", "2026-12-14T09:00:00.000Z");
    const once = applyMessageToChats([chatRow()], incoming, null);
    const twice = applyMessageToChats(once, incoming, null);
    expect(twice[0]!.chat.unread_count).toBe(1);
    expect(twice[0]!.last_message?.id).toBe("m-new");
  });
});

describe("applyReceipt", () => {
  function statusAfter(
    before: BetaMessage["status"],
    status: BetaMessage["status"],
  ): BetaMessage["status"] {
    const next = applyReceipt(
      pages(message("m1", "2026-12-14T09:00:00.000Z", before)),
      ["m1"],
      status,
    );
    return next.pages[0]!.messages[0]!.status;
  }

  it("promotes ticks forward only", () => {
    expect(statusAfter("pending", "sent")).toBe("sent");
    expect(statusAfter("delivered", "read")).toBe("read");
    expect(statusAfter("read", "delivered")).toBe("read");
  });

  it("lets a rejection override the optimistic tick", () => {
    // WhatsApp rejected the send, but our own echo already showed read.
    expect(statusAfter("read", "failed")).toBe("failed");
    expect(statusAfter("sent", "failed")).toBe("failed");
    expect(statusAfter("failed", "failed")).toBe("failed");
  });

  it("recovers a failed message when a resend is acknowledged", () => {
    expect(statusAfter("failed", "sent")).toBe("sent");
    expect(statusAfter("failed", "delivered")).toBe("delivered");
    expect(statusAfter("failed", "read")).toBe("read");
  });

  it("keeps the rejection on a stale pending echo", () => {
    // A replay of `pending` must not hide "Not sent".
    expect(statusAfter("failed", "pending")).toBe("failed");
  });

  it("leaves other messages alone", () => {
    const next = applyReceipt(
      pages(message("m1", "2026-12-14T09:00:00.000Z", "read")),
      ["m2"],
      "failed",
    );
    expect(next.pages[0]!.messages[0]!.status).toBe("read");
  });
});

describe("applyReceiptToChats", () => {
  it("moves the preview tick forward with the receipt", () => {
    const rows = [row(message("m1", "2026-12-14T09:00:00.000Z", "sent"))];
    const next = applyReceiptToChats(rows, "c1", ["m1"], "delivered");
    expect(next[0]!.last_message?.status).toBe("delivered");
  });

  it("never steps a read preview back to delivered", () => {
    const rows = [row(message("m1", "2026-12-14T09:00:00.000Z", "read"))];
    expect(applyReceiptToChats(rows, "c1", ["m1"], "delivered")).toBe(rows);
  });

  it("ignores receipts for another chat or another message", () => {
    const rows = [row(message("m1", "2026-12-14T09:00:00.000Z", "sent"))];
    expect(applyReceiptToChats(rows, "c2", ["m1"], "read")).toBe(rows);
    expect(applyReceiptToChats(rows, "c1", ["m2"], "read")).toBe(rows);
  });
});

describe("sortChats", () => {
  function chat(
    id: string,
    title: string,
    lastMessageAt: string | null,
    last?: { id: string; timestamp: string } | null,
  ): ChatRow {
    return {
      chat: {
        id,
        title,
        kind: "direct",
        last_message_at: lastMessageAt,
      } as unknown as BetaChat,
      last_message: last ? message(last.id, last.timestamp) : null,
    };
  }

  it("puts the newest chat first", () => {
    const rows = [
      chat("a", "Older", "2026-12-11T16:35:00.000Z"),
      chat("b", "Newest", "2026-12-12T08:36:00.000Z"),
      chat("c", "Middle", "2026-12-11T22:57:00.000Z"),
    ];
    expect(sortChats(rows).map((row) => row.chat.title)).toEqual([
      "Newest",
      "Middle",
      "Older",
    ]);
  });

  it("keeps chats without messages at the bottom", () => {
    // These used to sort above dated chats, because the fallback compared a
    // UUID against an ISO timestamp as strings.
    const rows = [
      chat("fc513bfa-f0e0-4dfe-9285-900242994bad", "Empty", null),
      chat("d", "Dated", "2026-12-12T08:36:00.000Z"),
      chat("aff5c9d8-98bd-4c4c-8e0f-2f7a1f2b0c11", "Also empty", null),
    ];
    expect(sortChats(rows).map((row) => row.chat.title)).toEqual([
      "Dated",
      "Also empty",
      "Empty",
    ]);
  });

  it("prefers the message timestamp when the chat row lags", () => {
    const rows = [
      chat("a", "Stale row", "2026-12-11T10:00:00.000Z", {
        id: "m1",
        timestamp: "2026-12-12T09:00:00.000Z",
      }),
      chat("b", "Row only", "2026-12-11T23:00:00.000Z"),
    ];
    expect(sortChats(rows).map((row) => row.chat.title)).toEqual([
      "Stale row",
      "Row only",
    ]);
  });
});

describe("applyReceiptReaders", () => {
  it("merges live readers idempotently and keeps them oldest-first", () => {
    const data = pages(message("m1", "2026-12-11T16:35:00.000Z"));
    const once = applyReceiptReaders(data, [
      {
        message_id: "m1",
        remote_id: "222@lid",
        name: "Adam",
        read_at: "2026-12-11T16:36:00.000Z",
      },
      {
        message_id: "m1",
        remote_id: "111@s.whatsapp.net",
        name: "Ina",
        read_at: "2026-12-11T16:35:30.000Z",
      },
    ]);
    const reads = once.pages[0]!.messages[0]!.reads!;
    expect(reads.map((read) => read.remote_id)).toEqual([
      "111@s.whatsapp.net",
      "222@lid",
    ]);

    // A replay with an older stamp changes nothing; a newer one wins.
    const replay = applyReceiptReaders(once, [
      {
        message_id: "m1",
        remote_id: "222@lid",
        name: "Adam",
        read_at: "2026-12-11T16:35:45.000Z",
      },
    ]);
    expect(replay.pages[0]!.messages[0]!.reads).toBe(reads);

    const newer = applyReceiptReaders(once, [
      {
        message_id: "m1",
        remote_id: "222@lid",
        name: "Adam",
        read_at: "2026-12-11T16:40:00.000Z",
      },
    ]);
    expect(
      newer.pages[0]!.messages[0]!.reads?.find(
        (read) => read.remote_id === "222@lid",
      )?.read_at,
    ).toBe("2026-12-11T16:40:00.000Z");
  });

  it("leaves messages without a matching reader untouched", () => {
    const data = pages(message("m1", "2026-12-11T16:35:00.000Z"));
    const next = applyReceiptReaders(data, [
      {
        message_id: "other",
        remote_id: "222@lid",
        name: "Adam",
        read_at: "2026-12-11T16:36:00.000Z",
      },
    ]);
    expect(next).toBe(data);
  });
});
