import { describe, expect, it } from "vitest";

import {
  DOCK_CAPSULE,
  dockCapsuleBottomOffset,
  dockIndicatorGeometry,
  dockItemForRoute,
  dockSegments,
  dockUnreadCount,
  findClipPalChatId,
  isClipPalChat,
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

describe("dockIndicatorGeometry", () => {
  const cells = [
    { x: 0, width: 90 },
    { x: 90, width: 90 },
    { x: 180, width: 90 },
    { x: 270, width: 90 },
  ];

  it("centres the pill in the active cell", () => {
    expect(dockIndicatorGeometry(cells, 1, 70)).toEqual({
      x: 100,
      width: 70,
      visible: true,
    });
  });

  it("moves with the index and keeps the pill width", () => {
    expect(dockIndicatorGeometry(cells, 3, 70)).toEqual({
      x: 280,
      width: 70,
      visible: true,
    });
  });

  it("clamps a pill wider than its cell", () => {
    expect(dockIndicatorGeometry(cells, 0, 120)).toEqual({
      x: 4,
      width: 82,
      visible: true,
    });
  });

  it("stays hidden until the cell and the pill are measured", () => {
    expect(dockIndicatorGeometry([], 0, 70).visible).toBe(false);
    expect(dockIndicatorGeometry([undefined, cells[1]], 0, 70).visible).toBe(
      false,
    );
    expect(dockIndicatorGeometry(cells, 0, 0).visible).toBe(false);
    expect(dockIndicatorGeometry(cells, -1, 70).visible).toBe(false);
    expect(dockIndicatorGeometry(cells, 4, 70).visible).toBe(false);
    expect(dockIndicatorGeometry([{ x: 0, width: 0 }], 0, 70).visible).toBe(
      false,
    );
  });
});

describe("dockCapsuleBottomOffset", () => {
  it("places the capsule above the safe area with a small gap", () => {
    expect(dockCapsuleBottomOffset(0)).toBe(DOCK_CAPSULE.gapBottom);
    expect(dockCapsuleBottomOffset(34)).toBe(34 + DOCK_CAPSULE.gapBottom);
  });

  it("never goes negative and honours a custom geometry", () => {
    expect(dockCapsuleBottomOffset(-10)).toBe(DOCK_CAPSULE.gapBottom);
    expect(
      dockCapsuleBottomOffset(20, { insetX: 12, gapBottom: 6, height: 56 }),
    ).toBe(26);
  });
});

describe("dockUnreadCount", () => {
  const nowMs = Date.parse("2026-06-01T12:00:00.000Z");

  it("sums the positive unread counters", () => {
    expect(
      dockUnreadCount(
        [
          { chat: { unread_count: 3 } },
          { chat: { unread_count: 0 } },
          { chat: { unread_count: 2 } },
        ],
        { nowMs },
      ),
    ).toBe(5);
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
    ).toBe(5);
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
    ).toBe(5);
  });

  it("skips a running snooze and counts the chat once it runs out", () => {
    const rows = [
      { chat: { unread_count: 4, snoozed_until: "2026-06-01T13:00:00.000Z" } },
      { chat: { unread_count: 2, snoozed_until: "2026-06-01T11:00:00.000Z" } },
    ];
    expect(dockUnreadCount(rows, { nowMs })).toBe(2);
    expect(
      dockUnreadCount(rows, { nowMs: Date.parse("2026-06-01T14:00:00.000Z") }),
    ).toBe(6);
  });

  it("hides the badge while Messages is the active item", () => {
    const rows = [{ chat: { unread_count: 3 } }];
    expect(dockUnreadCount(rows, { nowMs, activeItem: "messages" })).toBe(0);
    expect(dockUnreadCount(rows, { nowMs, activeItem: "settings" })).toBe(3);
    expect(dockUnreadCount(rows, { nowMs, activeItem: null })).toBe(3);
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
