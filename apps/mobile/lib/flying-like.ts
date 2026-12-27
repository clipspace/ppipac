/**
 * Pure timeline, geometry and request bus for the TikTok-style flying heart.
 *
 * `components/flying-like-overlay.tsx` renders the exact same numbers on the
 * UI thread; keeping the sampling here means the motion can be unit tested
 * without React Native or Reanimated.
 *
 * One flight (default 560 ms total, 96 dp base glyph):
 *
 *   appear   0 →  90 ms   at `from`, scale 0.20 → 1.18 → 1.00, opacity 0 → 1
 *   hold    90 → 140 ms   parked at `from`, scale 1.00 (the big landing beat)
 *   fly    140 → 520 ms   quadratic Bezier arc to `to`,
 *                         scale 1.00 → 0.30, opacity 1 → 0.9 and then
 *                         fades to 0 across the last 70 ms
 *   tail   520 → 560 ms   parked at `to`, opacity 0, scale 0.30 → 0.26
 *
 * The glyph appears large at the tap and shrinks while it flies so it lands
 * at roughly the size of the rail heart / reaction chip (~29 dp). The control
 * point is pushed 38 dp away from the straight line, biased upward so the
 * heart visibly arcs instead of sliding. A few flights can be alive at once
 * (up to 6); rapid taps append instead of overwriting.
 */

export interface FlyingLikePoint {
  x: number;
  y: number;
}

export interface FlyingLikeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlyingLikePath {
  from: FlyingLikePoint;
  to: FlyingLikePoint;
  /** Perpendicular / upward bow in dp. Defaults to 38. */
  arcHeight?: number;
  /**
   * Optional explicit Bezier control point (e.g. after clamping to screen
   * bounds). When omitted it is derived from `from`, `to` and `arcHeight`.
   */
  control?: FlyingLikePoint;
}

export interface FlyingLikeBounds {
  width: number;
  height: number;
}

export type FlyingLikePhase = "appear" | "hold" | "fly" | "landed";

export interface FlyingLikeFrame {
  phase: FlyingLikePhase;
  /** Glyph centre, in the same space as `from` / `to`. */
  x: number;
  y: number;
  scale: number;
  opacity: number;
  /** Subtle tilt in degrees. */
  rotation: number;
}

export const FLYING_LIKE_TIMELINE = {
  appear: 90,
  hold: 50,
  fly: 380,
  tail: 40,
  /** Last part of the fly phase in which the heart fades out. */
  fadeTailMs: 70,
  /** Fraction of the appear phase where the overshoot peak is reached. */
  peakAt: 0.6,
  arcHeight: 38,
  size: 96,
  scale: {
    from: 0.2,
    peak: 1.18,
    settle: 1.0,
    land: 0.3,
    gone: 0.26,
  },
  opacity: {
    from: 0,
    peak: 1,
    fade: 0.9,
    gone: 0,
  },
  rotation: {
    from: -6,
    to: 7,
  },
} as const;

export const FLYING_LIKE_APPEAR_MS = FLYING_LIKE_TIMELINE.appear;
export const FLYING_LIKE_HOLD_MS = FLYING_LIKE_TIMELINE.hold;
export const FLYING_LIKE_FLY_MS = FLYING_LIKE_TIMELINE.fly;
export const FLYING_LIKE_TAIL_MS = FLYING_LIKE_TIMELINE.tail;
/** End of the fly phase: the flight has reached the target and can pulse it. */
export const FLYING_LIKE_ARRIVE_MS =
  FLYING_LIKE_APPEAR_MS + FLYING_LIKE_HOLD_MS + FLYING_LIKE_FLY_MS;
/** Whole flight including the short landing tail. */
export const FLYING_LIKE_MS =
  FLYING_LIKE_ARRIVE_MS + FLYING_LIKE_TAIL_MS;
export const FLYING_LIKE_SIZE = FLYING_LIKE_TIMELINE.size;
export const FLYING_LIKE_ARC_HEIGHT = FLYING_LIKE_TIMELINE.arcHeight;
export const FLYING_LIKE_MAX_CONCURRENT = 6;
/** Closer than this, a "flight" would be a jitter: pulse the target instead. */
export const FLYING_LIKE_MIN_DISTANCE = 16;
/** When `to` is omitted, the heart floats up by this much. */
export const FLYING_LIKE_DEFAULT_RISE = 140;

