//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  ARC_START,
  circleArcPath,
  easeFastOutSlowIn,
  easeStandard,
  INDETERMINATE,
  indeterminateArc,
  indeterminateStepRotation,
  indeterminateSweep,
  M3_WAVE,
  progressPath,
  quantiseWave,
  ringPaths,
  ringRadius,
  taperEnvelope,
  trackPath,
  waveAmplitude,
} from "./progress-ring";

const TAU = Math.PI * 2;

/**
 * Pull the coordinate pairs back out of an SVG path. Handles the `M`/`L`
 * commands of a sampled wave and the `A` commands of the plain track, so the
 * geometry can be checked without a renderer.
 */
function pathPoints(path: string): Array<{ x: number; y: number }> {
  const tokens = path.match(/[A-Za-z]|-?\d*\.?\d+/g) ?? [];
  const points: Array<{ x: number; y: number }> = [];
  let command = "";
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] as string;
    if (/[A-Za-z]/.test(token)) {
      command = token;
      index += 1;
      continue;
    }
    if (command === "M" || command === "L") {
      points.push({
        x: Number(tokens[index]),
        y: Number(tokens[index + 1]),
      });
      index += 2;
    } else if (command === "A") {
      // rx ry x-axis-rotation large-arc-flag sweep-flag x y
      points.push({
        x: Number(tokens[index + 5]),
        y: Number(tokens[index + 6]),
      });
      index += 7;
    } else {
      index += 1;
    }
  }
  return points;
}

/** Distance of each point from the ring's centre. */
function radii(path: string, cx: number, cy: number): number[] {
  return pathPoints(path).map((point) =>
    Math.hypot(point.x - cx, point.y - cy),
  );
}

/** The wave's excursion from the centreline at each sample. */
function offsets(path: string, radius: number): number[] {
  return radii(path, 100, 100).map((r) => r - radius);
}

const GEOMETRY = { cx: 100, cy: 100, radius: 80, stroke: 10, gap: 10 };

describe("quantiseWave", () => {
  it("fits a whole number of waves on the circumference", () => {
    const circumference = 817;
    const radius = circumference / TAU;
    const { wavelength, waves } = quantiseWave(radius, 40);
    expect(Number.isInteger(waves)).toBe(true);
    expect(waves).toBe(20);
    // The requested wavelength is a preference, the actual one divides the ring.
    expect(wavelength * waves).toBeCloseTo(circumference, 6);
    expect(wavelength).toBeGreaterThanOrEqual(40);
    expect(wavelength).toBeLessThan(42);
  });

  it("snaps both up and down, so crests never crowd the seam", () => {
    const radius = 817 / TAU;
    expect(quantiseWave(radius, 41).waves).toBe(20);
    expect(quantiseWave(radius, 39).waves).toBe(21);
  });

  it("keeps Material's minimum of five waves", () => {
    const { waves } = quantiseWave(10, 1000);
    expect(waves).toBe(M3_WAVE.minWaves);
  });

  it("falls back to a sane wavelength when the request is nonsense", () => {
    const radius = 817 / TAU;
    const { wavelength, waves } = quantiseWave(radius, Number.NaN);
    expect(Number.isFinite(wavelength)).toBe(true);
    expect(Number.isInteger(waves)).toBe(true);
  });
});

describe("waveAmplitude", () => {
  it("is Material's ActiveWaveAmplitude ratio of the stroke", () => {
    // 1.6dp on a 4dp stroke.
    expect(waveAmplitude(10, 1)).toBeCloseTo(4, 6);
    expect(M3_WAVE.amplitudeRatio).toBeCloseTo(1.6 / 4, 6);
  });

  it("scales with the amplitude factor and clamps it", () => {
    expect(waveAmplitude(10, 0.5)).toBeCloseTo(2, 6);
    expect(waveAmplitude(10, 0)).toBe(0);
    expect(waveAmplitude(10, 4)).toBeCloseTo(4, 6);
    expect(waveAmplitude(0, 1)).toBe(0);
  });
});

describe("taperEnvelope", () => {
  it("is zero at both ends and full in the middle", () => {
    expect(taperEnvelope(0, 100, 20)).toBe(0);
    expect(taperEnvelope(100, 100, 20)).toBe(0);
    expect(taperEnvelope(50, 100, 20)).toBe(1);
    expect(taperEnvelope(10, 100, 20)).toBeCloseTo(0.5, 6);
    // Symmetric, and never below zero or above one.
    for (let s = 0; s <= 100; s += 5) {
      const e = taperEnvelope(s, 100, 20);
      expect(e).toBeGreaterThanOrEqual(0);
      expect(e).toBeLessThanOrEqual(1);
      expect(e).toBeCloseTo(taperEnvelope(100 - s, 100, 20), 6);
    }
  });
});

