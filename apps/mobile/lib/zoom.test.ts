import { describe, expect, it } from "vitest";

import {
  clampScale,
  clampTranslation,
  containSize,
  doubleTapTarget,
  isZoomed,
  panTarget,
  pinchHasTwoPointers,
  pinchTarget,
  ZOOM_DOUBLE_TAP,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_REST_EPSILON,
  zoomAround,
  type Point,
  type Size,
} from "./zoom";

/** The photo's screen position for a content point, relative to the centre. */
function onScreen(point: Point, scale: number, translate: Point): Point {
  return {
    x: point.x * scale + translate.x,
    y: point.y * scale + translate.y,
  };
}

/** Which content point sits under a container point. */
function under(container: Size, focal: Point, scale: number, translate: Point) {
  return {
    x: (focal.x - container.width / 2 - translate.x) / scale,
    y: (focal.y - container.height / 2 - translate.y) / scale,
  };
}

describe("clampScale", () => {
  it("never zooms out below 1× and never past 4×", () => {
    expect(clampScale(0.4)).toBe(ZOOM_MIN);
    expect(clampScale(-3)).toBe(ZOOM_MIN);
    expect(clampScale(9)).toBe(ZOOM_MAX);
    expect(clampScale(ZOOM_MAX)).toBe(ZOOM_MAX);
    expect(clampScale(2.5)).toBe(2.5);
  });

  it("treats a broken value as rest instead of NaN", () => {
    expect(clampScale(Number.NaN)).toBe(ZOOM_MIN);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(ZOOM_MAX);
  });

  it("honours an explicit range", () => {
    expect(clampScale(0.5, 0.8, 1.6)).toBe(0.8);
    expect(clampScale(3, 0.8, 1.6)).toBe(1.6);
  });
});

describe("isZoomed", () => {
  it("leaves float drift from a pinch at rest", () => {
    expect(isZoomed(1)).toBe(false);
    expect(isZoomed(1.004)).toBe(false);
    expect(isZoomed(1.02)).toBe(true);
    expect(isZoomed(Number.NaN)).toBe(false);
  });
});

describe("pinchHasTwoPointers", () => {
  it("only lets a real two-finger pinch move the photo", () => {
    expect(pinchHasTwoPointers(2)).toBe(true);
    expect(pinchHasTwoPointers(3)).toBe(true);
    expect(pinchHasTwoPointers(1)).toBe(false);
    expect(pinchHasTwoPointers(0)).toBe(false);
  });
});

describe("containSize", () => {
  const container: Size = { width: 400, height: 800 };

  it("letterboxes a wide photo on the width", () => {
    expect(containSize(container, { width: 1600, height: 800 })).toEqual({
      width: 400,
      height: 200,
    });
  });

  it("letterboxes a tall photo on the height", () => {
    expect(containSize(container, { width: 800, height: 3200 })).toEqual({
      width: 200,
      height: 800,
    });
  });

  it("fills a square container with a square photo", () => {
    expect(
      containSize({ width: 320, height: 320 }, { width: 500, height: 500 }),
    ).toEqual({ width: 320, height: 320 });
  });

  it("scales a small photo up rather than leaving it tiny", () => {
    // A 150 px profile photo in a 300 px frame still reads at 300 px.
    expect(
      containSize({ width: 300, height: 300 }, { width: 150, height: 150 }),
    ).toEqual({ width: 300, height: 300 });
  });

  it("reports nothing before layout or for a broken photo", () => {
    expect(containSize({ width: 0, height: 0 }, { width: 10, height: 10 })).toEqual(
      { width: 0, height: 0 },
    );
    expect(containSize(container, { width: 0, height: 200 })).toEqual({
      width: 0,
      height: 0,
    });
  });
});

