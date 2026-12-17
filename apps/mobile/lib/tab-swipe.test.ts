import { describe, expect, it } from "vitest";

import { DOCK_ORDER } from "./app-dock";
import {
  SWIPE_COMMIT_DISTANCE,
  SWIPE_COMMIT_VELOCITY,
  SWIPE_FAIL_DISTANCE,
  SWIPE_FLICK_MIN_DISTANCE,
  SWIPE_FOLLOW,
  SWIPE_RUBBER_DAMP,
  SWIPE_RUBBER_LIMIT,
  SWIPE_SLOP,
  adjacentTab,
  swipeDirection,
  swipeDragOffset,
  swipeTarget,
} from "./tab-swipe";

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
    expect(SWIPE_FAIL_DISTANCE).toBe(12);
    expect(SWIPE_COMMIT_DISTANCE).toBe(48);
    expect(SWIPE_COMMIT_VELOCITY).toBe(500);
    expect(SWIPE_FLICK_MIN_DISTANCE).toBe(10);
    expect(SWIPE_FOLLOW).toBe(1);
    expect(SWIPE_RUBBER_DAMP).toBe(0.12);
    expect(SWIPE_RUBBER_LIMIT).toBe(10);
  });
});
