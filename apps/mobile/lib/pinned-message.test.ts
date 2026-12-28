import { ApiError } from "@ppipac/client-core";
import { describe, expect, it } from "vitest";

import { translateCurrent } from "./i18n/locales";
import {
  activePins,
  DEFAULT_PIN_DURATION_SECONDS,
  PIN_DURATION_24H,
  PIN_DURATION_30D,
  PIN_DURATION_7D,
  PIN_DURATION_OPTIONS,
  canPinMessage,
  clampPinIndex,
  isMessagePinned,
  isPinActive,
  pinAuthorName,
  pinErrorMessage,
  pinSnippet,
  pinnedSummaryForMessage,
  pinsAfterMessageUpdate,
  removePinnedSummary,
  stepPinIndex,
  upsertPinnedSummary,
} from "./pinned-message";
import type { BetaMessage, Capabilities } from "./types";

const NOW = Date.parse("2026-12-26T12:00:00Z");

function caps(overrides: Partial<Capabilities> = {}): Capabilities {
  return {
    text: true,
    media: true,
    attachments: true,
    reactions: true,
    replies: true,
    threads: true,
    edits: true,
    deletes: true,
    native_polls: true,
    local_polls: true,
    read_receipts: true,
    typing: true,
    presence: true,
    voice: true,
    stickers: true,
    mentions: true,
    private_reply: true,
    pin: true,
    ...overrides,
  };
}

function message(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "u1",
    sender_name: "Ada",
    direction: "incoming",
    kind: "text",
    text: "hello world",
    media: null,
    mentions: [],
    timestamp: "2026-12-20T10:00:00Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    pinned_at: null,
    pinned_until: null,
    pinned_by: null,
    ...overrides,
  } as BetaMessage;
}

function pin(
  id: string,
  pinnedAt: string,
  pinnedUntil: string | null = null,
  snippet: string | null = id,
) {
  return {
    id,
    sender_id: "u1",
    sender_name: "Ada",
    snippet,
    kind: "text" as const,
    pinned_at: pinnedAt,
    pinned_until: pinnedUntil,
    pinned_by: "u1",
  };
}

describe("pin duration options", () => {
  it("offers 24h, 7d and 30d with 7 days as the default", () => {
    expect(DEFAULT_PIN_DURATION_SECONDS).toBe(PIN_DURATION_7D);
    expect(PIN_DURATION_OPTIONS.map((option) => option.seconds)).toEqual([
      PIN_DURATION_24H,
      PIN_DURATION_7D,
      PIN_DURATION_30D,
    ]);
    expect(PIN_DURATION_OPTIONS.map((option) => option.id)).toEqual([
      "24h",
      "7d",
      "30d",
    ]);
  });
});

