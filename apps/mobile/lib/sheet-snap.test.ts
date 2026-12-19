import { describe, expect, it } from "vitest";

import {
  effectiveHandleOnlyDrag,
  resolveOpenIndex,
  resolveSnapRelease,
  rubberBand,
  snapPixelHeights,
} from "./sheet-snap";

describe("effectiveHandleOnlyDrag", () => {
  it("uses the full-sheet pan when handle-only mode has no header", () => {
    expect(effectiveHandleOnlyDrag(true, true)).toBe(true);
    expect(effectiveHandleOnlyDrag(true, false)).toBe(false);
    expect(effectiveHandleOnlyDrag(false, true)).toBe(false);
  });
});

describe("snapPixelHeights", () => {
  it("turns ratios into ascending pixel heights", () => {
    expect(snapPixelHeights(800, [0.5, 0.9, 1])).toEqual([400, 720, 800]);
  });

  it("sorts unordered ratios and drops duplicates", () => {
    expect(snapPixelHeights(800, [1, 0.5, 0.5, 0.9])).toEqual([400, 720, 800]);
  });

  it("clamps ratios to a usable sheet", () => {
    expect(snapPixelHeights(1000, [2, -1])).toEqual([50, 1000]);
  });

  it("survives a tiny screen without zero-height snaps", () => {
    expect(snapPixelHeights(100, [0.5, 0.9, 1])).toEqual([50, 90, 100]);
  });
});

describe("resolveSnapRelease", () => {
  const heights = [400, 720, 800];

  it("settles back on the nearest snap after a small drag", () => {
    expect(resolveSnapRelease({ heights, height: 710, velocityY: 100 })).toBe(1);
    expect(resolveSnapRelease({ heights, height: 410, velocityY: -100 })).toBe(0);
  });

  it("reaches full height on an upward flick", () => {
    expect(resolveSnapRelease({ heights, height: 740, velocityY: -1200 })).toBe(2);
  });

  it("collapses a step on a downward drag", () => {
    expect(resolveSnapRelease({ heights, height: 820, velocityY: 0 })).toBe(2);
    expect(resolveSnapRelease({ heights, height: 700, velocityY: 0 })).toBe(1);
    expect(resolveSnapRelease({ heights, height: 560, velocityY: 0 })).toBe(0);
  });

  it("dismisses only once the drag is below the lowest snap", () => {
    expect(resolveSnapRelease({ heights, height: 310, velocityY: 0 })).toBe(0);
    expect(resolveSnapRelease({ heights, height: 280, velocityY: 0 })).toBe(-1);
  });

  it("dismisses on a fast downward fling from the lowest snap", () => {
    expect(resolveSnapRelease({ heights, height: 400, velocityY: 1200 })).toBe(-1);
  });

  it("dismisses on a fast downward fling from any snap", () => {
    expect(resolveSnapRelease({ heights, height: 720, velocityY: 1200 })).toBe(-1);
    expect(resolveSnapRelease({ heights, height: 800, velocityY: 1200 })).toBe(-1);
  });

  it("dismisses when there is nothing to snap to", () => {
    expect(resolveSnapRelease({ heights: [], height: 0, velocityY: 0 })).toBe(-1);
  });
});

describe("rubberBand", () => {
  it("does not move without distance", () => {
    expect(rubberBand(0, 800)).toBe(0);
  });

  it("resists more the farther the finger drags, without reaching the limit", () => {
    const small = rubberBand(100, 800);
    const large = rubberBand(400, 800);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(100);
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(400);
    expect(rubberBand(1_000_000, 800)).toBeLessThan(800);
  });

  it("keeps the direction of the drag", () => {
    expect(rubberBand(-100, 800)).toBe(-rubberBand(100, 800));
  });
});

describe("resolveOpenIndex", () => {
  const heights = [400, 720, 800];

  it("keeps a requested snap that exists", () => {
    expect(resolveOpenIndex(heights, 1)).toBe(1);
  });

  it("clamps junk and out-of-range requests", () => {
    expect(resolveOpenIndex(heights, -2)).toBe(0);
    expect(resolveOpenIndex(heights, 9)).toBe(2);
    expect(resolveOpenIndex(heights, Number.NaN)).toBe(0);
    expect(resolveOpenIndex([], 1)).toBe(0);
  });

  it("opens on a stable rest position, never oscillating between snaps", () => {
    for (const requested of [-1, 0, 1, 2, 7]) {
      const index = resolveOpenIndex(heights, requested);
      const released = resolveSnapRelease({
        heights,
        height: heights[index] ?? 0,
        velocityY: 0,
      });
      // Releasing without a flick settles on the same snap, and re-resolving
      // from there is a fixed point: no bounce between neighbours.
      expect(released).toBe(index);
      expect(
        resolveSnapRelease({
          heights,
          height: heights[released] ?? 0,
          velocityY: 0,
        }),
      ).toBe(released);
    }
  });
});
