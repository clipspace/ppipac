import { describe, expect, it } from "vitest";

import {
  DOCK_CAPSULE,
  SPOT,
  dockCapsuleBottomOffset,
  dockItemForRoute,
  dockItemsForPrefs,
  dockSegments,
  dockUnreadCount,
  findClipPalChatId,
  isClipPalChat,
  splitAlpha,
  spotGlyphCap,
  spotHit,
  spotIconAt,
  spotPillAt,
  spotSlot,
  unreadBadgeLabel,
  withAlpha,
} from "./app-dock";

const CLIP_PAL = "chat-clip-pal";

function row(chat: {
  id?: string;
  title?: string;
  source?: string;
  kind?: string;
}) {
  return { chat };
}

describe("dockSegments", () => {
  it("splits a pathname and drops the empty pieces", () => {
    expect(dockSegments("/")).toEqual([]);
    expect(dockSegments("/settings/appearance")).toEqual([
      "settings",
      "appearance",
    ]);
  });
});

describe("dockItemForRoute", () => {
  it("marks the inbox at the root", () => {
    expect(dockItemForRoute(dockSegments("/"))).toBe("messages");
    expect(dockItemForRoute(["(app)", "index"])).toBe("messages");
  });

  it("marks settings, including its sections", () => {
    expect(dockItemForRoute(["settings"])).toBe("settings");
    expect(dockItemForRoute(["settings", "appearance"])).toBe("settings");
  });

  it("marks the accounts screen", () => {
    expect(dockItemForRoute(["accounts"])).toBe("account");
  });

  it("marks the experimental mixed feed only, not the legacy Instagram view", () => {
    expect(dockItemForRoute(["experimental", "feed"])).toBe("experimental");
    expect(dockItemForRoute(["experimental", "instagram"])).toBeNull();
  });

  it("shows the experimental dock item only while its toggle is on", () => {
    expect(dockItemsForPrefs(false)).toEqual([
      "messages",
      "clipPal",
      "settings",
      "account",
    ]);
    expect(dockItemsForPrefs(true)).toEqual([
      "messages",
      "experimental",
      "clipPal",
      "settings",
      "account",
    ]);
  });

  it("marks clip pal only while its conversation is open", () => {
    expect(
      dockItemForRoute(["chat", CLIP_PAL], { clipPalChatId: CLIP_PAL }),
    ).toBe("clipPal");
    expect(
      dockItemForRoute(["chat", "another-chat"], { clipPalChatId: CLIP_PAL }),
    ).toBeNull();
    // The id is not known yet: the dock stays hidden rather than guessing.
    expect(dockItemForRoute(["chat", CLIP_PAL])).toBeNull();
  });

  it("hides on modals and on the other stack screens", () => {
    for (const path of [
      ["assistant"],
      ["connect"],
      ["picker"],
      ["saved"],
      ["rules"],
      ["search"],
      ["scheduled"],
      ["reminders"],
      ["share"],
    ]) {
      expect(dockItemForRoute(path)).toBeNull();
    }
  });
});

describe("isClipPalChat", () => {
  it("accepts the local direct room titled clip pal", () => {
    expect(
      isClipPalChat({ title: " clip pal ", source: "local", kind: "direct" }),
    ).toBe(true);
    expect(isClipPalChat({ title: "CLIP PAL", source: "local" })).toBe(true);
  });

  it("rejects other chats that share the title", () => {
    expect(isClipPalChat({ title: "clip pal", source: "whatsapp" })).toBe(false);
    expect(
      isClipPalChat({ title: "clip pal", source: "local", kind: "group" }),
    ).toBe(false);
    expect(isClipPalChat(null)).toBe(false);
  });
});

describe("findClipPalChatId", () => {
  it("finds the clip pal row in the inbox cache", () => {
    expect(
      findClipPalChatId([
        row({ id: "wa", title: "Anna", source: "whatsapp" }),
        row({ id: CLIP_PAL, title: "clip pal", source: "local", kind: "direct" }),
      ]),
    ).toBe(CLIP_PAL);
  });

  it("ignores a chat on another network with the same title", () => {
    expect(
      findClipPalChatId([
        row({ id: "wa", title: "clip pal", source: "whatsapp" }),
      ]),
    ).toBeNull();
  });

  it("returns null before the inbox has loaded", () => {
    expect(findClipPalChatId(undefined)).toBeNull();
    expect(findClipPalChatId([])).toBeNull();
  });
});