describe("pin eligibility", () => {
  it("allows incoming and outgoing live messages when the source can pin", () => {
    expect(canPinMessage(caps(), message({ direction: "incoming" }))).toBe(true);
    expect(canPinMessage(caps(), message({ direction: "outgoing" }))).toBe(true);
  });

  it("requires the capability and rejects deleted, system, failed and optimistic rows", () => {
    expect(canPinMessage(caps({ pin: false }), message())).toBe(false);
    expect(canPinMessage(null, message())).toBe(false);
    expect(canPinMessage(caps(), message({ deleted: true }))).toBe(false);
    expect(canPinMessage(caps(), message({ kind: "system" }))).toBe(false);
    expect(canPinMessage(caps(), message({ status: "failed" }))).toBe(false);
    expect(canPinMessage(caps(), message({ id: "local:temp" }))).toBe(false);
  });

  it("treats an expired pin as unpinned and an open pin as active", () => {
    expect(isPinActive(null, NOW)).toBe(true);
    expect(isPinActive("2026-12-26T12:00:01Z", NOW)).toBe(true);
    expect(isPinActive("2026-12-26T12:00:00Z", NOW)).toBe(false);
    expect(isPinActive("not-a-date", NOW)).toBe(true);
    expect(
      isMessagePinned(
        { pinned_at: "2026-12-20T10:00:00Z", pinned_until: "2026-12-21T10:00:00Z" },
        NOW,
      ),
    ).toBe(false);
    expect(isMessagePinned({ pinned_at: null, pinned_until: null }, NOW)).toBe(
      false,
    );
    expect(
      isMessagePinned(
        {
          pinned_at: "2026-12-20T10:00:00Z",
          pinned_until: null,
          deleted: true,
        },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("active pinned banner list", () => {
  it("filters expired pins, sorts newest pin first and keeps at most three", () => {
    const list = [
      pin("old", "2026-12-20T10:00:00Z", "2026-12-21T10:00:00Z"),
      pin("a", "2026-12-22T10:00:00Z"),
      pin("d", "2026-12-25T10:00:00Z", "2026-12-26T12:00:01Z"),
      pin("b", "2026-12-24T10:00:00Z", null),
      pin("c", "2026-12-23T10:00:00Z", "2026-12-27T10:00:00Z"),
    ];
    expect(activePins(list, NOW).map((item) => item.id)).toEqual([
      "d",
      "b",
      "c",
    ]);
    expect(activePins(null, NOW)).toEqual([]);
  });

  it("cycles through the pins with wrap-around and clamps a stale index", () => {
    expect(stepPinIndex(0, 3, 1)).toBe(1);
    expect(stepPinIndex(2, 3, 1)).toBe(0);
    expect(stepPinIndex(0, 3, -1)).toBe(2);
    expect(stepPinIndex(1, 3, -1)).toBe(0);
    expect(stepPinIndex(5, 0, 1)).toBe(0);
    expect(clampPinIndex(9, 3)).toBe(2);
    expect(clampPinIndex(-4, 3)).toBe(0);
    expect(clampPinIndex(1, 0)).toBe(0);
  });

  it("resolves the author with self, participant, stored, phone and direct fallbacks", () => {
    const names = new Map([["u1", "Anna"]]);
    const phones = new Map([["u1", "+420 606 000 000"]]);
    expect(
      pinAuthorName(
        { sender_id: "me", sender_name: "Me" },
        { chatTitle: "Group", direct: false, selfId: "me" },
      ),
    ).toBe(translateCurrent("chat.you"));
    expect(
      pinAuthorName(
        { sender_id: "u1", sender_name: "Push" },
        { chatTitle: "Group", direct: false, names },
      ),
    ).toBe("Anna");
    expect(
      pinAuthorName(
        { sender_id: "u2", sender_name: "Push" },
        { chatTitle: "Group", direct: false },
      ),
    ).toBe("Push");
    expect(
      pinAuthorName(
        { sender_id: "u2", sender_name: "Group" },
        { chatTitle: "Group", direct: false },
      ),
    ).toBe(translateCurrent("beta.unknownMember"));
    expect(
      pinAuthorName(
        { sender_id: "u1", sender_name: null },
        { chatTitle: "Group", direct: false, phones },
      ),
    ).toBe("+420 606 000 000");
    expect(
      pinAuthorName(
        { sender_id: "u9", sender_name: "" },
        { chatTitle: "Alice", direct: true },
      ),
    ).toBe("Alice");
  });

  it("rejects masked placeholders in stored, lookup and direct titles", () => {
    expect(
      pinAuthorName(
        {
          sender_id: "247570538430587@lid",
          sender_name: "+420∙∙∙∙∙∙∙66",
        },
        {
          chatTitle: "Group",
          direct: false,
          names: new Map([["247570538430587@lid", "+420∙∙∙∙∙∙∙66"]]),
        },
      ),
    ).toBe(translateCurrent("beta.unknownMember"));
    expect(
      pinAuthorName(
        { sender_id: "247570538430587@lid", sender_name: "+420∙∙∙∙∙∙∙66" },
        { chatTitle: "+420∙∙∙∙∙∙∙66", direct: true },
      ),
    ).toBe(translateCurrent("beta.unknownMember"));
  });

  it("falls back to neutral copy when the snippet is missing", () => {
    expect(pinSnippet({ snippet: "  hi  " })).toBe("hi");
    expect(pinSnippet({ snippet: null })).toBe(
      translateCurrent("format.messageFallback"),
    );
    expect(pinSnippet(null)).toBe(translateCurrent("format.messageFallback"));
  });
});

describe("optimistic pin summaries", () => {
  it("builds a summary from a message and truncates long snippets", () => {
    const long = message({ text: "x".repeat(150), pinned_at: "2026-12-26T10:00:00Z", pinned_until: "2027-01-02T10:00:00Z" });
    const summary = pinnedSummaryForMessage(long, NOW);
    expect(summary.id).toBe("m1");
    expect(summary.sender_id).toBe("u1");
    expect(summary.sender_name).toBe("Ada");
    expect(summary.kind).toBe("text");
    expect(summary.pinned_at).toBe("2026-12-26T10:00:00Z");
    expect(summary.pinned_until).toBe("2027-01-02T10:00:00Z");
    expect(summary.snippet?.endsWith("…")).toBe(true);
    expect(summary.snippet?.length).toBe(121);
  });

  it("upserts newest-first with the three-pin cap and replaces a re-pin", () => {
    const base = [
      pin("a", "2026-12-24T10:00:00Z"),
      pin("b", "2026-12-23T10:00:00Z"),
      pin("c", "2026-12-22T10:00:00Z"),
    ];
    const next = upsertPinnedSummary(base, pin("d", "2026-12-26T10:00:00Z"), NOW);
    expect(next.map((item) => item.id)).toEqual(["d", "a", "b"]);
    const repinned = upsertPinnedSummary(
      base,
      pin("b", "2026-12-26T11:00:00Z"),
      NOW,
    );
    expect(repinned.map((item) => item.id)).toEqual(["b", "a", "c"]);
    expect(removePinnedSummary(next, "a").map((item) => item.id)).toEqual([
      "d",
      "b",
    ]);
  });

  it("removes a deleted message's pin and keeps other updates pinned", () => {
    const list = [
      pin("m1", "2026-12-26T10:00:00Z", "2027-01-02T10:00:00Z"),
      pin("a", "2026-12-24T10:00:00Z"),
    ];
    const deleted = message({
      deleted: true,
      pinned_at: "2026-12-26T10:00:00Z",
      pinned_until: "2027-01-02T10:00:00Z",
      pinned_by: "u1",
    });
    expect(
      pinsAfterMessageUpdate(list, deleted, NOW)?.map((item) => item.id),
    ).toEqual(["a"]);
    // A later non-deleted update (for example an edit) keeps the pin present.
    const edited = message({
      text: "edited text",
      pinned_at: "2026-12-26T10:00:00Z",
      pinned_until: "2027-01-02T10:00:00Z",
      pinned_by: "u1",
    });
    const kept = pinsAfterMessageUpdate(list, edited, NOW);
    expect(kept?.some((item) => item.id === "m1")).toBe(true);
    expect(kept?.find((item) => item.id === "m1")?.snippet).toBe("edited text");
    // A deleted row that was never pinned keeps the list reference.
    const otherDeleted = message({
      id: "other",
      deleted: true,
      pinned_at: "2026-12-26T10:00:00Z",
    });
    expect(pinsAfterMessageUpdate(list, otherDeleted, NOW)).toBe(list);
  });

  it("applies message.updated pin changes and keeps the reference when unchanged", () => {
    const list = [pin("a", "2026-12-24T10:00:00Z")];
    const pinned = message({
      pinned_at: "2026-12-26T10:00:00Z",
      pinned_until: "2027-01-02T10:00:00Z",
      pinned_by: "u1",
    });
    const added = pinsAfterMessageUpdate(list, pinned, NOW);
    expect(added?.map((item) => item.id)).toEqual(["m1", "a"]);
    const same = pinsAfterMessageUpdate(added, pinned, NOW);
    expect(same).toBe(added);
    const unpinned = message({ pinned_at: null, pinned_until: null, pinned_by: null });
    expect(pinsAfterMessageUpdate(added, unpinned, NOW)?.map((item) => item.id)).toEqual([
      "a",
    ]);
    // A message that was never pinned does not replace the list reference.
    const untouched = pinsAfterMessageUpdate(list, message({ id: "other" }), NOW);
    expect(untouched).toBe(list);
  });
});

describe("pin error copy", () => {
  it("maps pin_limit, forbidden/pin_failed and unsupported_capability", () => {
    expect(pinErrorMessage(new ApiError(409, "pin_limit", "raw"))).toBe(
      translateCurrent("chat.pinLimit"),
    );
    expect(pinErrorMessage(new ApiError(403, "forbidden", "raw"))).toBe(
      translateCurrent("chat.pinForbidden"),
    );
    expect(pinErrorMessage(new ApiError(403, "pin_failed", "raw"))).toBe(
      translateCurrent("chat.pinForbidden"),
    );
    expect(
      pinErrorMessage(new ApiError(409, "unsupported_capability", "raw")),
    ).toBe(translateCurrent("chat.pinUnsupported"));
    expect(pinErrorMessage(new ApiError(400, "bad_request", "raw"))).toBe(
      translateCurrent("chat.pinBadRequest"),
    );
    expect(pinErrorMessage(new ApiError(404, "not_found", "raw"))).toBe(
      translateCurrent("chat.pinGone"),
    );
  });

  it("keeps offline/transport copy and uses the action fallback", () => {
    expect(pinErrorMessage(new Error("You're offline."))).toBe(
      "You're offline.",
    );
    expect(pinErrorMessage(new ApiError(0, "timeout", "t"))).toBe(
      translateCurrent("err.timeout"),
    );
    expect(pinErrorMessage(new ApiError(500, "internal", "raw"))).toBe(
      translateCurrent("chat.pinFailed"),
    );
    expect(
      pinErrorMessage(new ApiError(500, "internal", "raw"), "chat.pinUnpinFailed"),
    ).toBe(translateCurrent("chat.pinUnpinFailed"));
  });
});
