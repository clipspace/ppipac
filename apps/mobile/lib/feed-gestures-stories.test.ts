import { describe, expect, it } from "vitest";

import {
  GESTURE_EDGE_INSET,
  REEL_BACK_ACTIVE_X,
  REEL_BACK_DISTANCE,
  REEL_BACK_MAX_START_MS,
  reelBackActivation,
  reelBackCommits,
  startsAtScreenEdge,
  STORY_DRAG_ACTIVE_DISTANCE,
  STORY_HOLD_MS,
  STORY_TAP_AFTER_DRAG_MS,
  storyDragAxis,
  storyDragOutcome,
  storyPressIsTap,
} from "./feed-gestures";
import { storyAdjacentUserIndex } from "./instagram-stories";
import type { InstagramStoriesTrayItem } from "./types";

const WIDTH = 400;

describe("screen edges", () => {
  it("leaves both edges to the system back gesture", () => {
    expect(startsAtScreenEdge(0, WIDTH)).toBe(true);
    expect(startsAtScreenEdge(GESTURE_EDGE_INSET - 1, WIDTH)).toBe(true);
    expect(startsAtScreenEdge(GESTURE_EDGE_INSET, WIDTH)).toBe(false);
    expect(startsAtScreenEdge(WIDTH - 1, WIDTH)).toBe(true);
    expect(startsAtScreenEdge(200, WIDTH)).toBe(false);
    expect(startsAtScreenEdge(Number.NaN, WIDTH)).toBe(true);
  });
});

describe("story drags", () => {
  const start = { startX: 200, width: WIDTH };

  it("stays a tap or hold until one axis clearly wins", () => {
    const d = STORY_DRAG_ACTIVE_DISTANCE;
    expect(storyDragAxis({ dx: d, dy: 0, ...start })).toBeNull();
    expect(storyDragAxis({ dx: 30, dy: 30, ...start })).toBeNull();
    expect(storyDragAxis({ dx: -30, dy: 5, ...start })).toBe("horizontal");
    expect(storyDragAxis({ dx: 5, dy: 30, ...start })).toBe("vertical");
    expect(storyDragAxis({ dx: 0, dy: -80, ...start })).toBeNull();
  });

  it("ignores sideways drags from the edge but still closes downwards", () => {
    expect(storyDragAxis({ dx: 80, dy: 0, startX: 4, width: WIDTH })).toBeNull();
    expect(storyDragAxis({ dx: 0, dy: 80, startX: 4, width: WIDTH })).toBe(
      "vertical",
    );
  });

  const both = { hasNext: true, hasPrevious: true };

  it("closes past the threshold and springs back below it", () => {
    expect(
      storyDragOutcome("vertical", { dx: 0, dy: 140, vx: 0, vy: 0 }, both),
    ).toBe("close");
    expect(
      storyDragOutcome("vertical", { dx: 0, dy: 40, vx: 0, vy: 0.1 }, both),
    ).toBe("none");
  });

  it("keeps the locked axis even if the finger wanders", () => {
    expect(
      storyDragOutcome("vertical", { dx: -200, dy: 30, vx: -2, vy: 0 }, both),
    ).toBe("none");
    expect(
      storyDragOutcome("horizontal", { dx: -20, dy: 200, vx: 0, vy: 2 }, both),
    ).toBe("none");
    expect(
      storyDragOutcome(null, { dx: -200, dy: 0, vx: 0, vy: 0 }, both),
    ).toBe("none");
  });

  it("moves between people only when there is one that way", () => {
    const left = { dx: -120, dy: 0, vx: 0, vy: 0 };
    const right = { dx: 120, dy: 0, vx: 0, vy: 0 };
    expect(storyDragOutcome("horizontal", left, both)).toBe("next");
    expect(storyDragOutcome("horizontal", right, both)).toBe("previous");
    const none = { hasNext: false, hasPrevious: false };
    expect(storyDragOutcome("horizontal", left, none)).toBe("none");
    expect(storyDragOutcome("horizontal", right, none)).toBe("none");
  });

  it("does not navigate when a hold or a drag ends", () => {
    expect(storyPressIsTap(80, 10_000)).toBe(true);
    expect(storyPressIsTap(STORY_HOLD_MS + 1, 10_000)).toBe(false);
    expect(storyPressIsTap(80, STORY_TAP_AFTER_DRAG_MS - 1)).toBe(false);
    expect(storyPressIsTap(80, 10_000, STORY_DRAG_ACTIVE_DISTANCE)).toBe(true);
    expect(storyPressIsTap(80, 10_000, STORY_DRAG_ACTIVE_DISTANCE + 1)).toBe(
      false,
    );
  });

  it("finds the neighbouring person and skips people without stories", () => {
    const tray = [1, 0, 2].map(
      (count) =>
        ({ items: Array.from({ length: count }, () => ({})) }) as unknown as InstagramStoriesTrayItem,
    );
    expect(storyAdjacentUserIndex(tray, 0, "next")).toBe(2);
    expect(storyAdjacentUserIndex(tray, 2, "previous")).toBe(0);
    expect(storyAdjacentUserIndex(tray, 2, "next")).toBeNull();
    expect(storyAdjacentUserIndex(tray, 0, "previous")).toBeNull();
  });
});

describe("reel back swipe", () => {
  const touch = {
    dx: REEL_BACK_ACTIVE_X,
    dy: 3,
    startX: 200,
    startY: 300,
    width: WIDTH,
    height: 800,
    heldMs: 90,
    pointers: 1,
  };

  it("takes over only a clear rightward drag", () => {
    expect(reelBackActivation(touch)).toBe("activate");
    expect(reelBackActivation({ ...touch, dx: 10 })).toBe("wait");
    expect(reelBackActivation({ ...touch, dx: -40 })).toBe("fail");
  });

  it("leaves paging, seeking, holding and the system edge alone", () => {
    expect(reelBackActivation({ ...touch, dy: -20 })).toBe("fail");
    expect(reelBackActivation({ ...touch, startY: 780 })).toBe("fail");
    expect(
      reelBackActivation({ ...touch, heldMs: REEL_BACK_MAX_START_MS + 1 }),
    ).toBe("fail");
    expect(reelBackActivation({ ...touch, startX: 5 })).toBe("fail");
    expect(reelBackActivation({ ...touch, pointers: 2 })).toBe("fail");
  });

  it("goes back on a long drag or a rightward flick", () => {
    expect(
      reelBackCommits({ translationX: REEL_BACK_DISTANCE, translationY: 5, velocityX: 0 }),
    ).toBe(true);
    expect(
      reelBackCommits({ translationX: 40, translationY: 5, velocityX: 1200 }),
    ).toBe(true);
    expect(
      reelBackCommits({ translationX: 40, translationY: 5, velocityX: 100 }),
    ).toBe(false);
  });

  it("never fires leftwards, vertically or when the finger turns back", () => {
    expect(
      reelBackCommits({ translationX: -200, translationY: 0, velocityX: -900 }),
    ).toBe(false);
    expect(
      reelBackCommits({ translationX: 120, translationY: 300, velocityX: 0 }),
    ).toBe(false);
    expect(
      reelBackCommits({ translationX: 150, translationY: 0, velocityX: -400 }),
    ).toBe(false);
    expect(
      reelBackCommits({ translationX: Number.NaN, translationY: 0, velocityX: 0 }),
    ).toBe(false);
  });
});