describe("clampTranslation", () => {
  const container: Size = { width: 400, height: 800 };
  const portrait: Size = { width: 400, height: 600 };

  it("pins an unzoomed photo to the centre", () => {
    expect(
      clampTranslation({ x: 120, y: -90 }, 1, container, portrait),
    ).toEqual({ x: 0, y: 0 });
  });

  it("allows panning up to the edges once zoomed, and no further", () => {
    // At 2× the photo is 800 × 1200 in a 400 × 800 frame: ±200 on both axes.
    expect(clampTranslation({ x: 9999, y: 9999 }, 2, container, portrait)).toEqual(
      { x: 200, y: 200 },
    );
    expect(
      clampTranslation({ x: -9999, y: -9999 }, 2, container, portrait),
    ).toEqual({ x: -200, y: -200 });
    expect(clampTranslation({ x: 40, y: -60 }, 2, container, portrait)).toEqual({
      x: 40,
      y: -60,
    });
  });

  it("locks the axis where the photo is still narrower than the frame", () => {
    // A portrait photo at 1.5×: 600 × 900, the frame is 400 wide, so X pans
    // ±100 and Y panning is bounded by its own overshoot.
    expect(clampTranslation({ x: 400, y: 0 }, 1.5, container, portrait)).toEqual({
      x: 100,
      y: 0,
    });
  });

  it("keeps an image smaller than the container centred on both axes", () => {
    const wide: Size = { width: 1200, height: 100 };
    // Fitted it is 400 × 33; even at 2× it is only 66 tall in an 800 frame.
    expect(clampTranslation({ x: 50, y: 50 }, 2, container, wide)).toEqual({
      x: 50,
      y: 0,
    });
    expect(clampTranslation({ x: 50, y: 50 }, 1, container, wide)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("survives a zero-sized container without NaN", () => {
    const result = clampTranslation({ x: 5, y: 5 }, 2, { width: 0, height: 0 }, portrait);
    expect(result).toEqual({ x: 0, y: 0 });
  });
});

describe("zoomAround", () => {
  const container: Size = { width: 400, height: 800 };
  const portrait: Size = { width: 400, height: 600 };

  it("keeps the tapped point under the finger", () => {
    const focal = { x: 100, y: 300 };
    const before = under(container, focal, 1, { x: 0, y: 0 });
    const result = zoomAround(1, 2, { x: 0, y: 0 }, focal, container, portrait);
    const after = under(container, focal, result.scale, result.translate);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    // The same check through the screen position of that content point.
    const screen = onScreen(before, result.scale, result.translate);
    expect(screen.x).toBeCloseTo(focal.x - container.width / 2, 6);
    expect(screen.y).toBeCloseTo(focal.y - container.height / 2, 6);
  });

  it("keeps the point under the finger when already panned", () => {
    const focal = { x: 320, y: 620 };
    const start = { x: -80, y: 120 };
    const before = under(container, focal, 2, start);
    const result = zoomAround(2, 3.5, start, focal, container, portrait);
    const after = under(container, focal, result.scale, result.translate);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("clamps the scale in both directions", () => {
    const focal = { x: 200, y: 400 };
    expect(
      zoomAround(1, 0.2, { x: 0, y: 0 }, focal, container, portrait).scale,
    ).toBe(ZOOM_MIN);
    expect(
      zoomAround(1, 12, { x: 0, y: 0 }, focal, container, portrait).scale,
    ).toBe(ZOOM_MAX);
  });

  it("stops at the edge instead of leaving a gap", () => {
    const result = zoomAround(
      1,
      2,
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      container,
      portrait,
    );
    expect(result.translate.x).toBe(200);
    expect(result.translate.y).toBe(200);
  });
});

describe("pinchTarget", () => {
  const container: Size = { width: 400, height: 800 };
  const portrait: Size = { width: 400, height: 600 };

  it("multiplies the scale from where the pinch started", () => {
    const result = pinchTarget(
      1,
      2.5,
      { x: 0, y: 0 },
      { x: 200, y: 400 },
      container,
      portrait,
    );
    expect(result.scale).toBe(2.5);
    // Focal is the centre, so no translation is needed.
    expect(result.translate).toEqual({ x: 0, y: 0 });
  });

  it("cannot pinch past the maximum", () => {
    const result = pinchTarget(
      3,
      4,
      { x: 0, y: 0 },
      { x: 200, y: 400 },
      container,
      portrait,
    );
    expect(result.scale).toBe(ZOOM_MAX);
  });

  it("cannot pinch below rest", () => {
    const result = pinchTarget(
      1,
      0.1,
      { x: 0, y: 0 },
      { x: 200, y: 400 },
      container,
      portrait,
    );
    expect(result.scale).toBe(ZOOM_MIN);
    expect(result.translate).toEqual({ x: 0, y: 0 });
  });

  it("moves both fingers with the photo at a steady zoom", () => {
    // Pinch settled at 2×, then both fingers slide 60 px right.
    const moved = pinchTarget(
      2,
      1,
      { x: 0, y: 0 },
      { x: 260, y: 400 },
      container,
      portrait,
      { x: 200, y: 400 },
    );
    expect(moved.scale).toBe(2);
    expect(moved.translate).toEqual({ x: 60, y: 0 });

    // And left, from an already panned start.
    const left = pinchTarget(
      2,
      1,
      { x: 80, y: 0 },
      { x: 120, y: 400 },
      container,
      portrait,
      { x: 200, y: 400 },
    );
    expect(left.translate).toEqual({ x: 0, y: 0 });
  });

  it("moves with the fingers even while the pinch is still zooming", () => {
    // Spreading to 2× while both fingers drift 30 px right must move the photo
    // right by 30 px, never invert it (the old formula gave -30 px here).
    const spread = pinchTarget(
      1,
      2,
      { x: 0, y: 0 },
      { x: 230, y: 400 },
      container,
      portrait,
      { x: 200, y: 400 },
    );
    expect(spread.scale).toBe(2);
    expect(spread.translate).toEqual({ x: 30, y: 0 });

    // The point that sat under the start focal is under the current focal.
    const origin = { x: 0, y: 0 };
    const screen = onScreen(origin, spread.scale, spread.translate);
    expect(screen.x).toBeCloseTo(230 - 200, 6);
    expect(screen.y).toBeCloseTo(400 - 400, 6);
  });

  it("keeps panning 1:1 with the fingers after the pinch, up to the edge", () => {
    // A post-pinch two-finger drag from a zoomed, panned photo.
    const afterPinch = pinchTarget(
      2,
      1,
      { x: 50, y: 0 },
      { x: 200, y: 400 },
      container,
      portrait,
      { x: 180, y: 400 },
    );
    expect(afterPinch.translate).toEqual({ x: 70, y: 0 });
    // Moving further right clamps at the edge instead of leaving a gap.
    const edge = pinchTarget(
      2,
      1,
      { x: 50, y: 0 },
      { x: 360, y: 400 },
      container,
      portrait,
      { x: 180, y: 400 },
    );
    expect(edge.translate).toEqual({ x: 200, y: 0 });
  });

  it("keeps the focal point anchored on a moving pinch at 1× too", () => {
    // Starting from rest, pinch to 1.5× around a moving focal near the centre.
    const startFocal = { x: 200, y: 400 };
    const focal = { x: 220, y: 410 };
    const contentPoint = under(container, startFocal, 1, { x: 0, y: 0 });
    const result = pinchTarget(
      1,
      1.5,
      { x: 0, y: 0 },
      focal,
      container,
      portrait,
      startFocal,
    );
    const after = under(container, focal, result.scale, result.translate);
    expect(after.x).toBeCloseTo(contentPoint.x, 6);
    expect(after.y).toBeCloseTo(contentPoint.y, 6);
  });
});

describe("doubleTapTarget", () => {
  const container: Size = { width: 400, height: 800 };
  const portrait: Size = { width: 400, height: 600 };

  it("zooms to 2× toward the tap point", () => {
    const focal = { x: 80, y: 240 };
    const result = doubleTapTarget(1, { x: 0, y: 0 }, focal, container, portrait);
    expect(result.scale).toBe(ZOOM_DOUBLE_TAP);
    const before = under(container, focal, 1, { x: 0, y: 0 });
    const after = under(container, focal, result.scale, result.translate);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("returns to 1× and the centre when already zoomed", () => {
    expect(
      doubleTapTarget(
        2.5,
        { x: -140, y: 60 },
        { x: 100, y: 100 },
        container,
        portrait,
      ),
    ).toEqual({ scale: 1, translate: { x: 0, y: 0 } });
  });

  it("treats float drift as not zoomed", () => {
    const result = doubleTapTarget(
      1.003,
      { x: 0, y: 0 },
      { x: 200, y: 400 },
      container,
      portrait,
    );
    expect(result.scale).toBe(ZOOM_DOUBLE_TAP);
  });

  it("respects the pan clamp at a corner tap", () => {
    // Tapping the extreme corner still cannot drag the photo off the frame.
    const result = doubleTapTarget(1, { x: 0, y: 0 }, { x: 0, y: 0 }, container, portrait);
    expect(result.translate.x).toBeLessThanOrEqual(200);
    expect(result.translate.y).toBeLessThanOrEqual(200);
  });
});

describe("panTarget", () => {
  const container: Size = { width: 400, height: 800 };
  const portrait: Size = { width: 400, height: 600 };

  it("moves from where the drag started and clamps at the edge", () => {
    expect(
      panTarget({ x: 0, y: 0 }, { x: 60, y: -30 }, 2, container, portrait),
    ).toEqual({ x: 60, y: -30 });
    expect(
      panTarget({ x: 150, y: 0 }, { x: 500, y: 0 }, 2, container, portrait),
    ).toEqual({ x: 200, y: 0 });
  });

  it("does nothing at rest", () => {
    expect(
      panTarget({ x: 0, y: 0 }, { x: 120, y: 120 }, 1, container, portrait),
    ).toEqual({ x: 0, y: 0 });
  });

  it("follows a post-pinch single-finger drag in the same direction", () => {
    // Pinch leaves the photo at 2× with translate x = 60; dragging right adds
    // distance, dragging left subtracts it.
    expect(
      panTarget({ x: 60, y: 0 }, { x: 30, y: 0 }, 2, container, portrait),
    ).toEqual({ x: 90, y: 0 });
    expect(
      panTarget({ x: 60, y: 0 }, { x: -130, y: 0 }, 2, container, portrait),
    ).toEqual({ x: -70, y: 0 });
    expect(
      panTarget({ x: 60, y: 0 }, { x: 300, y: 0 }, 2, container, portrait),
    ).toEqual({ x: 200, y: 0 });
  });
});

describe("worklet constants", () => {
  // The worklets inline literals for these values (module constants in a
  // worklet or its default parameters are unbound on the UI runtime), so pin
  // the exports the rest of the app and the tests read.
  it("match the literals compiled into the worklets", () => {
    expect(ZOOM_MIN).toBe(1);
    expect(ZOOM_MAX).toBe(4);
    expect(ZOOM_DOUBLE_TAP).toBe(2);
    expect(ZOOM_REST_EPSILON).toBe(0.01);
  });
});
