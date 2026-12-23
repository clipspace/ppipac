import { describe, expect, it } from "vitest";

import { dockItemsForPrefs } from "./app-dock";
import {
  SWIPE_COMMIT_DISTANCE,
  SWIPE_COMMIT_MAX_MS,
  SWIPE_COMMIT_MIN_MS,
  SWIPE_COMMIT_VELOCITY,
  SWIPE_FLICK_MIN_DISTANCE,
  SWIPE_FOLLOW,
  SWIPE_RUBBER_DAMP,
  SWIPE_RUBBER_LIMIT,
  SWIPE_SLOP,
  adjacentTab,
  swipeActivation,
  swipeCommitMs,
  swipeDirection,
  swipeDragOffset,
  swipeTarget,
} from "./tab-swipe";

/** Without the experimental feed the pager walks the four classic tabs. */
const DOCK_ORDER = dockItemsForPrefs(false);

describe("swipeDirection", () => {
  it("maps left to next and right to previous", () => {
    expect(swipeDirection(-SWIPE_COMMIT_DISTANCE, 0)).toBe("next");
    expect(swipeDirection(SWIPE_COMMIT_DISTANCE, 0)).toBe("previous");
  });

  it("ignores short slow drags and taps", () => {
    expect(swipeDirection(0, 0)).toBeNull();
    expect(swipeDirection(-20, 120)).toBeNull();
    expect(swipeDirection(20, -120)).toBeNull();
    expect(swipeDirection(Number.NaN, 0)).toBeNull();
  });

  it("commits a fast flick in the same direction", () => {
    expect(swipeDirection(-SWIPE_SLOP, -SWIPE_COMMIT_VELOCITY)).toBe("next");
    expect(swipeDirection(SWIPE_SLOP, SWIPE_COMMIT_VELOCITY)).toBe("previous");
    // A flick that barely moved or points the other way does not page.
    expect(swipeDirection(-4, -1200)).toBeNull();
    expect(swipeDirection(-20, SWIPE_COMMIT_VELOCITY)).toBeNull();
  });
});

describe("adjacentTab", () => {
  it("walks the dock order and clamps at both ends", () => {
    expect(adjacentTab(DOCK_ORDER, 0, "next")).toBe("clipPal");
    expect(adjacentTab(DOCK_ORDER, 1, "next")).toBe("settings");
    expect(adjacentTab(DOCK_ORDER, 2, "next")).toBe("account");
    expect(adjacentTab(DOCK_ORDER, 3, "next")).toBeNull();
    expect(adjacentTab(DOCK_ORDER, 3, "previous")).toBe("settings");
    expect(adjacentTab(DOCK_ORDER, 2, "previous")).toBe("clipPal");
    expect(adjacentTab(DOCK_ORDER, 1, "previous")).toBe("messages");
    expect(adjacentTab(DOCK_ORDER, 0, "previous")).toBeNull();
  });

  it("includes the experimental feed between messages and clip pal when enabled", () => {
    const withFeed = dockItemsForPrefs(true);
    expect(adjacentTab(withFeed, 0, "next")).toBe("experimental");
    expect(adjacentTab(withFeed, 1, "next")).toBe("clipPal");
    expect(adjacentTab(withFeed, 1, "previous")).toBe("messages");
  });

  it("returns null outside the order", () => {
    expect(adjacentTab(DOCK_ORDER, -1, "next")).toBeNull();
    expect(adjacentTab(DOCK_ORDER, 4, "next")).toBeNull();
    expect(adjacentTab(DOCK_ORDER, 1.5, "next")).toBeNull();
    expect(adjacentTab([], 0, "next")).toBeNull();
  });
});

describe("swipeTarget", () => {
  it("resolves a committed drag against the current destination", () => {
    expect(swipeTarget(DOCK_ORDER, 0, { translationX: -80, velocityX: 0 })).toBe(
      "clipPal",
    );
    expect(swipeTarget(DOCK_ORDER, 2, { translationX: 80, velocityX: 0 })).toBe(
      "clipPal",
    );
    expect(swipeTarget(DOCK_ORDER, 0, { translationX: 80, velocityX: 0 })).toBeNull();
    expect(swipeTarget(DOCK_ORDER, 3, { translationX: -80, velocityX: 0 })).toBeNull();
    expect(swipeTarget(DOCK_ORDER, 1, { translationX: -10, velocityX: 0 })).toBeNull();
  });
});

