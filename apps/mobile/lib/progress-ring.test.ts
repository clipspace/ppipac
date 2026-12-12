//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  ARC_START,
  fractionArc,
  ringPaths,
  wavyArcPath,
} from "./progress-ring";

/** Pull "x y" pairs back out of a path so the geometry can be checked. */
function points(path: string): Array<{ x: number; y: number }> {
  const numbers = path
    .split(/\s+/)
    .map((token) => Number.parseFloat(token.replace(/^[ML]/, "")));
  const all: Array<{ x: number; y: number }> = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    all.push({ x: numbers[index] as number, y: numbers[index + 1] as number });
  }
  return all;
}

describe("wavyArcPath", () => {
  it("draws a clean circle when there is no amplitude", () => {
    const path = wavyArcPath({
      cx: 50,
      cy: 50,
      radius: 40,
      from: ARC_START,
      to: ARC_START + Math.PI / 2,
      amplitude: 0,
    });
    const all = points(path);
    expect(all.length).toBeGreaterThan(10);
    for (const point of all) {
      const r = Math.hypot(point.x - 50, point.y - 50);
      expect(r).toBeCloseTo(40, 1);
    }
  });

  it("starts at twelve o'clock and ends after a quarter turn at three", () => {
    const path = wavyArcPath({
      cx: 50,
      cy: 50,
      radius: 40,
      from: ARC_START,
      to: ARC_START + Math.PI / 2,
    });
    const all = points(path);
    expect(all[0]?.x).toBeCloseTo(50, 1);
    expect(all[0]?.y).toBeCloseTo(10, 1);
    expect(all.at(-1)?.x).toBeCloseTo(90, 1);
    expect(all.at(-1)?.y).toBeCloseTo(50, 1);
  });

  it("keeps the wobble inside its amplitude", () => {
    const path = wavyArcPath({
      cx: 50,
      cy: 50,
      radius: 40,
      from: ARC_START,
      to: ARC_START + Math.PI * 1.5,
      amplitude: 3,
      wavelength: 18,
    });
    const all = points(path);
    const radii = all.map((point) => Math.hypot(point.x - 50, point.y - 50));
    expect(Math.max(...radii) - 40).toBeLessThanOrEqual(3.01);
    expect(40 - Math.min(...radii)).toBeLessThanOrEqual(3.01);
    // It really wobbles instead of staying on the centre line.
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(3);
  });

  it("puts a progress dot at the start when the fraction is tiny", () => {
    const path = wavyArcPath({
      cx: 50,
      cy: 50,
      radius: 40,
      ...fractionArc(0),
    });
    expect(path.startsWith("M")).toBe(true);
    expect(points(path)).toHaveLength(2);
  });
});

describe("fractionArc", () => {
  it("clamps to one full turn", () => {
    expect(fractionArc(0).to).toBe(ARC_START);
    expect(fractionArc(1).to).toBeCloseTo(ARC_START + Math.PI * 2, 5);
    expect(fractionArc(2).to).toBeCloseTo(ARC_START + Math.PI * 2, 5);
    expect(fractionArc(-1).to).toBe(ARC_START);
    expect(fractionArc(Number.NaN).to).toBe(ARC_START);
  });

  it("is half a turn at 50%", () => {
    expect(fractionArc(0.5).to).toBeCloseTo(ARC_START + Math.PI, 5);
  });
});

describe("ringPaths", () => {
  const geometry = {
    cx: 50,
    cy: 50,
    radius: 40,
    amplitude: 5,
    wavelength: 22,
    steps: 360,
  };

  it("draws the track as the same wavy line, not a plain circle", () => {
    // The old ring put a clean circle under the wavy arc; at 100% the circle
    // peeked out at every crest, so the ring read as two parallel lines.
    const { track } = ringPaths({ ...geometry, fraction: 1 });
    const radii = points(track).map((point) =>
      Math.hypot(point.x - 50, point.y - 50),
    );
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(5);
  });

  it("covers the track exactly when the update is complete", () => {
    const { track, progress } = ringPaths({ ...geometry, fraction: 1 });
    expect(progress).toBe(track);
  });

  it("keeps a partial fill on the track's own wave", () => {
    const { track, progress } = ringPaths({ ...geometry, fraction: 0.4 });
    const trackPoints = points(track);
    let cursor = 0;
    for (const point of points(progress)) {
      // Each progress point matches a track point exactly (same phase).
      while (
        cursor < trackPoints.length &&
        (Math.abs(trackPoints[cursor]!.x - point.x) > 0.01 ||
          Math.abs(trackPoints[cursor]!.y - point.y) > 0.01)
      ) {
        cursor += 1;
      }
      expect(cursor).toBeLessThan(trackPoints.length);
    }
  });
});
