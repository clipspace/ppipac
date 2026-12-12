//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Geometry for the update ring, kept pure so the shape can be tested without
 * SVG or a screen.
 *
 * The progress arc is not a plain circle: the radius wobbles along the arc, so
 * the stroke reads as a wavy line the way the reference updater does it. The
 * track underneath stays a clean circle.
 */

const TAU = Math.PI * 2;

/** Twelve o'clock, the usual place for a progress ring to start. */
export const ARC_START = -Math.PI / 2;

export interface ArcOptions {
  cx: number;
  cy: number;
  /** Radius of the wobble's centre line. */
  radius: number;
  /** Radians. */
  from: number;
  /** Radians; may be less than `from` for a counter-clockwise sweep. */
  to: number;
  /** How far the stroke swings in and out; 0 draws a clean circle. */
  amplitude?: number;
  /** Distance along the arc for one full wobble, in points. */
  wavelength?: number;
  /** Samples per full turn; more is smoother but heavier. */
  steps?: number;
}

/** Build an SVG path for one arc, wobbling along its length. */
export function wavyArcPath({
  cx,
  cy,
  radius,
  from,
  to,
  amplitude = 0,
  wavelength = 24,
  steps = 360,
}: ArcOptions): string {
  const span = to - from;
  const count = Math.max(1, Math.ceil((Math.abs(span) / TAU) * steps));
  const parts: string[] = [];
  for (let index = 0; index <= count; index += 1) {
    const t = index / count;
    const angle = from + span * t;
    const turns =
      amplitude === 0 || wavelength <= 0
        ? 0
        : ((angle - from) * radius) / wavelength;
    const r = radius + amplitude * Math.sin(turns * TAU);
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    parts.push(`${index === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return parts.join(" ");
}

/** The sweep for a 0..1 fraction, starting at twelve o'clock. */
export function fractionArc(fraction: number): { from: number; to: number } {
  const clamped = Number.isFinite(fraction)
    ? Math.min(1, Math.max(0, fraction))
    : 0;
  return { from: ARC_START, to: ARC_START + TAU * clamped };
}

/**
 * The two strokes of the ring: the full track and the filled part.
 *
 * They must share the same geometry. The track used to be a clean circle under
 * a wavy arc, so at 100% the circle showed through at every crest and trough of
 * the wobble and the ring looked like two parallel lines. With the track waving
 * in the same phase, `progress` at fraction 1 is byte-for-byte `track` and the
 * gold simply covers it.
 */
export function ringPaths(
  options: Omit<ArcOptions, "from" | "to"> & { fraction: number },
): { track: string; progress: string } {
  const { fraction, ...geometry } = options;
  return {
    track: wavyArcPath({ ...geometry, ...fractionArc(1) }),
    progress: wavyArcPath({ ...geometry, ...fractionArc(fraction) }),
  };
}
