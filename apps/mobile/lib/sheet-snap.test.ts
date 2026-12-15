import { describe, expect, it } from "vitest";

import { resolveSnapRelease, snapPixelHeights } from "./sheet-snap";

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

  it("dismisses when there is nothing to snap to", () => {
    expect(resolveSnapRelease({ heights: [], height: 0, velocityY: 0 })).toBe(-1);
  });
});
