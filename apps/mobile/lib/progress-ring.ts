//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Wave geometry for the update ring, kept pure so the shape can be tested
 * without SVG or a screen.
 *
 * Borrowed from androidx/androidx @ androidx-main (fetched 2026-12-13).
 * Licence: Apache-2.0, Copyright 2024 The Android Open Source Project.
 * https://www.apache.org/licenses/LICENSE-2.0
 * Ported from androidx.compose.material3 `CircularWavyProgressIndicator`:
 *   WavyProgressIndicator.kt
 *   https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/WavyProgressIndicator.kt
 *   internal/CircularWavyProgressModifiers.kt
 *   https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/internal/CircularWavyProgressModifiers.kt
 *   ProgressIndicator.kt (the indeterminate keyframes)
 *   https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/ProgressIndicator.kt
 *   tokens/CircularProgressIndicatorTokens.kt and tokens/ProgressIndicatorTokens.kt
 *
 * Taken from AndroidX — the constants and rules, not the code:
 *  - wavelength quantisation (`numVertices = max(5, round(2πr / wavelength))`,
 *    `CircularShapes.update`), which makes a whole number of waves fit the ring,
 *  - the amplitude ratio: `ActiveWaveAmplitude` 1.6 dp on a 4 dp stroke,
 *  - the default wavelength (15 dp on a 48 dp container, so ~10 crests at any
 *    size), the track/progress gap (4 dp, `TrackActiveSpace`), and the track
 *    being a plain circle cut as a segment around the active arc,
 *  - the wave speed (one wavelength per second, `waveSpeed = wavelength`),
 *  - the indeterminate sweep/rotation keyframes, easings and 6 s cycle,
 *  - the 300 ms determinate progress animation (`DurationLong2`), and that an
 *    indeterminate indicator lies still when accessibility asks for less motion.
 *
 * Rest is ours: the wave is a sine sampled along the arc, not a rounded polygon
 * star with a Morph, and its amplitude is tapered to zero at both ends of the
 * arc (Material keeps it uniform along the arc and gates it on total progress
 * instead). The taper is what makes the wave leave and rejoin the circular
 * track tangentially. See the component for the UI-thread plumbing.
 */

const TAU = Math.PI * 2;

/** Twelve o'clock, where a progress ring starts and (almost) ends. */
export const ARC_START = -Math.PI / 2;

/**
 * The Material 3 numbers this file is built on. Every one of them is quoted
 * from the upstream sources listed above; the comments name the symbol there.
 */
export const M3_WAVE = {
  /**
   * `WavyProgressIndicatorDefaults.CircularWavelength`: 15.dp on the 48.dp
   * `CircularContainerSize`. The ring therefore always shows ~10 crests,
   * whatever its size.
   */
  wavelengthRatio: 15 / 48,
  /**
   * `CircularProgressIndicatorTokens.ActiveWaveAmplitude` (1.6.dp) over
   * `ActiveThickness` (4.dp): the sine amplitude is 0.4 of the stroke, which
   * measures ~0.34 on the official reference image once antialiasing eats the
   * peak. So the wave's peak-to-trough is ~0.8 stroke widths.
   */
  amplitudeRatio: 1.6 / 4,
  /**
   * `CircularProgressIndicatorTokens.TrackActiveSpace` (4.dp) over
   * `TrackThickness` (4.dp): the gap scales with the stroke.
   */
  gapRatio: 1,
  /** `CircularAnimationProgressDuration`. */
  cycleMs: 6000,
  /** `MinCircularVertexCount`. */
  minWaves: 5,
  /**
   * `WavyProgressIndicatorDefaults.ProgressAnimationSpec`: `DurationLong2`.
   * Material eases it linearly; we ease out, see the component.
   */
  progressMs: 300,
  /** `ActiveWaveWavelength` crests per second, i.e. `waveSpeed = wavelength`. */
  waveSpeed: 1,
} as const;

/** The indeterminate spinner's timings, all from `ProgressIndicator.kt`. */
export const INDETERMINATE = {
  cycleMs: M3_WAVE.cycleMs,
  /** `CircularIndeterminateMinProgress`. */
  minProgress: 0.1,
  /** `CircularIndeterminateMaxProgress`. */
  maxProgress: 0.87,
  /** `CircularGlobalRotationDegreesTarget`: three turns per cycle. */
  globalRotationDegrees: 1080,
  /** `CircularIndeterminateBaseRotation`. */
  baseRotationDegrees: 90,
  /** `CircularAnimationAdditionalRotationDuration`. */
  stepMs: 300,
  /** `CircularAnimationAdditionalRotationDelay`. */
  holdMs: 1500,
} as const;