describe("spot geometry", () => {
  // Four tabs: An icon+label width each, in order.
  const W = 354;
  const pills = [66, 132, 72, 78];

  it("splits the remaining row evenly among the collapsed slots", () => {
    // (354 - 132) / 3 = 74
    expect(spotSlot(W, pills, 1)).toBe(74);
    expect(spotSlot(W, pills, 0)).toBe(96);
    // A single tab owns the whole row; a pill wider than the row yields 0.
    expect(spotSlot(W, [100], 0)).toBe(0);
    expect(spotSlot(50, [100, 100], 0)).toBe(0);
  });

  it("places the expanded icon at the lead of its pill and others in equal slots", () => {
    // Tab 1 expanded with pill 132; collapsed slots are 74 wide.
    expect(spotIconAt(W, pills, 1, 0)).toBe(37);
    expect(spotIconAt(W, pills, 1, 1)).toBe(74 + SPOT.pad + SPOT.icon / 2);
    expect(spotIconAt(W, pills, 1, 2)).toBe(74 + 132 + 0.5 * 74);
    expect(spotIconAt(W, pills, 1, 3)).toBe(74 + 132 + 1.5 * 74);
  });

  it("blends icon positions between neighbouring settled layouts", () => {
    // Tab 0 expanded: tab 2 is at 66 + 1.5 * 96 = 210.
    expect(spotIconAt(W, pills, 0, 2)).toBe(210);
    // Half-way to tab 1 expanded (tab 2 at 243): 210 + (243 - 210) / 2.
    expect(spotIconAt(W, pills, 0.5, 2)).toBe(226.5);
  });

  it("moves and resizes the pill with the fractional focus", () => {
    expect(spotPillAt(W, pills, 1)).toEqual({ left: 74, width: 132 });
    expect(spotPillAt(W, pills, 0)).toEqual({ left: 0, width: 66 });
    expect(spotPillAt(W, pills, 0.5)).toEqual({ left: 37, width: 99 });
  });

  it("hit-tests the whole expanded pill and the shrunken slots", () => {
    // Tab 1 expanded: pill spans [74, 206]; slots are 74 wide.
    expect(spotHit(W, pills, 1, 0)).toBe(0);
    expect(spotHit(W, pills, 1, 100)).toBe(1);
    expect(spotHit(W, pills, 1, 220)).toBe(2);
    expect(spotHit(W, pills, 1, 300)).toBe(3);
    expect(spotHit(W, pills, 1, W)).toBe(3);
    // Tab 0 expanded: its pill is [0, 66], slots after it are 96 wide.
    expect(spotHit(W, pills, 0, 50)).toBe(0);
    expect(spotHit(W, pills, 0, 80)).toBe(1);
    expect(spotHit(W, pills, 0, 150)).toBe(1);
    expect(spotHit(W, pills, 0, 180)).toBe(2);
    expect(spotHit(W, pills, 0, 300)).toBe(3);
    expect(spotHit(W, [], 0, 10)).toBe(-1);
  });

  it("caps the expanded glyph so every other tab keeps a 44 pt slot", () => {
    expect(spotGlyphCap(W, 4)).toBe(W - 3 * SPOT.minSlot);
    expect(spotGlyphCap(150, 4)).toBe(SPOT.minSlot);
    expect(spotGlyphCap(0, 4)).toBeUndefined();
  });
});

describe("dockCapsuleBottomOffset", () => {
  it("hugs the safe-area inset and keeps an 8 pt minimum gap", () => {
    expect(dockCapsuleBottomOffset(0)).toBe(DOCK_CAPSULE.gapBottom);
    expect(dockCapsuleBottomOffset(34)).toBe(34);
    expect(DOCK_CAPSULE.height).toBe(SPOT.height + 12);
  });

  it("never goes negative and honours a custom geometry", () => {
    expect(dockCapsuleBottomOffset(-10)).toBe(DOCK_CAPSULE.gapBottom);
    expect(dockCapsuleBottomOffset(Number.NaN)).toBe(DOCK_CAPSULE.gapBottom);
    expect(
      dockCapsuleBottomOffset(4, { insetX: 12, gapBottom: 6, height: 56 }),
    ).toBe(6);
  });
});

