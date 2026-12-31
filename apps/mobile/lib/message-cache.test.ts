//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  applyMessageToChats,
  applyReceipt,
  applyReceiptReaders,
  applyReceiptToChats,
  canonicalHealSignature,
  canRetryMessage,
  clearFailedMessageTombstones,
  dedupeMessagePages,
  dedupeMessages,
  insertMessage,
  isHeadStale,
  isMessageTombstoned,
  mergeMessages,
  needsCanonicalHeadHeal,
  messageKey,
  patchMessage,
  patchMessageInPlace,
  preserveOptimisticOnPage,
  replaceOptimistic,
  shouldPulseStatusChange,
  tombstoneFailedMessage,
  sortChats,
  type MessagePages,
  withoutDeletedChats,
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

  it("is stale when the newest cached row is a notification seed with equal timestamp", () => {
    const seeded = message("m1", "2026-12-11T18:33:00.000Z");
    seeded.raw_metadata = { notification_seed: true };
    expect(
      isHeadStale(
        pages(seeded),
        row(message("m1", "2026-12-11T18:33:00.000Z")),
      ),
    ).toBe(true);
  });

  it("is stale when the newest cached row carries placeholder media", () => {
    for (const id of ["", "notification-media:11111111-1111-4111-8111-111111111111"]) {
      const placeholder = message("m1", "2026-12-11T18:33:00.000Z");
      placeholder.media = { id, kind: "image" } as BetaMessage["media"];
      expect(
        isHeadStale(
          pages(placeholder),
          row(message("m1", "2026-12-11T18:33:00.000Z")),
        ),
      ).toBe(true);
    }
    const real = message("m1", "2026-12-11T18:33:00.000Z");
    real.media = {
      id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
      kind: "image",
    } as BetaMessage["media"];
    expect(
      isHeadStale(
        pages(real),
        row(message("m1", "2026-12-11T18:33:00.000Z")),
      ),
    ).toBe(false);
  });

  it("heals a placeholder seed by replacing it with the canonical row's real media", () => {
    const seeded = message("m1", "2026-12-11T18:33:00.000Z");
    seeded.kind = "image";
    seeded.media = { id: "", kind: "image" } as BetaMessage["media"];
    seeded.raw_metadata = {
      notification_seed: true,
      notification_media_placeholder: true,
    };
    const canonical = message("m1", "2026-12-11T18:33:00.000Z");
    canonical.kind = "image";
    canonical.media = {
      id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
      kind: "image",
    } as BetaMessage["media"];
    const chatRow = row(message("m1", "2026-12-11T18:33:00.000Z"));
    expect(isHeadStale(pages(seeded), chatRow)).toBe(true);
    const healed = mergeMessages(pages(seeded), [canonical]);
    const newest = healed.pages[0]!.messages[0]!;
    expect(newest.media?.id).toBe("ca7d2498-2b3e-44ff-bea3-7f2950061c66");
    expect(newest.raw_metadata?.notification_seed).toBeUndefined();
    // Once canonical, the same timestamp no longer forces another refresh.
    expect(isHeadStale(healed, chatRow)).toBe(false);
  });

  it("replaces a synthetic seed with its matching canonical row on refresh", () => {
    const seeded = message("notification:c1:1765477980000:abcd1234", "2026-12-11T18:33:00.000Z");
    seeded.sender_id = "u1";
    seeded.kind = "image";
    seeded.text = null;
    seeded.media = { id: "", kind: "image" } as BetaMessage["media"];
    seeded.raw_metadata = {
      notification_seed: true,
      notification_synthetic_id: true,
      notification_media_placeholder: true,
    };
    const canonical = message("server-m1", "2026-12-11T18:33:00.000Z");
    canonical.sender_id = "u1";
    canonical.kind = "image";
    canonical.text = null;
    canonical.media = {
      id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
      kind: "image",
    } as BetaMessage["media"];
    const healed = mergeMessages(pages(seeded), [canonical]);
    const rows = healed.pages[0]!.messages;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-m1");
    expect(rows[0]!.media?.id).toBe("ca7d2498-2b3e-44ff-bea3-7f2950061c66");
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

  it("is stale when a newer canonical text row sits above an older placeholder seed", () => {
    const newerText = message("47bf45c6", "2026-12-30T22:57:38.000Z");
    const placeholder = message("864f503a", "2026-12-30T22:57:17.000Z");
    placeholder.kind = "video";
    placeholder.media = { id: "", kind: "video" } as BetaMessage["media"];
    placeholder.raw_metadata = {
      notification_seed: true,
      notification_media_placeholder: true,
    };
    const data: MessagePages = {
      pages: [
        {
          messages: [newerText, placeholder],
          has_more: false,
          next_cursor: null,
        },
      ],
      pageParams: [null],
    } as MessagePages;
    const chatRow = row(newerText, newerText.timestamp);
    expect(needsCanonicalHeadHeal(data)).toBe(true);
    expect(isHeadStale(data, chatRow)).toBe(true);
    expect(canonicalHealSignature(data)).toContain("864f503a");
    expect(canonicalHealSignature(data)).not.toContain("47bf45c6");
  });

  it("scans older pages and every canonical-heal signal, not just the newest row", () => {
    const makeOlder = (id: string): BetaMessage => {
      const older = message(id, "2026-12-30T22:57:17.000Z");
      older.kind = "video";
      return older;
    };
    const cases: Array<(older: BetaMessage) => void> = [
      (older) => {
        older.kind = "image";
        older.media = { id: "", kind: "image" } as BetaMessage["media"];
      },
      (older) => {
        older.kind = "image";
        older.media = {
          id: "notification-media:40726634-fcc3-4328-824f-2af19d20e4d1",
          kind: "image",
        } as BetaMessage["media"];
      },
      (older) => {
        older.media = { id: "", kind: "video" } as BetaMessage["media"];
        older.raw_metadata = { notification_media_placeholder: true };
      },
      (older) => {
        older.raw_metadata = { notification_seed: true };
      },
      (older) => {
        older.id = "notification:c1:1767135437000:abcd1234";
        older.raw_metadata = {
          notification_seed: true,
          notification_synthetic_id: true,
        };
      },
      (older) => {
        older.raw_metadata = { notification_picture: "https://ppipac.test/pic" };
      },
    ];
    for (const apply of cases) {
      const older = makeOlder("864f503a");
      apply(older);
      const newerText = message("47bf45c6", "2026-12-30T22:57:38.000Z");
      const data: MessagePages = {
        pages: [
          {
            messages: [newerText],
            has_more: true,
            next_cursor: "47bf45c6",
          },
          {
            messages: [older],
            has_more: false,
            next_cursor: null,
          },
        ],
        pageParams: [null, "47bf45c6"],
      } as MessagePages;
      const chatRow = row(newerText, newerText.timestamp);
      expect(needsCanonicalHeadHeal(data)).toBe(true);
      expect(isHeadStale(data, chatRow)).toBe(true);
    }
  });

  it("heals a non-newest placeholder while keeping newer text and optimistic rows", () => {
    const newerText = message("47bf45c6", "2026-12-30T22:57:38.000Z");
    const seed = message("864f503a", "2026-12-30T22:57:17.000Z");
    seed.kind = "video";
    seed.media = { id: "", kind: "video" } as BetaMessage["media"];
    seed.raw_metadata = {
      notification_seed: true,
      notification_media_placeholder: true,
    };
    const optimistic = message("local:1:2", "2026-12-30T22:58:00.000Z", "pending");
    optimistic.client_id = "cid-pending";
    optimistic.direction = "outgoing";
    optimistic.kind = "image";
    optimistic.pending_media_id = "local-media:file:///staged.mp4";
    const data: MessagePages = {
      pages: [
        {
          messages: [optimistic, newerText, seed],
          has_more: false,
          next_cursor: null,
        },
      ],
      pageParams: [null],
    } as MessagePages;
    expect(needsCanonicalHeadHeal(data)).toBe(true);
    expect(isHeadStale(data, row(newerText, newerText.timestamp))).toBe(true);
    const canonical = message("864f503a", "2026-12-30T22:57:17.000Z");
    canonical.kind = "video";
    canonical.media = {
      id: "40726634-fcc3-4328-824f-2af19d20e4d1",
      kind: "video",
    } as BetaMessage["media"];
    const healed = mergeMessages(data, [canonical]);
    const rows = healed.pages.flatMap((page) => page.messages);
    const healedSeed = rows.find((item) => item.id === "864f503a")!;
    expect(healedSeed.media?.id).toBe(
      "40726634-fcc3-4328-824f-2af19d20e4d1",
    );
    expect(healedSeed.raw_metadata?.notification_seed).toBeUndefined();
    expect(healedSeed.raw_metadata?.notification_media_placeholder).toBeUndefined();
    expect(rows.some((item) => item.id === "47bf45c6")).toBe(true);
    expect(rows.some((item) => item.id === "local:1:2")).toBe(true);
    expect(needsCanonicalHeadHeal(healed)).toBe(false);
    expect(canonicalHealSignature(healed)).toBe("");
    expect(isHeadStale(healed, row(newerText, newerText.timestamp))).toBe(false);
  });

  it("ignores optimistic local rows with pending media for canonical heal", () => {
    const optimistic = message("local:1:2", "2026-12-30T22:57:17.000Z", "pending");
    optimistic.client_id = "cid-1";
    optimistic.direction = "outgoing";
    optimistic.kind = "video";
    optimistic.pending_media_id = "local-media:file:///staged.mp4";
    const data = pages(optimistic);
    expect(needsCanonicalHeadHeal(data)).toBe(false);
    expect(canonicalHealSignature(data)).toBe("");
    expect(isHeadStale(data, row(optimistic, optimistic.timestamp))).toBe(false);
  });

  it("keeps canonical media when a duplicate seed row has the same score", () => {
    const seed = message("864f503a", "2026-12-30T22:57:17.000Z");
    seed.kind = "video";
    seed.status = "sent";
    seed.media = { id: "", kind: "video" } as BetaMessage["media"];
    seed.raw_metadata = {
      notification_seed: true,
      notification_media_placeholder: true,
    };
    const canonical = message("864f503a", "2026-12-30T22:57:17.000Z");
    canonical.kind = "video";
    canonical.status = "sent";
    canonical.media = {
      id: "40726634-fcc3-4328-824f-2af19d20e4d1",
      kind: "video",
    } as BetaMessage["media"];
    canonical.raw_metadata = null;
    for (const merged of [dedupeMessages([seed, canonical]), dedupeMessages([canonical, seed])]) {
      expect(merged).toHaveLength(1);
      expect(merged[0]!.media?.id).toBe(
        "40726634-fcc3-4328-824f-2af19d20e4d1",
      );
      expect(merged[0]!.raw_metadata).toBeNull();
    }
    // A late push replay cannot downgrade an already-canonical cached row.
    const replayed = insertMessage(pages(canonical), seed);
    expect(replayed.pages[0]!.messages[0]!.media?.id).toBe(
      "40726634-fcc3-4328-824f-2af19d20e4d1",
    );
    expect(replayed.pages[0]!.messages[0]!.raw_metadata).toBeNull();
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

  it("keeps unread and previews for mentions-only chats (not a full mute)", () => {
    const rows = [
      chatRow({ muted: false, notification_level: "mentions", unread_count: 2 }),
    ];
    const incoming = message("m-new", "2026-12-14T09:00:00.000Z");
    const next = applyMessageToChats(rows, incoming, null);
    expect(next[0]!.chat.unread_count).toBe(3);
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

describe("status change pulse", () => {
  it("does not pulse routine delivery upgrades", () => {
    expect(shouldPulseStatusChange("pending", "sent")).toBe(false);
    expect(shouldPulseStatusChange("sent", "delivered")).toBe(false);
    expect(shouldPulseStatusChange("delivered", "read")).toBe(false);
    expect(shouldPulseStatusChange("pending", "read")).toBe(false);
  });

  it("stays still for unchanged or failed states", () => {
    expect(shouldPulseStatusChange("sent", "sent")).toBe(false);
    expect(shouldPulseStatusChange("failed", "pending")).toBe(false);
    expect(shouldPulseStatusChange("sent", "failed")).toBe(false);
    expect(shouldPulseStatusChange("failed", "sent")).toBe(false);
    expect(shouldPulseStatusChange("failed", "read")).toBe(false);
  });

  it("allows a non-routine transition to settle with its pulse", () => {
    expect(shouldPulseStatusChange("read", "sent")).toBe(true);
  });
});

describe("retry eligibility", () => {
  const base = {
    id: "00000000-0000-0000-0000-000000000001",
    direction: "outgoing" as const,
    status: "failed" as const,
    client_id: "cid-1",
  };

  it("offers retry on any source's saved failed outgoing row with a client id", () => {
    expect(canRetryMessage(base)).toBe(true);
    expect(canRetryMessage({ ...base, id: "local:1:2" })).toBe(true);
    // Source is not part of the rule: SMS, WhatsApp, Instagram all qualify.
    expect(canRetryMessage({ ...base, client_id: "  cid  " })).toBe(true);
  });

  it("refuses rows without a usable client id or not failed outgoing", () => {
    expect(canRetryMessage({ ...base, client_id: null })).toBe(false);
    expect(canRetryMessage({ ...base, client_id: "   " })).toBe(false);
    expect(canRetryMessage({ ...base, status: "pending" })).toBe(false);
    expect(canRetryMessage({ ...base, status: "sent" })).toBe(false);
    expect(canRetryMessage({ ...base, direction: "incoming" })).toBe(false);
    // An optimistic row may lack a client id but is still retryable by local id.
    expect(canRetryMessage({ ...base, id: "local:1:2", client_id: null })).toBe(
      true,
    );
    // Server-reserved caption rows are retried through their linked media row.
    expect(
      canRetryMessage({ ...base, client_id: "ppipac:caption:abc" }),
    ).toBe(false);
    expect(canRetryMessage({ ...base, client_id: "caption:abc" })).toBe(false);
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

describe("withoutDeletedChats", () => {
  const chatRow = (id: string): ChatRow =>
    ({
      chat: { id, title: id, kind: "direct", last_message_at: null },
      last_message: null,
    }) as unknown as ChatRow;

  it("drops every tombstoned id and keeps the rest in order", () => {
    const rows = [chatRow("a"), chatRow("b"), chatRow("c")];
    expect(withoutDeletedChats(rows, ["b", "gone"]).map((row) => row.chat.id)).toEqual([
      "a",
      "c",
    ]);
  });

  it("is a no-op for an empty or absent list", () => {
    const rows = [chatRow("a")];
    expect(withoutDeletedChats(rows, undefined)).toBe(rows);
    expect(withoutDeletedChats(rows, [])).toBe(rows);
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

  it("keeps partial group readers while the status stays delivered", () => {
    const withStatus = applyReceipt(
      pages(message("m1", "2026-12-11T16:35:00.000Z", "delivered")),
      ["m1"],
      "delivered",
    );
    const once = applyReceiptReaders(withStatus, [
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
      {
        message_id: "m1",
        remote_id: "222@lid",
        name: null,
        read_at: "2026-12-11T16:37:00.000Z",
      },
    ]);
    const row = once.pages[0]!.messages[0]!;
    expect(row.status).toBe("delivered");
    expect(row.reads?.map((read) => read.remote_id)).toEqual([
      "111@s.whatsapp.net",
      "222@lid",
    ]);
    expect(row.reads?.[1]?.name).toBe("Adam");
    expect(row.reads?.[1]?.read_at).toBe("2026-12-11T16:37:00.000Z");

    // A later full read promotes the status but keeps the same readers.
    const promoted = applyReceipt(once, ["m1"], "read");
    expect(promoted.pages[0]!.messages[0]!.status).toBe("read");
    expect(promoted.pages[0]!.messages[0]!.reads).toEqual(row.reads);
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


function outgoing(
  id: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    timestamp: "2026-12-20T10:00:00.000Z",
    direction: "outgoing",
    kind: "text",
    status: "pending",
    text: "hello",
    media: null,
    poll: null,
    reactions: [],
    ...overrides,
  } as BetaMessage;
}

describe("outgoing send reconciliation", () => {
  it("replaces the optimistic row with the saved row (HTTP response first)", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      text: "hello",
    });
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
    });
    const before = insertMessage(pages(null), temp);
    const after = replaceOptimistic(before, temp.id, saved);
    const rows = after.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-1");
    expect(rows[0]!.status).toBe("sent");
    expect(rows[0]!.client_id).toBe("cid-1");
  });

  it("upserts the latest HTTP payload after the WS echo already reconciled", () => {
    const temp = outgoing("local:1:2", { client_id: "cid-1" });
    const ws = outgoing("server-1", {
      client_id: "cid-1",
      status: "pending",
      text: "hello",
    });
    const http = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "hello edited",
    });
    let data = insertMessage(pages(null), temp);
    data = insertMessage(data, ws);
    expect(data.pages.flatMap((page) => page.messages)).toHaveLength(1);
    // The HTTP response is not discarded even though the server row exists.
    data = replaceOptimistic(data, temp.id, http);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-1");
    expect(rows[0]!.status).toBe("sent");
    expect(rows[0]!.text).toBe("hello edited");
    // Idempotent replay of either event never duplicates or regresses.
    data = insertMessage(data, ws);
    data = replaceOptimistic(data, temp.id, http);
    const replayed = data.pages.flatMap((page) => page.messages);
    expect(replayed).toHaveLength(1);
    expect(replayed[0]!.status).toBe("sent");
    expect(replayed[0]!.text).toBe("hello edited");
  });

  it("keeps concurrent receipt state when retrying a saved failed row by UUID", () => {
    const failed = outgoing("server-1", {
      client_id: "cid-1",
      status: "failed",
    });
    const ahead = outgoing("server-1", {
      client_id: "cid-1",
      status: "read",
      reads: [
        {
          remote_id: "u2",
          name: "Bob",
          read_at: "2026-12-20T10:00:05.000Z",
        },
      ],
    });
    const staleHttp = outgoing("server-1", {
      client_id: "cid-1",
      status: "pending",
      text: "hello",
    });
    let data = insertMessage(pages(null), failed);
    data = insertMessage(data, ahead);
    data = replaceOptimistic(data, "server-1", staleHttp);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("read");
    expect(rows[0]!.reads).toHaveLength(1);
  });

  it("unions readers and reactions when an older saved snapshot arrives", () => {
    const ahead = outgoing("server-1", {
      client_id: "cid-1",
      status: "read",
      reads: [
        {
          remote_id: "u2",
          name: "Bob",
          read_at: "2026-12-20T10:00:05.000Z",
        },
        {
          remote_id: "u3",
          name: "Cy",
          read_at: "2026-12-20T10:00:04.000Z",
        },
      ],
      reactions: [
        { emoji: "🔥", sender_id: "u2", timestamp: "2026-12-20T10:00:06.000Z" },
        { emoji: "❤️", sender_id: "u3", timestamp: "2026-12-20T10:00:05.000Z" },
      ],
    });
    const staleHttp = outgoing("server-1", {
      client_id: "cid-1",
      status: "delivered",
      reads: [
        {
          remote_id: "u2",
          name: "Bob",
          read_at: "2026-12-20T10:00:01.000Z",
        },
        {
          remote_id: "u4",
          name: "Dee",
          read_at: "2026-12-20T10:00:02.000Z",
        },
      ],
      reactions: [
        { emoji: "👍", sender_id: "u2", timestamp: "2026-12-20T10:00:00.000Z" },
      ],
    });
    let data = insertMessage(pages(null), ahead);
    data = insertMessage(data, staleHttp);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("read");
    // Both readers survive; the newer stamp wins for a duplicate reader.
    expect(rows[0]!.reads?.map((read) => read.remote_id)).toEqual(["u4", "u3", "u2"]);
    expect(
      rows[0]!.reads?.find((read) => read.remote_id === "u2")?.read_at,
    ).toBe("2026-12-20T10:00:05.000Z");
    // Concurrent reactions from both snapshots remain; a stale duplicate for
    // the same sender doesn't replace the newer emoji.
    expect(rows[0]!.reactions?.map((reaction) => reaction.emoji)).toEqual([
      "❤️",
      "🔥",
    ]);
  });

  it("preserves optimistic pending mentions when the saved failed row arrives", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      pending_mentions: ["p1"],
      pending_mention_all: true,
    });
    const failed = outgoing("server-1", {
      client_id: "cid-1",
      status: "failed",
    });
    const data = replaceOptimistic(insertMessage(pages(null), temp), temp.id, failed);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-1");
    expect(rows[0]!.pending_mentions).toEqual(["p1"]);
    expect(rows[0]!.pending_mention_all).toBe(true);
    // A later sync snapshot without the local fields must not drop them.
    const synced = insertMessage(
      data,
      outgoing("server-1", { client_id: "cid-1", status: "failed" }),
    );
    const syncedRows = synced.pages.flatMap((page) => page.messages);
    expect(syncedRows[0]!.pending_mentions).toEqual(["p1"]);
    expect(syncedRows[0]!.pending_mention_all).toBe(true);
  });

  it("suppresses a deleted failed send echoed by sync, realtime or a fetched page", () => {
    clearFailedMessageTombstones();
    const temp = outgoing("local:1:2", {
      client_id: "cid-tombstone",
      status: "failed",
    });
    tombstoneFailedMessage(temp);
    expect(isMessageTombstoned(temp)).toBe(true);
    const late = outgoing("server-9", {
      client_id: "cid-tombstone",
      status: "failed",
    });
    // Sync/realtime insertion keeps the cache empty.
    const inserted = insertMessage(pages(null), late);
    expect(inserted.pages.flatMap((page) => page.messages)).toHaveLength(0);
    // A fetched page drops the row instead of re-inserting it.
    const fetched = {
      messages: [late, outgoing("server-other", { status: "sent" })],
      has_more: false,
      next_cursor: null,
    };
    const preserved = preserveOptimisticOnPage(fetched, undefined);
    expect(preserved.messages.map((row) => row.id)).toEqual(["server-other"]);
    // Chat list realtime update also ignores the tombstoned row.
    const rows = applyMessageToChats(
      [row(outgoing("local:1:2", { status: "failed" }))],
      late,
      null,
    );
    expect(rows[0]!.last_message?.id).toBe("local:1:2");
    clearFailedMessageTombstones();
  });

  it("reconciles an outgoing optimistic row by client_id without duplicates", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      text: "hi",
    });
    const ws = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "hi",
    });
    let data = insertMessage(pages(outgoing("old", { status: "read" })), temp);
    data = insertMessage(data, ws);
    data = insertMessage(data, ws);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows.filter((row) => row.id === "server-1")).toHaveLength(1);
    expect(rows.some((row) => row.id.startsWith("local:"))).toBe(false);
    expect(messageKey(rows.find((row) => row.id === "server-1")!)).toBe("cid-1");
  });

  it("does not regress a newer receipt when a stale WS echo arrives", () => {
    const sent = outgoing("server-1", {
      client_id: "cid-1",
      status: "read",
      text: "hello",
    });
    const stale = outgoing("server-1", {
      client_id: "cid-1",
      status: "pending",
      text: "hello",
    });
    const data = insertMessage(pages(sent), stale);
    const row = data.pages[0]!.messages[0]!;
    expect(row.status).toBe("read");
    expect(row.client_id).toBe("cid-1");
  });

  it("matches an older server without client_id by content within the window", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      text: "hello",
      timestamp: new Date("2026-12-20T10:00:00.000Z").toISOString(),
    });
    const echo = outgoing("server-1", {
      status: "sent",
      text: "hello",
      timestamp: new Date("2026-12-20T10:00:02.000Z").toISOString(),
    });
    const data = insertMessage(pages(null), temp);
    const reconciled = insertMessage(data, echo);
    const rows = reconciled.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-1");
    // replaceOptimistic keeps the temp client id even if the server omitted it.
    const saved = replaceOptimistic(data, temp.id, echo);
    const savedRows = saved.pages.flatMap((page) => page.messages);
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0]!.client_id).toBe("cid-1");
  });

  it("does not match a stale outgoing echo outside the window", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      text: "hello",
      timestamp: new Date("2026-12-20T10:00:00.000Z").toISOString(),
    });
    const staleEcho = outgoing("server-1", {
      status: "sent",
      text: "hello",
      timestamp: new Date("2026-12-20T10:02:00.000Z").toISOString(),
    });
    const data = insertMessage(insertMessage(pages(null), temp), staleEcho);
    expect(data.pages.flatMap((page) => page.messages)).toHaveLength(2);
  });

  it("does not duplicate when a failed optimistic row meets its echo", () => {
    const temp = outgoing("local:1:2", { client_id: "cid-1", text: "hello" });
    let data = insertMessage(pages(null), temp);
    data = patchMessage(data, temp.id, { status: "failed" });
    const echo = outgoing("server-1", {
      client_id: "cid-1",
      status: "pending",
      text: "hello",
    });
    data = insertMessage(data, echo);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-1");
    expect(rows[0]!.client_id).toBe("cid-1");
    // A late failure patch for the vanished temp id cannot corrupt the row.
    const patched = patchMessage(data, temp.id, { status: "failed" });
    expect(patched.pages[0]!.messages[0]!.status).toBe("pending");
  });

  it("merges a fetched page while preserving an unreconciled optimistic row", () => {
    const temp = outgoing("local:1:2", { client_id: "cid-1", text: "mine" });
    const serverPage = [
      outgoing("server-0", { status: "delivered", text: "older" }),
    ];
    const merged = mergeMessages(insertMessage(pages(null), temp), serverPage);
    const rows = merged.pages.flatMap((page) => page.messages);
    expect(rows.some((row) => row.id === temp.id)).toBe(true);
    expect(rows.some((row) => row.id === "server-0")).toBe(true);
    // When the page contains the saved row instead, the placeholder goes away.
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "mine",
    });
    const reconciled = mergeMessages(
      insertMessage(pages(null), temp),
      [saved, ...serverPage],
    );
    const after = reconciled.pages.flatMap((page) => page.messages);
    expect(after.some((row) => row.id.startsWith("local:"))).toBe(false);
    expect(after.some((row) => row.id === "server-1")).toBe(true);
  });

  it("updates the chat row preview from the optimistic id to the saved id", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      text: "hi",
      timestamp: "2026-12-20T10:00:00.000Z",
    });
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "hi",
      timestamp: "2026-12-20T09:59:59.000Z",
    });
    const start = applyMessageToChats([row(null)], temp, "c1");
    expect(start[0]!.last_message?.id).toBe("local:1:2");
    const next = applyMessageToChats(start, saved, "c1");
    expect(next[0]!.last_message?.id).toBe("server-1");
    expect(next[0]!.last_message?.status).toBe("sent");
  });
});

