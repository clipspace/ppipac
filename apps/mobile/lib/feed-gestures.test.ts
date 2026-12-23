import { describe, expect, it } from "vitest";

import {
  FEED_SWIPE_LIKE_DISTANCE,
  FEED_SWIPE_MIN_DISTANCE,
  FEED_SWIPE_SKIP_DISTANCE,
  feedSwipeStrength,
  resolveFeedSwipe,
} from "./feed-gestures";

describe("feed swipe intent thresholds", () => {
  it("likes on a long right drag and skips on a long left drag", () => {
    expect(resolveFeedSwipe({ translationX: 90, translationY: 4 })).toBe(
      "like",
    );
    expect(resolveFeedSwipe({ translationX: -90, translationY: 4 })).toBe(
      "skip",
    );
    expect(
      resolveFeedSwipe({
        translationX: FEED_SWIPE_LIKE_DISTANCE,
        translationY: 0,
      }),
    ).toBe("like");
    expect(
      resolveFeedSwipe({
        translationX: -FEED_SWIPE_SKIP_DISTANCE,
        translationY: 0,
      }),
    ).toBe("skip");
  });

  it("ignores short drags without a matching flick", () => {
    expect(
      resolveFeedSwipe({
        translationX: FEED_SWIPE_LIKE_DISTANCE - 1,
        translationY: 0,
        velocityX: 0,
      }),
    ).toBeNull();
    expect(resolveFeedSwipe({ translationX: 10, translationY: 0 })).toBeNull();
    expect(
      resolveFeedSwipe({
        translationX: FEED_SWIPE_MIN_DISTANCE - 1,
        translationY: 0,
        velocityX: 2000,
      }),
    ).toBeNull();
    expect(
      resolveFeedSwipe({
        translationX: 30,
        translationY: 0,
        velocityX: 800,
      }),
    ).toBe("like");
    expect(
      resolveFeedSwipe({
        translationX: -30,
        translationY: 0,
        velocityX: -800,
      }),
    ).toBe("skip");
  });

  it("rejects a flick in the opposite direction", () => {
    expect(
      resolveFeedSwipe({
        translationX: 30,
        translationY: 0,
        velocityX: -900,
      }),
    ).toBeNull();
    expect(
      resolveFeedSwipe({
        translationX: -30,
        translationY: 0,
        velocityX: 900,
      }),
    ).toBeNull();
  });

  it("lets vertical scrolling and diagonal drags stay with the list", () => {
    expect(resolveFeedSwipe({ translationX: 40, translationY: 60 })).toBeNull();
    expect(resolveFeedSwipe({ translationX: 100, translationY: 100 })).toBeNull();
    expect(
      resolveFeedSwipe({
        translationX: 100,
        translationY: 10,
        velocityX: 200,
        velocityY: 600,
      }),
    ).toBeNull();
  });

  it("handles non-finite input and micro jitter safely", () => {
    expect(resolveFeedSwipe({ translationX: Number.NaN })).toBeNull();
    expect(
      resolveFeedSwipe({
        translationX: 100,
        velocityX: Number.POSITIVE_INFINITY,
      }),
    ).toBeNull();
    expect(resolveFeedSwipe({ translationX: 0, translationY: 0 })).toBeNull();
  });

  it("clamps the indicator strength between 0 and 1", () => {
    expect(feedSwipeStrength(0)).toBe(0);
    expect(feedSwipeStrength(FEED_SWIPE_LIKE_DISTANCE / 2)).toBeCloseTo(0.5);
    expect(feedSwipeStrength(FEED_SWIPE_LIKE_DISTANCE * 2)).toBe(1);
    expect(feedSwipeStrength(-10, 0)).toBe(0);
    expect(feedSwipeStrength(Number.NaN)).toBe(0);
  });
});