describe("splitAlpha", () => {
  it("splits an 8-digit hex into an opaque base and alpha", () => {
    const split = splitAlpha("#D9A44126");
    expect(split.solid).toBe("#D9A441");
    expect(split.alpha).toBeCloseTo(0.15, 2);
  });

  it("splits rgba and leaves opaque tokens whole", () => {
    expect(splitAlpha("rgba(10,20,30,0.4)")).toEqual({
      solid: "rgb(10,20,30)",
      alpha: 0.4,
    });
    expect(splitAlpha("#123456")).toEqual({ solid: "#123456", alpha: 1 });
  });
});

describe("dockUnreadCount", () => {
  const nowMs = Date.parse("2026-06-01T12:00:00.000Z");

  it("counts chats with a positive unread counter", () => {
    expect(
      dockUnreadCount(
        [
          { chat: { unread_count: 3 } },
          { chat: { unread_count: 0 } },
          { chat: { unread_count: 2 } },
        ],
        { nowMs },
      ),
    ).toBe(2);
  });

  it("skips archived chats", () => {
    expect(
      dockUnreadCount(
        [
          { chat: { unread_count: 3 } },
          { chat: { unread_count: 4, archived: true } },
          { chat: { unread_count: 2, archived: false } },
        ],
        { nowMs },
      ),
    ).toBe(2);
  });

  it("skips muted chats even while they have unread messages", () => {
    expect(
      dockUnreadCount(
        [
          { chat: { unread_count: 3 } },
          { chat: { unread_count: 4, muted: true } },
          { chat: { unread_count: 2, muted: false } },
        ],
        { nowMs },
      ),
    ).toBe(2);
  });

  it("skips a running snooze and counts the chat once it runs out", () => {
    const rows = [
      { chat: { unread_count: 4, snoozed_until: "2026-06-01T13:00:00.000Z" } },
      { chat: { unread_count: 2, snoozed_until: "2026-06-01T11:00:00.000Z" } },
    ];
    expect(dockUnreadCount(rows, { nowMs })).toBe(1);
    expect(
      dockUnreadCount(rows, { nowMs: Date.parse("2026-06-01T14:00:00.000Z") }),
    ).toBe(2);
  });

  it("hides the badge while Messages is the active item", () => {
    const rows = [{ chat: { unread_count: 3 } }];
    expect(dockUnreadCount(rows, { nowMs, activeItem: "messages" })).toBe(0);
    expect(dockUnreadCount(rows, { nowMs, activeItem: "settings" })).toBe(1);
    expect(dockUnreadCount(rows, { nowMs, activeItem: null })).toBe(1);
  });

  it("treats a missing counter or a missing cache as zero", () => {
    expect(
      dockUnreadCount([{ chat: {} }, { chat: { unread_count: null } }], {
        nowMs,
      }),
    ).toBe(0);
    expect(dockUnreadCount(undefined, { nowMs })).toBe(0);
    expect(dockUnreadCount([], { nowMs })).toBe(0);
  });
});

describe("unreadBadgeLabel", () => {
  it("hides at zero and caps at 99+", () => {
    expect(unreadBadgeLabel(0)).toBeNull();
    expect(unreadBadgeLabel(-1)).toBeNull();
    expect(unreadBadgeLabel(1)).toBe("1");
    expect(unreadBadgeLabel(99)).toBe("99");
    expect(unreadBadgeLabel(100)).toBe("99+");
  });
});

describe("withAlpha", () => {
  it("appends the alpha channel as hex", () => {
    expect(withAlpha("#141312", 1)).toBe("#141312FF");
    expect(withAlpha("#141312", 0)).toBe("#14131200");
    expect(withAlpha("141312", 0.5)).toBe("#14131280");
  });

  it("clamps and replaces an existing alpha", () => {
    expect(withAlpha("#FFFFFF14", 1)).toBe("#FFFFFF" + "FF");
    expect(withAlpha("#FFFFFF", 2)).toBe("#FFFFFFFF");
    expect(withAlpha("#FFFFFF", -1)).toBe("#FFFFFF00");
  });

  it("leaves a non-hex token untouched", () => {
    expect(withAlpha("transparent", 0.5)).toBe("transparent");
    expect(withAlpha("rgba(0,0,0,0.4)", 0.5)).toBe("rgba(0,0,0,0.4)");
  });
});