/**
 * Largest visual radius of the flying glyph in dp: half the glyph box scaled
 * by the appear overshoot (96 * 1.18 / 2 = 56.64 dp). The overlay keeps the
 * glyph centre at least this far from every edge so the pop is never clipped.
 */
export function flyingLikeVisualRadius(
  size: number = FLYING_LIKE_SIZE,
): number {
  const base = Number.isFinite(size) && size > 0 ? size : FLYING_LIKE_SIZE;
  return (base * FLYING_LIKE_TIMELINE.scale.peak) / 2;
}

export const FLYING_LIKE_VISUAL_RADIUS = flyingLikeVisualRadius();

export const DEFAULT_FLYING_LIKE_PATH: FlyingLikePath = {
  from: { x: 0, y: 0 },
  to: { x: 100, y: 0 },
};

export function isValidFlyingLikePoint(
  point: FlyingLikePoint | null | undefined,
): point is FlyingLikePoint {
  return Boolean(
    point && Number.isFinite(point.x) && Number.isFinite(point.y),
  );
}

export function isValidFlyingLikeRect(
  rect: FlyingLikeRect | null | undefined,
): rect is FlyingLikeRect {
  return Boolean(
    rect &&
      Number.isFinite(rect.x) &&
      Number.isFinite(rect.y) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0,
  );
}