/** How many samples the sine gets per wavelength; 18 is smooth at ring sizes. */
const SAMPLES_PER_WAVE = 18;
const MIN_SAMPLES = 8;
/** Ceiling so a path never grows to a size that janks the UI thread. */
const MAX_SAMPLES = 540;
/** The most waves the sampler can resolve honestly. */
const MAX_WAVES = Math.floor(MAX_SAMPLES / SAMPLES_PER_WAVE);

/** Clamp to 0..1; anything non-finite becomes 0, like Material's coerceIn. */
export function clamp01(value: number): number {
  "worklet";
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Round for the path string: 2 decimals is 1/100 pt, far below a pixel. */
function round2(value: number): number {
  "worklet";
  return Math.round(value * 100) / 100;
}

/**
 * `CircularShapes.update`: the number of wave crests is an integer, so the
 * circumference always holds a whole number of waves and crests never crowd or
 * stretch around the seam. The requested wavelength is only a preference.
 */
export function quantiseWave(
  radius: number,
  requested: number,
): { wavelength: number; waves: number } {
  "worklet";
  const circumference = TAU * Math.max(0, radius);
  if (!(circumference > 0)) return { wavelength: 1, waves: M3_WAVE.minWaves };
  const preferred =
    Number.isFinite(requested) && requested > 0
      ? requested
      : circumference / 8;
  // More waves than the sampler can resolve would alias into noise, so the
  // count is capped by the sample budget rather than by the request.
  const waves = Math.min(
    MAX_WAVES,
    Math.max(M3_WAVE.minWaves, Math.round(circumference / preferred)),
  );
  return { wavelength: circumference / waves, waves };
}

/**
 * The sine amplitude for a Material amplitude `factor` of 0..1. Material's
 * `ActiveWaveAmplitude` token is 1.6 dp for a 4 dp stroke, so the wave is
 * 0.4 × the stroke; the star polygon it draws internally is rounded, and the
 * reference image measures ~0.34 × the stroke, close enough for a sine.
 */
export function waveAmplitude(stroke: number, factor = 1): number {
  "worklet";
  return Math.max(0, stroke) * M3_WAVE.amplitudeRatio * clamp01(factor);
}

/**
 * The centreline radius for a ring drawn in a `size × size` box.
 *
 * The stroke reaches `radius + stroke/2` and the wave pushes crests a further
 * `amplitude` out, so both have to be reserved or the crests are clipped flat by
 * the viewport — and because the wave travels, the flattened patches crawl
 * around the ring. The maximum amplitude is reserved always, not the current
 * one, so changing the `amplitude` prop (or reduced motion zeroing it) does not
 * resize the ring.
 */
export function ringRadius(size: number, stroke: number): number {
  "worklet";
  const half = Number.isFinite(size) ? Math.max(0, size) / 2 : 0;
  const width = Number.isFinite(stroke) ? Math.max(0, stroke) : 0;
  return Math.max(1, half - width / 2 - waveAmplitude(width, 1));
}

/**
 * The taper: 0 at either end of the arc, 1 once `taper` points inside. A
 * smoothstep so the wave grows out of the track with no kink at the join.
 */
export function taperEnvelope(s: number, arcLength: number, taper: number): number {
  "worklet";
  if (taper <= 0) return 1;
  const distance = Math.min(s, arcLength - s);
  const t = clamp01(distance / taper);
  return t * t * (3 - 2 * t);
}

/**
 * A plain circular arc as an SVG path. This is the whole track and also the
 * progress arc when there is no wave (amplitude 0), so a full turn does not
 * get approximated by line segments.
 */
export function circleArcPath(
  cx: number,
  cy: number,
  radius: number,
  from: number,
  to: number,
): string {
  "worklet";
  const span = to - from;
  if (!(span > 1e-6) || !(radius > 0)) return "";
  const r = round2(radius);
  const x0 = round2(cx + radius * Math.cos(from));
  const y0 = round2(cy + radius * Math.sin(from));
  const x1 = round2(cx + radius * Math.cos(to));
  const y1 = round2(cy + radius * Math.sin(to));
  if (span >= TAU - 1e-6) {
    // A single arc command with identical endpoints draws nothing, so a closed
    // circle is two half turns.
    const mid = from + Math.PI;
    const xm = round2(cx + radius * Math.cos(mid));
    const ym = round2(cy + radius * Math.sin(mid));
    return `M${x0} ${y0} A${r} ${r} 0 1 1 ${xm} ${ym} A${r} ${r} 0 1 1 ${x0} ${y0}`;
  }
  const large = span > Math.PI ? 1 : 0;
  return `M${x0} ${y0} A${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

export interface RingOptions {
  cx: number;
  cy: number;
  /** Centreline radius, i.e. `size / 2 - stroke / 2`. */
  radius: number;
  /** How much of the ring the active arc covers, 0..1. */
  sweep: number;
  /** Whole-drawing rotation in radians; 0 for a determinate ring. */
  rotation?: number;
  /** Preferred wavelength in points; quantised (see `quantiseWave`). */
  wavelength?: number;
  /** Material's `amplitude` parameter: 0 = circle, 1 = full wave. */
  amplitude?: number;
  /** Wave phase in periods. One period per second matches Material. */
  phase?: number;
  /** Stroke width in points; drives the gap when `gap` is not given. */
  stroke?: number;
  /** Gap between the active arc and the track, in points. */
  gap?: number;
}

/** The gap the track is cut back by, in points. */
function gapFor(stroke: number, gap?: number): number {
  "worklet";
  return gap === undefined ? stroke * M3_WAVE.gapRatio : Math.max(0, gap);
}

/**
 * The active arc: a sine that travels along the arc and is tapered to nothing
 * at both ends, so it joins the track instead of ending mid-crest.
 */
export function progressPath(options: RingOptions): string {
  "worklet";
  const { cx, cy, radius, sweep, rotation = 0 } = options;
  const covered = clamp01(sweep);
  if (!(covered > 0) || !(radius > 0) || !Number.isFinite(radius)) return "";

  const from = ARC_START + (Number.isFinite(rotation) ? rotation : 0);
  const to = from + covered * TAU;
  const { wavelength } = quantiseWave(
    radius,
    options.wavelength ?? radius * TAU / 8,
  );
  const amplitude = waveAmplitude(options.stroke ?? 0, options.amplitude);
  if (!(amplitude > 1e-4)) return circleArcPath(cx, cy, radius, from, to);

  const arcLength = covered * TAU * radius;
  const phase = Number.isFinite(options.phase)
    ? (options.phase as number) % 1
    : 0;
  // Half a wavelength at each end, shortened so a short arc still gets a crest.
  const taper = Math.min(wavelength * 0.5, arcLength / 2);
  const samples = Math.min(
    MAX_SAMPLES,
    Math.max(
      MIN_SAMPLES,
      Math.ceil((arcLength / wavelength) * SAMPLES_PER_WAVE),
    ),
  );

  let d = "";
  for (let index = 0; index <= samples; index += 1) {
    const s = (arcLength * index) / samples;
    const angle = from + s / radius;
    const envelope = taperEnvelope(s, arcLength, taper);
    const r =
      radius +
      amplitude *
        envelope *
        Math.sin((s / wavelength) * TAU - phase * TAU);
    const x = round2(cx + r * Math.cos(angle));
    const y = round2(cy + r * Math.sin(angle));
    d += `${index === 0 ? "M" : "L"}${x} ${y} `;
  }
  return d.trimEnd();
}

/**
 * The track: a plain circle — no wave, no scallops — cut back around the
 * active arc by Material's `trackSpacing` (`2 * strokeCapWidth + gapSize`,
 * i.e. `stroke + gap` with round caps) so the gold never touches the grey. At
 * sweep 0 the track is a closed circle, exactly as Material draws it before any
 * progress.
 */
export function trackPath(options: RingOptions): string {
  "worklet";
  const { cx, cy, radius, sweep, rotation = 0 } = options;
  if (!(radius > 0) || !Number.isFinite(radius)) return "";
  const covered = clamp01(sweep);
  const stroke = Math.max(0, options.stroke ?? 0);
  const pad = covered > 0 ? (stroke + gapFor(stroke, options.gap)) / radius : 0;
  const base = ARC_START + (Number.isFinite(rotation) ? rotation : 0);
  const from = base + covered * TAU + pad;
  const to = base + TAU - pad;
  if (!(to - from > 1e-4)) return "";
  return circleArcPath(cx, cy, radius, from, to);
}

/** Both strokes for a determinate ring at one instant. Handy for tests. */
export function ringPaths(
  options: Omit<RingOptions, "sweep"> & { fraction: number },
): { track: string; progress: string } {
  const { fraction, ...geometry } = options;
  const sweep = clamp01(fraction);
  return {
    track: trackPath({ ...geometry, sweep }),
    progress: progressPath({ ...geometry, sweep }),
  };
}

/* -------------------------------------------------------------------------- */
/* Indeterminate                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A cubic-bezier timing function, solved the way Material's easing does it.
 * Written out here so the indeterminate curves stay pure and testable.
 */
function bezierAt(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
): number {
  "worklet";
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  const curveX = (u: number) =>
    3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
  const curveY = (u: number) =>
    3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
  let u = t;
  for (let step = 0; step < 8; step += 1) {
    const x = curveX(u) - t;
    if (Math.abs(x) < 1e-5) return curveY(u);
    const slope =
      3 * (1 - u) * (1 - u) * x1 +
      6 * (1 - u) * u * (x2 - x1) +
      3 * u * u * (1 - x2);
    if (Math.abs(slope) < 1e-6) break;
    u -= x / slope;
  }
  // Bisection fallback keeps the mapping monotonic near flat ends.
  let low = 0;
  let high = 1;
  u = t;
  for (let step = 0; step < 20; step += 1) {
    const x = curveX(u);
    if (Math.abs(x - t) < 1e-5) break;
    if (x < t) low = u;
    else high = u;
    u = (low + high) / 2;
  }
  return curveY(u);
}

/** `MotionTokens.EasingStandardCubicBezier`. */
export function easeStandard(t: number): number {
  "worklet";
  return bezierAt(0.2, 0, 0, 1, t);
}

/** `MotionTokens.EasingEmphasizedDecelerateCubicBezier`. */
export function easeEmphasizedDecelerate(t: number): number {
  "worklet";
  return bezierAt(0.05, 0.7, 0.1, 1, t);
}

/** Compose's default keyframe easing (`Easing.FastOutSlowInEasing`). */
export function easeFastOutSlowIn(t: number): number {
  "worklet";
  return bezierAt(0.4, 0, 0.2, 1, t);
}

/**
 * `circularIndeterminateProgressAnimationSpec`: the swept arc grows from 10 %
 * to 87 % over the first half of the cycle and falls back in the second.
 */
export function indeterminateSweep(cycle: number): number {
  "worklet";
  const t = clamp01(cycle);
  const { minProgress, maxProgress } = INDETERMINATE;
  if (t <= 0.5) {
    return minProgress + (maxProgress - minProgress) * easeStandard(t * 2);
  }
  return maxProgress - (maxProgress - minProgress) * easeFastOutSlowIn((t - 0.5) * 2);
}

/**
 * `circularIndeterminateRotationAnimationSpec`: four eased 90° steps with a
 * hold between them, on top of the continuous global rotation. The keyframes in
 * `ProgressIndicator.kt` are 0→90 at 300 ms, hold to 1500, 90→180 at 1800,
 * hold to 3000, 180→270 at 3300, hold to 4500, 270→360 at 4800, hold to 6000.
 */
export function indeterminateStepRotation(ms: number): number {
  "worklet";
  const step = INDETERMINATE.stepMs;
  const hold = INDETERMINATE.holdMs;
  const t = Math.max(0, ms);
  if (t < step) return 90 * easeEmphasizedDecelerate(t / step);
  if (t < hold) return 90;
  if (t < hold + step) {
    return 90 + 90 * easeEmphasizedDecelerate((t - hold) / step);
  }
  if (t < hold * 2) return 180;
  if (t < hold * 2 + step) {
    return 180 + 90 * easeEmphasizedDecelerate((t - hold * 2) / step);
  }
  if (t < hold * 3) return 270;
  if (t < hold * 3 + step) {
    return 270 + 90 * easeEmphasizedDecelerate((t - hold * 3) / step);
  }
  return 360;
}

/** The indeterminate arc's sweep and rotation for a cycle position (0..1). */
export function indeterminateArc(cycle: number): {
  sweep: number;
  rotationDegrees: number;
} {
  "worklet";
  const t = clamp01(cycle);
  return {
    sweep: indeterminateSweep(t),
    rotationDegrees:
      INDETERMINATE.baseRotationDegrees +
      INDETERMINATE.globalRotationDegrees * t +
      indeterminateStepRotation(t * INDETERMINATE.cycleMs),
  };
}