describe("preserveOptimisticOnPage", () => {
  it("keeps an in-flight optimistic send when the first page resolves", () => {
    const temp = outgoing("local:1:2", { client_id: "cid-1", text: "mine" });
    const cached = insertMessage(pages(null), temp);
    const page = {
      messages: [outgoing("server-0", { status: "delivered" })],
      has_more: false,
      next_cursor: null,
    };
    const merged = preserveOptimisticOnPage(page, cached);
    expect(merged.messages.map((row) => row.id).sort()).toEqual([
      "local:1:2",
      "server-0",
    ]);
  });

  it("drops the placeholder when the first page already has its saved row", () => {
    const temp = outgoing("local:1:2", { client_id: "cid-1", text: "mine" });
    const cached = insertMessage(pages(null), temp);
    const page = {
      messages: [
        outgoing("server-1", { client_id: "cid-1", status: "sent", text: "mine" }),
      ],
      has_more: false,
      next_cursor: null,
    };
    const merged = preserveOptimisticOnPage(page, cached);
    expect(merged.messages).toHaveLength(1);
    expect(merged.messages[0]!.id).toBe("server-1");
  });

  it("keeps a row reconciled mid-flight when the refetched page omits it", () => {
    const temp = outgoing("local:1:2", {
      client_id: "cid-1",
      text: "mine",
      timestamp: "2026-12-20T10:00:00.000Z",
    });
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "mine",
      timestamp: "2026-12-20T10:00:00.000Z",
    });
    const cached = replaceOptimistic(insertMessage(pages(null), temp), temp.id, saved);
    const page = {
      messages: [
        outgoing("server-0", {
          status: "delivered",
          timestamp: "2026-12-20T09:59:00.000Z",
        }),
      ],
      has_more: false,
      next_cursor: null,
    };
    const merged = preserveOptimisticOnPage(page, cached, Date.parse("2026-12-20T10:00:05.000Z"));
    expect(merged.messages.map((row) => row.id)).toEqual([
      "server-1",
      "server-0",
    ]);
  });

  it("does not resurrect an old cached row the refetched page no longer has", () => {
    const old = outgoing("server-old", {
      status: "delivered",
      timestamp: "2026-12-20T08:00:00.000Z",
    });
    const cached = insertMessage(pages(null), old);
    const page = {
      messages: [outgoing("server-0", { status: "delivered" })],
      has_more: false,
      next_cursor: null,
    };
    const merged = preserveOptimisticOnPage(page, cached, Date.parse("2026-12-20T10:00:00.000Z"));
    expect(merged.messages.map((row) => row.id)).toEqual(["server-0"]);
  });

  it("keeps the optimistic glyph when a reaction echo differs only by VS16", () => {
    const local = outgoing("server-1", {
      reactions: [
        { emoji: "❤️", sender_id: "u1", timestamp: "2026-12-20T10:00:00.000Z" },
      ],
    });
    const echo = outgoing("server-1", {
      reactions: [
        { emoji: "❤", sender_id: "u1", timestamp: "2026-12-20T10:00:00.000Z" },
      ],
    });
    const updated = insertMessage(insertMessage(pages(null), local), echo);
    const rows = updated.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reactions[0]?.emoji).toBe("❤️");
  });

  it("does not duplicate a preserved row that the page already contains by id", () => {
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "pending",
      text: "mine",
      timestamp: "2026-12-20T10:00:00.000Z",
    });
    const cached = insertMessage(pages(null), saved);
    const page = {
      messages: [outgoing("server-1", { ...saved })],
      has_more: false,
      next_cursor: null,
    };
    const merged = preserveOptimisticOnPage(page, cached, Date.parse("2026-12-20T10:00:05.000Z"));
    expect(merged.messages).toHaveLength(1);
  });

  it("keeps the optimistic caption until the linked caption row arrives", () => {
    const mediaRef = { id: "media-1", kind: "image" } as BetaMessage["media"];
    const temp = outgoing("local:1:2", {
      client_id: "cid-cap",
      text: "sunset caption",
      pending_media_id: "media-1",
      kind: "image",
    });
    const mediaRow = (status: BetaMessage["status"]) =>
      outgoing("server-1", {
        client_id: "cid-cap",
        kind: "image",
        text: null,
        media: mediaRef,
        pending_media_id: null,
        status,
        raw_metadata: {
          media_group_id: "group-1",
          media_group_role: "media",
        },
      });
    // WS echo arrives first and reconciles the optimistic row by client_id.
    let data = insertMessage(pages(null), temp);
    data = insertMessage(data, mediaRow("pending"));
    let rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text).toBe("sunset caption");
    expect(rows[0]!.id).toBe("server-1");
    // HTTP response (still text-less) must not drop the local caption.
    data = replaceOptimistic(data, temp.id, mediaRow("sent"));
    rows = data.pages.flatMap((page) => page.messages);
    expect(rows[0]!.text).toBe("sunset caption");
    expect(rows[0]!.status).toBe("sent");
    // The real caption row arrives and replaces the local residual text.
    const caption = outgoing("cap-1", {
      client_id: "caption:abc",
      kind: "text",
      text: "sunset caption",
      status: "sent",
      timestamp: "2026-12-20T10:00:00.001Z",
      raw_metadata: {
        media_group_id: "group-1",
        media_group_role: "caption",
        caption_of: "server-1",
      },
    });
    data = insertMessage(data, caption);
    rows = data.pages.flatMap((page) => page.messages);
    expect(rows.map((row) => row.id).sort()).toEqual(["cap-1", "server-1"]);
    const media = rows.find((row) => row.id === "server-1")!;
    expect(media.text).toBeNull();
    expect(rows.find((row) => row.id === "cap-1")!.text).toBe("sunset caption");
  });

  it("keeps the caption on a failed split media row so retry resends both", () => {
    const mediaRef = { id: "media-1", kind: "image" } as BetaMessage["media"];
    const temp = outgoing("local:1:2", {
      client_id: "cid-fail",
      text: "no caption row",
      pending_media_id: "media-1",
      kind: "image",
    });
    const failed = outgoing("server-fail", {
      client_id: "cid-fail",
      kind: "image",
      text: null,
      media: mediaRef,
      pending_media_id: null,
      status: "failed",
      raw_metadata: {
        media_group_id: "group-fail",
        media_group_role: "media",
        send_error: {
          code: "bridge_unavailable",
          message: "Instagram rejected the photo (HTTP 404).",
          at: "2026-12-20T10:00:00.000Z",
        },
      },
    });
    const data = replaceOptimistic(insertMessage(pages(null), temp), temp.id, failed);
    const rows = data.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("failed");
    expect(rows[0]!.text).toBe("no caption row");
    expect(rows[0]!.raw_metadata?.send_error?.code).toBe("bridge_unavailable");
  });
});