describe("progressPath", () => {
  it("departs from and rejoins the track: amplitude is zero at both ends", () => {
    const path = progressPath({ ...GEOMETRY, sweep: 0.5, wavelength: 50 });
    const wave = offsets(path, GEOMETRY.radius);
    expect(wave.length).toBeGreaterThan(20);
    expect(wave[0] as number).toBeCloseTo(0, 1);
    expect(wave.at(-1) as number).toBeCloseTo(0, 1);
    // Full amplitude is reached inside the arc, not at its ends.
    const peak = Math.max(...wave.map((value) => Math.abs(value)));
    expect(peak).toBeGreaterThan(waveAmplitude(GEOMETRY.stroke, 1) * 0.95);
    expect(peak).toBeLessThanOrEqual(waveAmplitude(GEOMETRY.stroke, 1) + 0.02);
  });

  it("rises to full amplitude only after the taper", () => {
    const path = progressPath({
      ...GEOMETRY,
      sweep: 0.5,
      wavelength: 50,
    });
    const points = pathPoints(path);
    const wave = offsets(path, GEOMETRY.radius);
    const arcLength = 0.5 * TAU * GEOMETRY.radius;
    const { wavelength } = quantiseWave(GEOMETRY.radius, 50);
    const taper = Math.min(wavelength * 0.5, arcLength / 2);
    // Every sample within one taper length of an end is damped.
    points.forEach((_, index) => {
      const s = (arcLength * index) / (points.length - 1);
      const distance = Math.min(s, arcLength - s);
      if (distance < taper * 0.5) {
        expect(Math.abs(wave[index] as number)).toBeLessThan(
          waveAmplitude(GEOMETRY.stroke, 1) * 0.6,
        );
      }
    });
  });

  it("closes the ring at 100% even with the taper", () => {
    const path = progressPath({ ...GEOMETRY, sweep: 1, phase: 0.3 });
    const points = pathPoints(path);
    const first = points[0] as { x: number; y: number };
    const last = points.at(-1) as { x: number; y: number };
    expect(last.x).toBeCloseTo(first.x, 2);
    expect(last.y).toBeCloseTo(first.y, 2);
    // Twelve o'clock, on the centreline.
    expect(first.x).toBeCloseTo(100, 2);
    expect(first.y).toBeCloseTo(20, 2);
  });

  it("draws nothing at 0%", () => {
    expect(progressPath({ ...GEOMETRY, sweep: 0 })).toBe("");
    expect(progressPath({ ...GEOMETRY, sweep: -1 })).toBe("");
  });

  it("clamps fractions outside 0..1", () => {
    const full = progressPath({ ...GEOMETRY, sweep: 1, phase: 0 });
    expect(progressPath({ ...GEOMETRY, sweep: 2, phase: 0 })).toBe(full);
    expect(progressPath({ ...GEOMETRY, sweep: 0.25 })).toBe(
      progressPath({ ...GEOMETRY, sweep: 0.25 }),
    );
  });

  it("never emits NaN or Infinity", () => {
    const cases = [
      { sweep: Number.NaN },
      { sweep: Number.POSITIVE_INFINITY },
      { sweep: 0.5, phase: Number.NaN },
      { sweep: 0.5, phase: Number.POSITIVE_INFINITY },
      { sweep: 0.5, wavelength: Number.NaN },
      { sweep: 0.5, amplitude: Number.NaN },
      { sweep: 0.5, rotation: Number.NaN },
      { sweep: 0.5, radius: Number.NaN },
    ];
    for (const options of cases) {
      const path = progressPath({ ...GEOMETRY, ...options });
      expect(path).not.toMatch(/NaN|Infinity/);
    }
  });

  it("draws a plain arc when the amplitude is zero", () => {
    const path = progressPath({ ...GEOMETRY, sweep: 0.5, amplitude: 0 });
    expect(path.startsWith("M")).toBe(true);
    expect(path).toContain("A");
    expect(path).not.toContain("L");
  });

  it("travels: the same envelope at phase 0 and phase 0.5, different shape", () => {
    const a = progressPath({ ...GEOMETRY, sweep: 0.6, phase: 0 });
    const b = progressPath({ ...GEOMETRY, sweep: 0.6, phase: 0.5 });
    expect(a).not.toBe(b);
    const waveA = offsets(a, GEOMETRY.radius);
    const waveB = offsets(b, GEOMETRY.radius);
    // Ends stay on the track in both frames.
    expect(waveA[0] as number).toBeCloseTo(0, 1);
    expect(waveB[0] as number).toBeCloseTo(0, 1);
    expect(waveA.at(-1) as number).toBeCloseTo(0, 1);
    expect(waveB.at(-1) as number).toBeCloseTo(0, 1);
    // Both reach the same amplitude; only the crest positions moved.
    const peakA = Math.max(...waveA.map(Math.abs));
    const peakB = Math.max(...waveB.map(Math.abs));
    expect(peakA).toBeCloseTo(peakB, 1);
  });

  it("is deterministic", () => {
    const options = { ...GEOMETRY, sweep: 0.42, phase: 0.17 };
    expect(progressPath(options)).toBe(progressPath({ ...options }));
  });
});

