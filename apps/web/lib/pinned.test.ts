import { describe, expect, it } from "vitest";
import type { PinnedMessageSummary } from "@ppipac/contracts";

import {
  activePinnedMessages,
  cyclePinIndex,
  isMessagePinnedAt,
} from "@/lib/pinned";

const NOW = Date.parse("2026-12-26T12:00:00Z");

function pin(
  id: string,
  overrides: Partial<PinnedMessageSummary> = {},
): PinnedMessageSummary {
  return {
    id,
    sender_id: "alice",
    sender_name: "Alice",
    snippet: `Message ${id}`,
    kind: "text",
    pinned_at: "2026-12-26T11:00:00Z",
    pinned_until: "2026-12-26T13:00:00Z",
    pinned_by: "me",
    ...overrides,
  };
}

describe("activePinnedMessages", () => {
  it("drops expired pins and keeps pins with no expiry", () => {
    const pins = [
      pin("active"),
      pin("expired", { pinned_until: "2026-12-26T11:59:00Z" }),
      pin("forever", { pinned_until: null }),
      pin("invalid", { pinned_until: "not-a-date" }),
    ];
    expect(activePinnedMessages(pins, NOW).map((item) => item.id)).toEqual([
      "active",
      "forever",
    ]);
  });

  it("keeps at most three newest pins and tolerates missing lists", () => {
    const pins = ["a", "b", "c", "d"].map((id) => pin(id));
    expect(activePinnedMessages(pins, NOW).map((item) => item.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(activePinnedMessages(undefined, NOW)).toEqual([]);
    expect(activePinnedMessages([], NOW)).toEqual([]);
  });

  it("treats the exact expiry instant as inactive", () => {
    const atExpiry = pin("edge", {
      pinned_until: "2026-12-26T12:00:00Z",
    });
    expect(activePinnedMessages([atExpiry], NOW)).toEqual([]);
  });

  it("sorts unsorted pins newest-first before applying the three-pin cap", () => {
    const pins = [
      pin("old", { pinned_at: "2026-12-26T09:00:00Z" }),
      pin("newest", { pinned_at: "2026-12-26T11:30:00Z" }),
      pin("middle", { pinned_at: "2026-12-26T10:30:00Z" }),
      pin("also-old", { pinned_at: "2026-12-26T09:30:00Z" }),
    ];
    expect(activePinnedMessages(pins, NOW).map((item) => item.id)).toEqual([
      "newest",
      "middle",
      "also-old",
    ]);
  });

  it("drops malformed pin rows with no id", () => {
    const pins = [
      { ...pin("valid"), id: "" },
      pin("kept"),
    ];
    expect(activePinnedMessages(pins, NOW).map((item) => item.id)).toEqual([
      "kept",
    ]);
  });
});

describe("cyclePinIndex", () => {
  it("wraps in both directions", () => {
    expect(cyclePinIndex(0, 3, 1)).toBe(1);
    expect(cyclePinIndex(2, 3, 1)).toBe(0);
    expect(cyclePinIndex(0, 3, -1)).toBe(2);
    expect(cyclePinIndex(1, 3, -1)).toBe(0);
    expect(cyclePinIndex(0, 0, 1)).toBe(0);
  });
});

describe("isMessagePinnedAt", () => {
  it("checks pinned_at and pinned_until", () => {
    expect(isMessagePinnedAt({ pinned_at: null, pinned_until: null }, NOW)).toBe(
      false,
    );
    expect(
      isMessagePinnedAt(
        {
          pinned_at: "2026-12-26T11:00:00Z",
          pinned_until: "2026-12-26T13:00:00Z",
        },
        NOW,
      ),
    ).toBe(true);
    expect(
      isMessagePinnedAt(
        {
          pinned_at: "2026-12-26T10:00:00Z",
          pinned_until: "2026-12-26T11:00:00Z",
        },
        NOW,
      ),
    ).toBe(false);
    expect(
      isMessagePinnedAt(
        { pinned_at: "2026-12-26T10:00:00Z", pinned_until: null },
        NOW,
      ),
    ).toBe(true);
    expect(
      isMessagePinnedAt(
        {
          pinned_at: "2026-12-26T11:00:00Z",
          pinned_until: "2026-12-26T13:00:00Z",
          deleted: true,
        },
        NOW,
      ),
    ).toBe(false);
    expect(
      isMessagePinnedAt({ pinned_at: "", pinned_until: null }, NOW),
    ).toBe(false);
  });
});
