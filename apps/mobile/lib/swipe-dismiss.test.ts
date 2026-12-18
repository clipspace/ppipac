import { describe, expect, it } from "vitest";

import {
  dismissProgressFor,
  panOrDismiss,
  shouldDismissPhoto,
  SWIPE_DISMISS_DISTANCE,
  SWIPE_DISMISS_FADE_DISTANCE,
  SWIPE_DISMISS_VELOCITY,
} from "./swipe-dismiss";

describe("shouldDismissPhoto", () => {
  it("dismisses once the drag passes the distance threshold", () => {
    expect(shouldDismissPhoto(SWIPE_DISMISS_DISTANCE, 0)).toBe(false);
    expect(shouldDismissPhoto(SWIPE_DISMISS_DISTANCE + 1, 0)).toBe(true);
    expect(shouldDismissPhoto(200, -900)).toBe(true);
  });

  it("dismisses a fast downward flick below the distance", () => {
    expect(shouldDismissPhoto(30, SWIPE_DISMISS_VELOCITY)).toBe(false);
    expect(shouldDismissPhoto(30, SWIPE_DISMISS_VELOCITY + 1)).toBe(true);
    expect(shouldDismissPhoto(1, 901)).toBe(true);
    // A flick with no dismiss travel (e.g. a zoomed pan short of the top edge)
    // never dismisses.
    expect(shouldDismissPhoto(0, 901)).toBe(false);
  });

  it("ignores upward velocity and broken numbers", () => {
    expect(shouldDismissPhoto(30, -2000)).toBe(false);
    expect(shouldDismissPhoto(Number.NaN, 0)).toBe(false);
    expect(shouldDismissPhoto(130, Number.NaN)).toBe(false);
    expect(shouldDismissPhoto(0, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("dismissProgressFor", () => {
  it("fades linearly over the fade distance and clamps at 1", () => {
    expect(dismissProgressFor(-20)).toBe(0);
    expect(dismissProgressFor(0)).toBe(0);
    expect(dismissProgressFor(SWIPE_DISMISS_FADE_DISTANCE / 2)).toBe(0.5);
    expect(dismissProgressFor(SWIPE_DISMISS_FADE_DISTANCE)).toBe(1);
    expect(dismissProgressFor(900)).toBe(1);
  });

  it("treats a broken offset as no drag", () => {
    expect(dismissProgressFor(Number.NaN)).toBe(0);
    expect(dismissProgressFor(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("panOrDismiss", () => {
  const container = { width: 400, height: 800 };
  const portrait = { width: 400, height: 600 };
  // At 2× the photo is 800 × 1200 in a 400 × 800 frame: ±200 on both axes.
  // Top edge (image top aligned with frame top) is translateY = +200.

  it("pans first and only dismisses past the top edge", () => {
    const panning = panOrDismiss(
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      2,
      container,
      portrait,
    );
    expect(panning).toEqual({
      pan: { x: 0, y: 100 },
      dismiss: 0,
    });

    const dismissing = panOrDismiss(
      { x: 0, y: 0 },
      { x: 0, y: 300 },
      2,
      container,
      portrait,
    );
    expect(dismissing).toEqual({
      pan: { x: 0, y: 200 },
      dismiss: 100,
    });
    // Pan + dismiss follows the finger across the hand-off.
    expect(dismissing.pan.y + dismissing.dismiss).toBe(300);
  });

  it("dismisses from the top edge 1:1 with the finger", () => {
    expect(
      panOrDismiss(
        { x: 0, y: 200 },
        { x: 0, y: 150 },
        2,
        container,
        portrait,
      ),
    ).toEqual({ pan: { x: 0, y: 200 }, dismiss: 150 });
  });

  it("does not dismiss on horizontal pan while zoomed, even at the top", () => {
    expect(
      panOrDismiss(
        { x: 0, y: 200 },
        { x: 150, y: 0 },
        2,
        container,
        portrait,
      ),
    ).toEqual({ pan: { x: 150, y: 200 }, dismiss: 0 });

    expect(
      panOrDismiss(
        { x: 0, y: 200 },
        { x: 180, y: 20 },
        2,
        container,
        portrait,
      ),
    ).toEqual({ pan: { x: 180, y: 200 }, dismiss: 0 });
  });

  it("does not dismiss on an upward drag", () => {
    expect(
      panOrDismiss(
        { x: 0, y: 200 },
        { x: 0, y: -100 },
        2,
        container,
        portrait,
      ),
    ).toEqual({ pan: { x: 0, y: 100 }, dismiss: 0 });
  });

  it("survives broken input without NaN", () => {
    expect(
      panOrDismiss(
        { x: Number.NaN, y: Number.NaN },
        { x: Number.NaN, y: Number.NaN },
        2,
        container,
        portrait,
      ),
    ).toEqual({ pan: { x: 0, y: 0 }, dismiss: 0 });
  });
});

describe("worklet constants", () => {
  // The worklets inline literals for these values, so pin the exports the
  // viewers and tests read.
  it("match the literals compiled into the worklets", () => {
    expect(SWIPE_DISMISS_DISTANCE).toBe(120);
    expect(SWIPE_DISMISS_VELOCITY).toBe(800);
    expect(SWIPE_DISMISS_FADE_DISTANCE).toBe(240);
  });
});