describe("trackPath", () => {
  it("is a plain circle, not a scalloped one", () => {
    const path = trackPath({ ...GEOMETRY, sweep: 0 });
    expect(path).toBe(
      circleArcPath(100, 100, GEOMETRY.radius, ARC_START, ARC_START + TAU),
    );
    for (const r of radii(path, 100, 100)) {
      expect(r).toBeCloseTo(GEOMETRY.radius, 1);
    }
  });

  it("is cut back around the active arc by stroke + gap", () => {
    const sweep = 0.4;
    const path = trackPath({ ...GEOMETRY, sweep });
    const points = pathPoints(path);
    const pad = (GEOMETRY.stroke + (GEOMETRY.gap as number)) / GEOMETRY.radius;
    const startsAt = ARC_START + sweep * TAU + pad;
    const endsAt = ARC_START + TAU - pad;
    const first = points[0] as { x: number; y: number };
    const last = points.at(-1) as { x: number; y: number };
    expect(first.x).toBeCloseTo(
      100 + GEOMETRY.radius * Math.cos(startsAt),
      1,
    );
    expect(first.y).toBeCloseTo(
      100 + GEOMETRY.radius * Math.sin(startsAt),
      1,
    );
    expect(last.x).toBeCloseTo(100 + GEOMETRY.radius * Math.cos(endsAt), 1);
    expect(last.y).toBeCloseTo(100 + GEOMETRY.radius * Math.sin(endsAt), 1);
  });

  it("disappears once the active arc covers the ring", () => {
    expect(trackPath({ ...GEOMETRY, sweep: 1 })).toBe("");
    expect(trackPath({ ...GEOMETRY, sweep: 0.99 })).toBe("");
  });
});

describe("ringRadius", () => {
  it("keeps the wave and the stroke inside the box", () => {
    for (const size of [120, 180, 240, 300, 420]) {
      for (const stroke of [4, 10, 16]) {
        const radius = ringRadius(size, stroke);
        const centre = size / 2;
        const peak = waveAmplitude(stroke, 1);
        // Analytic bound: the furthest a crest's outer edge can reach.
        expect(radius + peak + stroke / 2).toBeLessThanOrEqual(centre + 1e-9);
        // And the drawn geometry agrees, at a fraction past the taper.
        const { progress, track } = ringPaths({
          cx: centre,
          cy: centre,
          radius,
          stroke,
          fraction: 0.62,
          phase: 0.3,
          wavelength: size * M3_WAVE.wavelengthRatio,
        });
        const worst =
          Math.max(...radii(progress, centre, centre), ...radii(track, centre, centre)) +
          stroke / 2;
        expect(worst).toBeLessThanOrEqual(centre + 0.05);
      }
    }
  });

  it("does not change with the amplitude, so the ring never resizes", () => {
    // Reduced motion zeroes the amplitude; the radius must not follow it.
    const radius = ringRadius(300, 10);
    expect(radius).toBe(300 / 2 - 10 / 2 - waveAmplitude(10, 1));
    expect(radius).toBeGreaterThan(0);
  });

  it("stays positive for nonsense input", () => {
    for (const [size, stroke] of [
      [0, 0],
      [Number.NaN, 10],
      [100, Number.NaN],
      [10, 400],
    ] as const) {
      const radius = ringRadius(size, stroke);
      expect(Number.isFinite(radius)).toBe(true);
      expect(radius).toBeGreaterThan(0);
    }
  });
});