describe("duplicate reconciliation", () => {
  it("merges rows sharing client_id and prefers the saved sent row with media", () => {
    const local = outgoing("local:1:2", {
      client_id: "cid-1",
      status: "failed",
      text: "sunset caption",
      media: null,
      pending_media_id: "media-1",
      reply_to: "reply-1",
      pending_mentions: ["p1"],
      pending_mention_all: true,
      kind: "image",
      raw_metadata: {
        send_error: {
          code: "unconfirmed",
          message: "no send response from the bridge",
          at: "2026-12-20T10:00:01.000Z",
        },
      },
    });
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: null,
      media: { id: "media-1", kind: "image" } as BetaMessage["media"],
      remote_id: "wa-remote-1",
      kind: "image",
    });
    const rows = dedupeMessages([local, saved]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "server-1",
      client_id: "cid-1",
      status: "sent",
      media: { id: "media-1" },
      text: "sunset caption",
      reply_to: "reply-1",
      pending_mentions: ["p1"],
      pending_mention_all: true,
      remote_id: "wa-remote-1",
    });
    expect(rows[0]!.raw_metadata?.send_error).toBeUndefined();
  });

  it("preserves the hydrated reply preview across cache merge and duplicates", () => {
    const preview = {
      id: "target-1",
      direction: "incoming" as const,
      sender_id: "u2",
      sender_name: "Ada",
      kind: "text" as const,
      text: "earlier",
      media: null,
      deleted: false,
    };
    const local = outgoing("local:1:2", {
      client_id: "cid-reply",
      reply_to: "target-1",
      reply: preview,
    });
    const echo = outgoing("server-reply", {
      client_id: "cid-reply",
      status: "sent",
      reply_to: "target-1",
      reply: null,
    });
    const rows = dedupeMessages([local, echo]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reply).toMatchObject(preview);

    const merged = mergeMessages(
      pages(outgoing("server-reply", { reply_to: "target-1", reply: preview })),
      [
        outgoing("server-reply", {
          reply_to: "target-1",
          reply: null,
          text: "older echo",
        }),
      ],
    );
    expect(merged.pages[0]!.messages[0]!.reply).toMatchObject(preview);
  });

  it("merges duplicate rows sharing remote_id but keeps distinct server messages", () => {
    const first = outgoing("server-1", {
      client_id: null,
      status: "sent",
      remote_id: "wa-1",
      text: "hello",
    });
    const duplicate = outgoing("server-2", {
      client_id: null,
      status: "delivered",
      remote_id: "wa-1",
      text: "hello",
    });
    const merged = dedupeMessages([first, duplicate]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.status).toBe("delivered");
    expect(merged[0]!.remote_id).toBe("wa-1");

    // Old duplicate sends that reached WhatsApp twice have different remote ids
    // and no client_id: they are real server messages and must stay visible.
    const twoDelivered = dedupeMessages([
      first,
      outgoing("server-3", {
        client_id: null,
        status: "sent",
        remote_id: "wa-2",
        text: "hello",
      }),
    ]);
    expect(twoDelivered).toHaveLength(2);
  });

  it("normalizes duplicate historical rows across pages on load", () => {
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "failed",
      text: "hello",
    });
    const local = outgoing("local:1:2", {
      client_id: "cid-1",
      status: "sent",
      text: "hello",
    });
    const duplicateEcho = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "hello",
    });
    const data: MessagePages = {
      pages: [
        {
          messages: [saved, duplicateEcho],
          has_more: true,
          next_cursor: "cursor-1",
        },
        {
          messages: [local],
          has_more: false,
          next_cursor: null,
        },
      ],
      pageParams: [null, "cursor-1"],
    } as MessagePages;
    const normalized = dedupeMessagePages(data);
    const rows = normalized.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("server-1");
    expect(rows[0]!.status).toBe("sent");
  });

  it("dedupes identical rows arriving in a fetched page", () => {
    const first = outgoing("server-1", {
      client_id: "cid-1",
      status: "failed",
      text: "hello",
    });
    const second = outgoing("server-2", {
      client_id: "cid-1",
      status: "sent",
      text: "hello",
    });
    const page = {
      messages: [first, second],
      has_more: false,
      next_cursor: null,
    };
    const preserved = preserveOptimisticOnPage(page, undefined);
    expect(preserved.messages).toHaveLength(1);
    expect(preserved.messages[0]!.id).toBe("server-2");
    expect(preserved.messages[0]!.status).toBe("sent");
  });

  it("removes duplicate rows sharing client_id when a retry succeeds in place", () => {
    const failed = outgoing("server-1", {
      client_id: "cid-1",
      status: "failed",
      text: "hello",
    });
    const duplicate = outgoing("server-dup", {
      client_id: "cid-1",
      status: "failed",
      text: "hello",
    });
    const saved = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "hello",
      media: { id: "media-2", kind: "image" } as BetaMessage["media"],
    });
    const data = {
      pages: [
        {
          messages: [failed, duplicate],
          has_more: false,
          next_cursor: null,
        },
      ],
      pageParams: [null],
    } as MessagePages;
    const reconciled = replaceOptimistic(data, failed.id, saved);
    const rows = reconciled.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "server-1",
      client_id: "cid-1",
      status: "sent",
      media: { id: "media-2" },
    });
  });

  it("keeps a failed duplicate failed instead of hiding it as pending", () => {
    const pending = outgoing("server-pending", {
      client_id: "cid-1",
      status: "pending",
      text: "hello",
    });
    const failed = outgoing("server-failed", {
      client_id: "cid-1",
      status: "failed",
      text: "hello",
      raw_metadata: {
        send_error: {
          code: "unconfirmed",
          message: "no send response from the bridge",
          at: "2026-12-20T10:00:01.000Z",
        },
      },
    });
    const rows = dedupeMessages([pending, failed]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("failed");
    expect(rows[0]!.raw_metadata?.send_error?.code).toBe("unconfirmed");
  });

  it("keeps loser-only visible state when merging duplicate rows", () => {
    const winner = outgoing("server-1", {
      client_id: "cid-1",
      status: "sent",
      text: "hello",
      poll: null,
      starred: false,
    });
    const loser = outgoing("server-2", {
      client_id: "cid-1",
      status: "pending",
      text: "hello",
      poll: {
        id: "poll-1",
        question: "Q?",
        options: [],
        multiple: false,
        anonymous: false,
        expires_at: null,
        closed: false,
        native: false,
        counts_partial: false,
        votes: [],
        totals: [],
      },
      starred: true,
      edited_at: "2026-12-20T10:00:05.000Z",
      viewed_at: "2026-12-20T10:00:06.000Z",
      transcript: "hello transcript",
    });
    const rows = dedupeMessages([winner, loser]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("sent");
    expect(rows[0]!.poll?.id).toBe("poll-1");
    expect(rows[0]!.starred).toBe(true);
    expect(rows[0]!.edited_at).toBe("2026-12-20T10:00:05.000Z");
    expect(rows[0]!.viewed_at).toBe("2026-12-20T10:00:06.000Z");
    expect(rows[0]!.transcript).toBe("hello transcript");
  });

  it("patches a pending row by client_id after an echo swaps the id", () => {
    const data = pages(
      outgoing("server-new", {
        client_id: "cid-1",
        status: "pending",
        text: "hello",
      }),
    );
    const patched = patchMessageInPlace(
      data,
      { id: "server-old", client_id: "cid-1" },
      { status: "failed" },
    );
    expect(patched.pages[0]!.messages[0]!.id).toBe("server-new");
    expect(patched.pages[0]!.messages[0]!.status).toBe("failed");
  });

  it("restricts retry status patches so a sent duplicate is not downgraded", () => {
    const sent = outgoing("server-sent", {
      client_id: "cid-1",
      status: "sent",
      text: "hello",
    });
    const failed = outgoing("server-failed", {
      client_id: "cid-1",
      status: "failed",
      text: "hello",
    });
    const data = {
      pages: [
        {
          messages: [sent, failed],
          has_more: false,
          next_cursor: null,
        },
      ],
      pageParams: [null],
    } as MessagePages;
    const patched = patchMessageInPlace(
      data,
      { id: failed.id, client_id: "cid-1" },
      { status: "pending" },
      ["failed", "pending"],
    );
    const rows = patched.pages[0]!.messages;
    expect(rows.find((row) => row.id === "server-sent")?.status).toBe("sent");
    expect(rows.find((row) => row.id === "server-failed")?.status).toBe(
      "pending",
    );
  });

  it("merges duplicate linked media rows by media group but keeps caption linked", () => {
    const firstMedia = outgoing("server-m1", {
      client_id: "cid-media",
      kind: "image",
      text: null,
      media: { id: "media-1", kind: "image" } as BetaMessage["media"],
      status: "failed",
      raw_metadata: {
        media_group_id: "group-1",
        media_group_role: "media",
      },
    });
    const duplicateMedia = outgoing("server-m2", {
      client_id: "other-cid",
      kind: "image",
      text: null,
      media: { id: "media-1", kind: "image" } as BetaMessage["media"],
      status: "sent",
      raw_metadata: {
        media_group_id: "group-1",
        media_group_role: "media",
      },
    });
    const caption = outgoing("server-cap", {
      client_id: "caption:abc",
      kind: "text",
      text: "caption",
      media: null,
      status: "sent",
      raw_metadata: {
        media_group_id: "group-1",
        media_group_role: "caption",
        caption_of: "server-m1",
      },
    });
    const rows = dedupeMessages([firstMedia, duplicateMedia, caption]);
    expect(rows.map((row) => row.id).sort()).toEqual([
      "server-cap",
      "server-m2",
    ]);
    expect(rows.find((row) => row.id === "server-m2")?.status).toBe("sent");
    const inserted = insertMessage(
      insertMessage(pages(null), firstMedia),
      duplicateMedia,
    );
    const insertedRows = inserted.pages.flatMap((page) => page.messages);
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]!.status).toBe("sent");
  });

  it("reconciles an echo with the same remote_id instead of appending", () => {
    const data = insertMessage(
      pages(null),
      outgoing("server-1", {
        client_id: null,
        status: "pending",
        remote_id: "wa-1",
        text: "hello",
      }),
    );
    const next = insertMessage(
      data,
      outgoing("server-2", {
        client_id: null,
        status: "sent",
        remote_id: "wa-1",
        text: "hello",
      }),
    );
    const rows = next.pages.flatMap((page) => page.messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("sent");
  });
});