export function centerOfFlyingLikeRect(rect: FlyingLikeRect): FlyingLikePoint {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

export function flyingLikeDistance(
  a: FlyingLikePoint,
  b: FlyingLikePoint,
): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function defaultFlyingLikeTarget(
  from: FlyingLikePoint,
): FlyingLikePoint {
  return { x: from.x, y: from.y - FLYING_LIKE_DEFAULT_RISE };
}

function clampFlyingLikeAxis(
  value: number,
  extent: number,
  radius: number,
): number {
  if (!Number.isFinite(extent) || extent <= 0) return value;
  // The glyph is wider than the bounds on this axis: centre it gracefully
  // instead of producing an inverted clamp range.
  if (extent <= radius * 2) return extent / 2;
  if (!Number.isFinite(value)) return extent / 2;
  return Math.min(extent - radius, Math.max(radius, value));
}

/**
 * Clamp a glyph centre so the full peak-size glyph stays inside `bounds`
 * (0..width, 0..height). Each axis keeps a margin of `radius` (defaults to
 * the peak visual radius); an axis narrower than the glyph centres instead.
 */
export function clampFlyingLikePoint(
  point: FlyingLikePoint,
  bounds: FlyingLikeBounds,
  radius: number = FLYING_LIKE_VISUAL_RADIUS,
): FlyingLikePoint {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  return {
    x: clampFlyingLikeAxis(point.x, bounds?.width ?? 0, safeRadius),
    y: clampFlyingLikeAxis(point.y, bounds?.height ?? 0, safeRadius),
  };
}

/**
 * Clamp both ends of a flight and its arc control point into `bounds` inset
 * by the peak glyph radius. A quadratic Bezier lies in the convex hull of its
 * three control points, so with all three inside the inset rectangle every
 * frame of the flight (whose scale never exceeds the peak) stays unclipped.
 */
export function clampFlyingLikePath(
  path: FlyingLikePath,
  bounds: FlyingLikeBounds,
  radius: number = FLYING_LIKE_VISUAL_RADIUS,
): FlyingLikePath {
  const from = clampFlyingLikePoint(path.from, bounds, radius);
  const to = clampFlyingLikePoint(path.to, bounds, radius);
  const control = clampFlyingLikePoint(
    flyingLikeControlPoint(
      from,
      to,
      path.arcHeight ?? FLYING_LIKE_ARC_HEIGHT,
    ),
    bounds,
    radius,
  );
  return { ...path, from, to, control };
}

export function normalizeFlyingLikeDuration(durationMs?: number): number {
  if (
    typeof durationMs !== "number" ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  ) {
    return FLYING_LIKE_MS;
  }
  return Math.max(120, Math.min(3000, durationMs));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

/** Mirrors Reanimated's `Easing.out(Easing.cubic)`. */
function easeOutCubic(t: number): number {
  const inverse = 1 - t;
  return 1 - inverse * inverse * inverse;
}

/** Mirrors Reanimated's `Easing.in(Easing.quad)`. */
function easeInQuad(t: number): number {
  return t * t;
}

function quadraticBezier(from: number, control: number, to: number, t: number) {
  const inverse = 1 - t;
  return (
    inverse * inverse * from + 2 * inverse * t * control + t * t * to
  );
}

/**
 * Control point for the flight arc: the midpoint pushed along the upward
 * perpendicular by `arcHeight`. Nearly vertical segments blend in the plain
 * "up" vector so the heart still bows instead of travelling dead straight.
 */
export function flyingLikeControlPoint(
  from: FlyingLikePoint,
  to: FlyingLikePoint,
  arcHeight: number = FLYING_LIKE_ARC_HEIGHT,
): FlyingLikePoint {
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const height = Number.isFinite(arcHeight) ? arcHeight : FLYING_LIKE_ARC_HEIGHT;
  if (length < 1e-6) {
    return { x: midX, y: midY - height };
  }
  // Perpendicular, flipped so its vertical component points up (negative y).
  let nx = -dy / length;
  let ny = dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  if (ny > -0.25) {
    // Nearly vertical: mostly straight up, with a slight side bow.
    nx = nx * 0.3;
    ny = ny * 0.3 - 0.7;
    const norm = Math.hypot(nx, ny) || 1;
    nx /= norm;
    ny /= norm;
  }
  return { x: midX + nx * height, y: midY + ny * height };
}

/**
 * The flight at `elapsedMs`. Clamped at both ends, so a late frame reads as
 * the finished flight instead of NaN. A reduced-motion caller should use
 * `flyingLikeFrame` instead.
 */
export function sampleFlyingLike(
  elapsedMs: number,
  path: FlyingLikePath = DEFAULT_FLYING_LIKE_PATH,
  durationMs: number = FLYING_LIKE_MS,
): FlyingLikeFrame {
  const totalMs = normalizeFlyingLikeDuration(durationMs);
  const scaleDuration = totalMs / FLYING_LIKE_MS;
  const appearMs = FLYING_LIKE_APPEAR_MS * scaleDuration;
  const holdMs = FLYING_LIKE_HOLD_MS * scaleDuration;
  const flyMs = FLYING_LIKE_FLY_MS * scaleDuration;
  const tailMs = FLYING_LIKE_TAIL_MS * scaleDuration;
  const flyStartMs = appearMs + holdMs;
  const arriveMs = flyStartMs + flyMs;

  const elapsed = Number.isFinite(elapsedMs)
    ? Math.max(0, Math.min(totalMs, elapsedMs))
    : elapsedMs > 0
      ? totalMs
      : 0;

  const { from, to } = path;
  const control =
    path.control && isValidFlyingLikePoint(path.control)
      ? path.control
      : flyingLikeControlPoint(
          from,
          to,
          path.arcHeight ?? FLYING_LIKE_ARC_HEIGHT,
        );

  if (elapsed < appearMs) {
    const peakAt = appearMs * FLYING_LIKE_TIMELINE.peakAt;
    const opacityP = easeOutCubic(clamp01(elapsed / Math.max(1, peakAt)));
    const scale =
      elapsed < peakAt
        ? lerp(
            FLYING_LIKE_TIMELINE.scale.from,
            FLYING_LIKE_TIMELINE.scale.peak,
            easeOutCubic(clamp01(elapsed / Math.max(1, peakAt))),
          )
        : lerp(
            FLYING_LIKE_TIMELINE.scale.peak,
            FLYING_LIKE_TIMELINE.scale.settle,
            easeOutCubic(
              clamp01((elapsed - peakAt) / Math.max(1, appearMs - peakAt)),
            ),
          );
    return {
      phase: "appear",
      x: from.x,
      y: from.y,
      scale,
      opacity: lerp(
        FLYING_LIKE_TIMELINE.opacity.from,
        FLYING_LIKE_TIMELINE.opacity.peak,
        opacityP,
      ),
      rotation: 0,
    };
  }

  if (elapsed < flyStartMs) {
    return {
      phase: "hold",
      x: from.x,
      y: from.y,
      scale: FLYING_LIKE_TIMELINE.scale.settle,
      opacity: FLYING_LIKE_TIMELINE.opacity.peak,
      rotation: 0,
    };
  }

  if (elapsed < arriveMs) {
    const raw = clamp01((elapsed - flyStartMs) / Math.max(1, flyMs));
    const q = easeOutCubic(raw);
    const fadeStart =
      1 - FLYING_LIKE_TIMELINE.fadeTailMs / FLYING_LIKE_TIMELINE.fly;
    const opacity =
      raw <= fadeStart
        ? lerp(
            FLYING_LIKE_TIMELINE.opacity.peak,
            FLYING_LIKE_TIMELINE.opacity.fade,
            raw / fadeStart,
          )
        : lerp(
            FLYING_LIKE_TIMELINE.opacity.fade,
            FLYING_LIKE_TIMELINE.opacity.gone,
            easeInQuad(clamp01((raw - fadeStart) / (1 - fadeStart))),
          );
    return {
      phase: "fly",
      x: quadraticBezier(from.x, control.x, to.x, q),
      y: quadraticBezier(from.y, control.y, to.y, q),
      scale: lerp(
        FLYING_LIKE_TIMELINE.scale.settle,
        FLYING_LIKE_TIMELINE.scale.land,
        q,
      ),
      opacity,
      rotation: lerp(
        FLYING_LIKE_TIMELINE.rotation.from,
        FLYING_LIKE_TIMELINE.rotation.to,
        q,
      ),
    };
  }

  const tail = clamp01((elapsed - arriveMs) / Math.max(1, tailMs));
  return {
    phase: "landed",
    x: to.x,
    y: to.y,
    scale: lerp(
      FLYING_LIKE_TIMELINE.scale.land,
      FLYING_LIKE_TIMELINE.scale.gone,
      tail,
    ),
    opacity: FLYING_LIKE_TIMELINE.opacity.gone,
    rotation: FLYING_LIKE_TIMELINE.rotation.to,
  };
}

/**
 * Reduced motion drops the flight entirely: `null` means "render nothing",
 * and the caller pulses the target instead. The chip / bubble feedback remains.
 */
export function flyingLikeFrame(
  elapsedMs: number,
  reducedMotion: boolean,
  path: FlyingLikePath = DEFAULT_FLYING_LIKE_PATH,
  durationMs: number = FLYING_LIKE_MS,
): FlyingLikeFrame | null {
  if (reducedMotion) return null;
  return sampleFlyingLike(elapsedMs, path, durationMs);
}

/** Keep at most `max` live flights; a newer request evicts the oldest. */
export function appendFlyingLike<T extends { id: number }>(
  flights: readonly T[],
  flight: T,
  max: number = FLYING_LIKE_MAX_CONCURRENT,
): T[] {
  const limit = Math.max(1, Math.floor(Number.isFinite(max) ? max : 1));
  const next = [...flights, flight];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** One request: "fly this emoji from here to there". */
export interface FlyingLikeRequest {
  from: FlyingLikePoint;
  /** Defaults to straight above `from` by 140 dp. */
  to?: FlyingLikePoint;
  /** Defaults to ❤️. */
  emoji?: string;
  /** Total flight length in ms; defaults to 560. */
  duration?: number;
  /** Called once the heart has reached the target (end of the fly phase). */
  onArrive?: () => void;
}

type FlyingLikeListener = (request: FlyingLikeRequest) => void;

/**
 * Module-level bus so FlashList rows and chat bubbles can request a flight
 * without threading refs through every parent. The overlay subscribes once at
 * the workspace root.
 */
const listeners = new Set<FlyingLikeListener>();

export function subscribeFlyingLikes(
  listener: FlyingLikeListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Notifies every mounted overlay. Returns the number of overlays reached. */
export function fireFlyingLike(request: FlyingLikeRequest): number {
  if (!isValidFlyingLikePoint(request.from)) return 0;
  if (request.to !== undefined && !isValidFlyingLikePoint(request.to)) return 0;
  const emoji = request.emoji ?? "❤️";
  if (!emoji) return 0;
  const normalized: FlyingLikeRequest = {
    ...request,
    from: { x: request.from.x, y: request.from.y },
    to: request.to ? { x: request.to.x, y: request.to.y } : undefined,
    emoji,
  };
  for (const listener of [...listeners]) listener(normalized);
  return listeners.size;
}

/** Window rects of reaction chips, keyed by message + emoji, for sheet flights. */
const chipRects = new Map<string, Map<object, FlyingLikeRect>>();

/** Key used when a caller does not identify the chip instance that measured. */
const DEFAULT_RECT_OWNER: object = {};

function chipKey(messageId: string, emojiKey: string): string {
  return `${messageId}\u0000${emojiKey}`;
}

type ChipRectListener = (messageId: string, emojiKey: string, rect: FlyingLikeRect) => void;
const chipRectListeners = new Set<ChipRectListener>();

export function subscribeReactionChipRects(
  listener: ChipRectListener,
): () => void {
  chipRectListeners.add(listener);
  return () => {
    chipRectListeners.delete(listener);
  };
}

export function rememberReactionChipRect(
  messageId: string,
  emojiKey: string,
  rect: FlyingLikeRect | null | undefined,
  owner: object = DEFAULT_RECT_OWNER,
): void {
  if (!messageId || !emojiKey || !isValidFlyingLikeRect(rect)) return;
  const copy = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  const key = chipKey(messageId, emojiKey);
  let owners = chipRects.get(key);
  if (!owners) {
    owners = new Map();
    chipRects.set(key, owners);
  }
  // Re-insert so this owner's rect becomes the latest one for the key.
  owners.delete(owner);
  owners.set(owner, copy);
  for (const listener of [...chipRectListeners]) {
    listener(messageId, emojiKey, { ...copy });
  }
}

export function forgetReactionChipRect(
  messageId: string,
  emojiKey: string,
  owner: object = DEFAULT_RECT_OWNER,
): void {
  const key = chipKey(messageId, emojiKey);
  const owners = chipRects.get(key);
  if (!owners) return;
  owners.delete(owner);
  if (owners.size === 0) chipRects.delete(key);
}

export function forgetReactionChipRects(messageId: string): void {
  const prefix = `${messageId}\u0000`;
  for (const key of [...chipRects.keys()]) {
    if (key.startsWith(prefix)) chipRects.delete(key);
  }
}

export function reactionChipRect(
  messageId: string,
  emojiKey: string,
): FlyingLikeRect | null {
  const owners = chipRects.get(chipKey(messageId, emojiKey));
  if (!owners || owners.size === 0) return null;
  let latest: FlyingLikeRect | null = null;
  for (const rect of owners.values()) latest = rect;
  return latest ? { ...latest } : null;
}

/** Landing pulses for chips, keyed by message + emoji. */
const chipPulseHandlers = new Map<string, Set<() => void>>();

export function subscribeReactionChipPulse(
  messageId: string,
  emojiKey: string,
  handler: () => void,
): () => void {
  const key = chipKey(messageId, emojiKey);
  let handlers = chipPulseHandlers.get(key);
  if (!handlers) {
    handlers = new Set();
    chipPulseHandlers.set(key, handlers);
  }
  handlers.add(handler);
  return () => {
    const current = chipPulseHandlers.get(key);
    if (!current) return;
    current.delete(handler);
    if (current.size === 0) chipPulseHandlers.delete(key);
  };
}

/** Pulse the mounted chip for this message + emoji; returns handlers reached. */
export function pulseReactionChip(messageId: string, emojiKey: string): number {
  const handlers = chipPulseHandlers.get(chipKey(messageId, emojiKey));
  if (!handlers || handlers.size === 0) return 0;
  for (const handler of [...handlers]) handler();
  return handlers.size;
}