describe("ringPaths", () => {
  it("keeps the track circular while the progress waves", () => {
    const { track, progress } = ringPaths({ ...GEOMETRY, fraction: 0.5 });
    const trackRadii = radii(track, 100, 100);
    expect(Math.max(...trackRadii) - Math.min(...trackRadii)).toBeLessThan(0.05);
    const wave = offsets(progress, GEOMETRY.radius);
    expect(Math.max(...wave.map(Math.abs))).toBeGreaterThan(1);
  });
});

describe("indeterminate", () => {
  it("grows and shrinks the sweep over the six second cycle", () => {
    expect(indeterminateSweep(0)).toBeCloseTo(INDETERMINATE.minProgress, 6);
    expect(indeterminateSweep(0.5)).toBeCloseTo(
      INDETERMINATE.maxProgress,
      6,
    );
    expect(indeterminateSweep(1)).toBeCloseTo(INDETERMINATE.minProgress, 6);
    expect(indeterminateSweep(0.25)).toBeGreaterThan(
      INDETERMINATE.minProgress,
    );
    expect(indeterminateSweep(0.25)).toBeLessThan(INDETERMINATE.maxProgress);
  });

  it("steps the extra rotation in eased quarter turns", () => {
    expect(indeterminateStepRotation(0)).toBe(0);
    expect(indeterminateStepRotation(INDETERMINATE.stepMs)).toBeCloseTo(90, 4);
    expect(indeterminateStepRotation(1400)).toBeCloseTo(90, 6);
    expect(indeterminateStepRotation(INDETERMINATE.holdMs)).toBeCloseTo(90, 6);
    expect(
      indeterminateStepRotation(INDETERMINATE.stepMs + INDETERMINATE.holdMs),
    ).toBeCloseTo(180, 4);
    expect(indeterminateStepRotation(INDETERMINATE.holdMs * 2)).toBeCloseTo(
      180,
      6,
    );
    expect(indeterminateStepRotation(INDETERMINATE.holdMs * 3)).toBeCloseTo(
      270,
      6,
    );
    expect(
      indeterminateStepRotation(
        INDETERMINATE.holdMs * 3 + INDETERMINATE.stepMs,
      ),
    ).toBeCloseTo(360, 4);
  });

  it("rotates three and a bit turns per cycle and loops seamlessly", () => {
    const start = indeterminateArc(0).rotationDegrees;
    const end = indeterminateArc(1).rotationDegrees;
    expect(start).toBeCloseTo(INDETERMINATE.baseRotationDegrees, 6);
    expect(end - start).toBeCloseTo(
      INDETERMINATE.globalRotationDegrees + 360,
      6,
    );
    // Same frame modulo a whole turn, so the loop has no visible jump.
    expect(((end % 360) + 360) % 360).toBeCloseTo(
      ((start % 360) + 360) % 360,
      6,
    );
  });

  it("never rotates backwards", () => {
    let previous = -Infinity;
    for (let step = 0; step <= 600; step += 1) {
      const { rotationDegrees } = indeterminateArc(step / 600);
      expect(rotationDegrees).toBeGreaterThanOrEqual(previous);
      previous = rotationDegrees;
    }
  });

  it("keeps the arc wavy while it spins", () => {
    const { sweep, rotationDegrees } = indeterminateArc(0.3);
    const path = progressPath({
      ...GEOMETRY,
      sweep,
      rotation: (rotationDegrees * Math.PI) / 180,
      phase: 0.4,
    });
    const wave = offsets(path, GEOMETRY.radius);
    expect(wave[0] as number).toBeCloseTo(0, 1);
    expect(Math.max(...wave.map(Math.abs))).toBeGreaterThan(
      waveAmplitude(GEOMETRY.stroke, 1) * 0.5,
    );
  });
});

describe("easings", () => {
  it("maps 0 to 0 and 1 to 1 monotonically", () => {
    for (const ease of [easeStandard, easeFastOutSlowIn]) {
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      let previous = -1;
      for (let step = 0; step <= 100; step += 1) {
        const value = ease(step / 100);
        expect(value).toBeGreaterThanOrEqual(previous);
        previous = value;
      }
    }
  });

  it("is shaped, not linear", () => {
    expect(easeStandard(0.5)).not.toBeCloseTo(0.5, 2);
    expect(easeFastOutSlowIn(0.25)).toBeLessThan(0.25);
  });
});
