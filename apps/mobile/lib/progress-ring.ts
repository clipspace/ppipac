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
 *  - the amplitude ratio's starting point: `ActiveWaveAmplitude` 1.6 dp on a
 *    4 dp stroke (doubled here, see `M3_WAVE.amplitudeRatio`, because a 0.4
 *    ratio fuses the crest and trough bands at our stroke width),
 *  - the default wavelength (15 dp on a 48 dp container, so ~10 crests at any
 *    size), the track/progress gap (4 dp, `TrackActiveSpace`), and the track
 *    being a plain circle cut as a segment around the active arc,
 *  - the wave speed (one wavelength per second, `waveSpeed = wavelength`),
 *  - the indeterminate sweep/rotation keyframes, easings and 6 s cycle,
 *  - the 300 ms determinate progress animation (`DurationLong2`), and that an
 *    indeterminate indicator lies still when accessibility asks for less motion.
 *
 * Rest is ours: the wave is a sine sampled along the arc, not a rounded polygon
 * star with a Morph, and its amplitude is tapered to zero over the last quarter
 * wavelength at each end of the arc (Material keeps it uniform along the arc and
 * gates it on total progress instead). The taper is what makes the wave start
 * and end as a point on the circle instead of a chopped crest; a ring that has
 * closed has no ends and is drawn at full amplitude all the way round. See the
 * component for the UI-thread plumbing.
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
   * `ActiveThickness` (4.dp) is 0.4 in Material, but that is a *dp* figure for
   * a 48.dp container: the crest's band (`radius + A ± stroke/2`) and the
   * trough's band (`radius - A ± stroke/2`) then overlap whenever
   * `2 × A < stroke`, and at the update ring's 10 dp stroke a 0.4 × stroke
   * (4 dp) wave fused into one fat band whose only waviness was its outer edge.
   * 0.8 × stroke keeps `2 × A = 16 dp` clear of the 10 dp stroke, so the crests
   * stand proud of the track and the troughs separate from them.
   */
  amplitudeRatio: 1.6 / 2,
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

/**
 * Ours, not Material's: the limits that keep a wave legible instead of a
 * scribble. Both are enforced inside `quantiseWave` / `progressPath`, so a
 * caller asking for a silly amplitude or wavelength gets a sane ring rather
 * than a mangled one.
 */
export const WAVE_LIMITS = {
  /**
   * `2 × amplitude > stroke`: strictly, the crest and trough bands are two
   * separate limbs of the stroke. Below it they merge, which is what "the waves
   * are too small" looked like. This is the floor the amplitude ratio above
   * has to clear.
   */
  minAmplitudePerStroke: 0.5,
  /**
   * A crest must not fold into its neighbour: keep at least four stroke widths
   * between crests. At the update ring's 10 dp stroke that is a 40 dp
   * wavelength, i.e. ~21 crests at most on a 300 dp ring.
   */
  minWavelengthPerStroke: 4,
  /**
   * `d(r)/d(arc) = 2π A / λ`, the steepest the wave ever travels radially.
   * Above 1 (45°) it reads as a scribble, so the amplitude is clamped rather
   * than letting a short wavelength turn the ring into a saw.
   */
  maxSlope: 1,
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

/**
 * How many samples the sine gets per wavelength. 18 (a sample every 20° of
 * phase) left only four or five vertices across a crest, so each crest was a
 * couple of straight segments meeting at a corner — with the default *miter*
 * join that threw a spike out of every crest and trough, which read as
 * something poking through the wave. 36 halves the chord length and, together
 * with `strokeLinejoin="round"`, makes the sine smooth.
 */
const SAMPLES_PER_WAVE = 36;
const MIN_SAMPLES = 8;
/** Ceiling so a path never grows to a size that janks the UI thread. */
const MAX_SAMPLES = 1080;
/** The most waves the sampler can resolve honestly — the spec's 30-wave cap. */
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
 *
 * `minimum` (ours) is a hard floor in points: a crest must not fold into its
 * neighbour, so the ring gets fewer crests rather than overlapping ones.
 */
export function quantiseWave(
  radius: number,
  requested: number,
  minimum = 0,
): { wavelength: number; waves: number } {
  "worklet";
  const circumference = TAU * Math.max(0, radius);
  if (!(circumference > 0)) return { wavelength: 1, waves: M3_WAVE.minWaves };
  const preferred =
    Number.isFinite(requested) && requested > 0
      ? requested
      : circumference / 8;
  const ceiling =
    Number.isFinite(minimum) && minimum > 0
      ? Math.floor(circumference / minimum)
      : MAX_WAVES;
  // More waves than the sampler can resolve would alias into noise, and more
  // than the minimum wavelength allows would fold, so both cap the count. The
  // fold guard outranks `minWaves`: a ring too small for five crests gets fewer.
  const waves = Math.max(
    1,
    Math.min(MAX_WAVES, ceiling, Math.max(M3_WAVE.minWaves, Math.round(circumference / preferred))),
  );
  return { wavelength: circumference / waves, waves };
}

/**
 * The sine amplitude for a Material amplitude `factor` of 0..1: 0.8 × the
 * stroke (see `M3_WAVE.amplitudeRatio` for why it is doubled from Material's
 * 1.6 dp / 4 dp). The crest's band and the trough's band then sit 0.6 stroke
 * widths apart instead of overlapping.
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
 * The clear radius inside the wave's troughs — the largest circle nothing is
 * drawn in. Text placed wider than this sits under the gold, and because the
 * copy is painted after the ring it would cover the wave instead of the other
 * way round.
 */
export function ringInnerRadius(size: number, stroke: number): number {
  "worklet";
  const width = Number.isFinite(stroke) ? Math.max(0, stroke) : 0;
  return Math.max(
    1,
    ringRadius(size, width) - waveAmplitude(width, 1) - width / 2,
  );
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
  const stroke = Math.max(0, options.stroke ?? 0);
  const { wavelength } = quantiseWave(
    radius,
    options.wavelength ?? (radius * TAU) / 8,
    stroke * WAVE_LIMITS.minWavelengthPerStroke,
  );
  const requestedAmplitude = waveAmplitude(stroke, options.amplitude);
  // `d(r)/d(arc) = 2πA/λ`: clamp the amplitude so a short wavelength cannot saw
  // the ring into a scribble. Above 45° of travel the wave stops reading.
  const amplitude = Math.min(
    requestedAmplitude,
    (wavelength * WAVE_LIMITS.maxSlope) / TAU,
  );
  if (!(amplitude > 1e-4)) return circleArcPath(cx, cy, radius, from, to);

  const arcLength = covered * TAU * radius;
  const phase = Number.isFinite(options.phase)
    ? (options.phase as number) % 1
    : 0;
  // A quarter wavelength at each end, not half: with half, the first crest of
  // the arc only reached 50 % of its height and the arc read as a wave being
  // wiped out rather than one being drawn. A quarter wavelength is still long
  // enough that the wave grows out of the circle without a kink.
  //
  // A ring that has closed is a loop with no ends at all (the crest count is a
  // whole number, so the last sample lands back on the first), and tapering it
  // left a flat notch at twelve o'clock on a finished download.
  const closed = covered >= 1 - 1e-6;
  const taper = closed ? 0 : Math.min(wavelength * 0.25, arcLength / 2);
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