describe("swipeDragOffset", () => {
  it("follows the finger 1:1 up to one page width", () => {
    expect(swipeDragOffset(-40, true, 400)).toBe(-40);
    expect(swipeDragOffset(120, true, 400)).toBe(120);
    expect(swipeDragOffset(-1000, true, 400)).toBe(-400);
    expect(swipeDragOffset(1000, true, 400)).toBe(400);
  });

  it("rubber-bands at the ends where there is no neighbour", () => {
    expect(swipeDragOffset(-40, false)).toBeGreaterThan(-SWIPE_RUBBER_LIMIT);
    expect(swipeDragOffset(-1000, false)).toBe(-SWIPE_RUBBER_LIMIT);
    expect(swipeDragOffset(1000, false)).toBe(SWIPE_RUBBER_LIMIT);
  });
});

describe("worklet constant pins", () => {
  // The worklets inline these as literals because module constants in worklet
  // default parameters are unbound on the UI runtime.
  it("matches the literals compiled into swipeDirection/swipeDragOffset", () => {
    expect(SWIPE_SLOP).toBe(10);
    expect(SWIPE_COMMIT_DISTANCE).toBe(48);
    expect(SWIPE_COMMIT_VELOCITY).toBe(500);
    expect(SWIPE_FLICK_MIN_DISTANCE).toBe(10);
    expect(SWIPE_FOLLOW).toBe(1);
    expect(SWIPE_RUBBER_DAMP).toBe(0.12);
    expect(SWIPE_RUBBER_LIMIT).toBe(10);
    expect(SWIPE_COMMIT_MIN_MS).toBe(120);
    expect(SWIPE_COMMIT_MAX_MS).toBe(220);
  });
});

describe("swipeActivation", () => {
  it("waits under the slop", () => {
    expect(swipeActivation(0, 0, SWIPE_SLOP)).toBe("wait");
    expect(swipeActivation(9, 4, SWIPE_SLOP)).toBe("wait");
    expect(swipeActivation(-5, -8, SWIPE_SLOP)).toBe("wait");
    expect(swipeActivation(Number.NaN, 20, SWIPE_SLOP)).toBe("wait");
  });

  it("activates immediately when horizontal dominates", () => {
    expect(swipeActivation(SWIPE_SLOP, 0, SWIPE_SLOP)).toBe("activate");
    expect(swipeActivation(-SWIPE_SLOP, 6, SWIPE_SLOP)).toBe("activate");
    // A diagonal swipe past both old thresholds still pages — no same-frame
    // fail-beats-activate race.
    expect(swipeActivation(-40, 14, SWIPE_SLOP)).toBe("activate");
    expect(swipeActivation(16, 12, SWIPE_SLOP)).toBe("activate");
  });

  it("hands vertical-dominant touches back to the list", () => {
    expect(swipeActivation(0, SWIPE_SLOP, SWIPE_SLOP)).toBe("fail");
    expect(swipeActivation(12, 13, SWIPE_SLOP)).toBe("fail");
    expect(swipeActivation(4, -30, SWIPE_SLOP)).toBe("fail");
    // A tie goes to vertical scrolling, not paging.
    expect(swipeActivation(15, 15, SWIPE_SLOP)).toBe("fail");
  });
});

describe("swipeCommitMs", () => {
  it("is shorter for the last few pixels and longer for a full page", () => {
    expect(swipeCommitMs(0, 400)).toBe(SWIPE_COMMIT_MIN_MS);
    expect(swipeCommitMs(40, 400)).toBeGreaterThan(SWIPE_COMMIT_MIN_MS);
    expect(swipeCommitMs(200, 400)).toBe(170);
    expect(swipeCommitMs(400, 400)).toBe(SWIPE_COMMIT_MAX_MS);
    expect(swipeCommitMs(9999, 400)).toBe(SWIPE_COMMIT_MAX_MS);
    expect(swipeCommitMs(-100, 0)).toBeGreaterThanOrEqual(SWIPE_COMMIT_MIN_MS);
  });
});
