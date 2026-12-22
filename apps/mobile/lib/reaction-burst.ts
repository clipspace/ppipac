/**
 * Timeline for the reaction burst: the heart that pops out of a message when a
 * reaction lands.
 *
 * Everything here is pure arithmetic so it can be unit tested without React
 * Native or Reanimated. `components/reaction-burst.tsx` renders from the same
 * numbers, and `TIMELINE` is the only place to tune them.
 *
 * Shape of one burst (all axis values are at their key frame):
 *
 *   pop    0 → 260 ms   scale 0.2 → 1.06, opacity 0 → 1, lift 0 → -10
 *   settle 260 → 400    scale 1.06 → 1.00, lift -10 → -14
 *   hold   400 → 660    scale 1.00, opacity 1, lift -14
 *   fade   660 → 840    scale 1.00 → 0.94, opacity 1 → 0, lift -14 → -17
 *
 * The overshoot lives in the `peak` scale: the burst is *not* a spring that
 * rings, it rises on a decelerating curve and settles once. `motion.ts` reserves
 * springs for things a finger is holding; a reaction is an arrival, so this
 * uses timed segments with cubic easing.
 */

export const TIMELINE = {
  /** Milliseconds per phase. Summed into `BURST_MS`. */
  pop: 260,
  settle: 140,
  hold: 260,
  fade: 180,
  scale: {
    /** First frame: almost nothing yet. */
    from: 0.2,
    /** Overshoot past 1.0 at the end of the pop. */
    peak: 1.06,
    /** Resting size while the chip is readable. */
    rest: 1,
    /** Slightly smaller as it leaves, so the fade reads as a release. */
    gone: 0.94,
  },
  opacity: {
    from: 0,
    peak: 1,
    rest: 1,
    gone: 0,
  },
  /** Vertical offset in dp; negative rises. */
  lift: {
    from: 0,
    peak: -10,
    rest: -14,
    gone: -17,
  },
} as const;

/** End of the pop, measured from the start of the burst. */
export const BURST_PEAK_MS = TIMELINE.pop;

/** End of the settle, measured from the start of the burst. */
export const BURST_SETTLE_MS = TIMELINE.pop + TIMELINE.settle;

/** End of the hold, measured from the start of the burst. */
export const BURST_HOLD_END_MS = BURST_SETTLE_MS + TIMELINE.hold;

/** Whole burst, measured from the start of the burst. */
export const BURST_MS = BURST_HOLD_END_MS + TIMELINE.fade;

/** Default glyph box in dp. The emoji is drawn at this font size. */
export const BURST_SIZE = 20;

/** Keeps the burst off the very edge of the screen when the bubble is there. */
export const BURST_INSET = 4;

export type BurstPhase = "pop" | "settle" | "hold" | "fade";

export interface BurstFrame {
  phase: BurstPhase;
  scale: number;
  opacity: number;
  /** Vertical offset in dp; negative is up. */
  lift: number;
}

export interface BurstAnchor {
  x: number;
  y: number;
}

export interface BurstBounds {
  width: number;
  height: number;
}

export interface BurstRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BurstPlacement {
  /** Top-left of the burst box, in the same space as the bounds. */
  left: number;
  top: number;
}

export interface BurstPlacementOptions {
  size?: number;
  inset?: number;
  /** Omit to place without clamping (useful in tests and previews). */
  bounds?: BurstBounds;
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

/** Decelerate into rest. Mirrors Reanimated's `Easing.out(Easing.cubic)`. */
function easeOutCubic(t: number): number {
  const inverse = 1 - t;
  return 1 - inverse * inverse * inverse;
}

/** Mirrors Reanimated's `Easing.inOut(Easing.cubic)`. */
function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Mirrors Reanimated's `Easing.in(Easing.quad)`. */
function easeInQuad(t: number): number {
  return t * t;
}

/**
 * The burst at `elapsedMs`. Clamped at both ends, so a late frame reads as the
 * finished burst instead of NaN.
 *
 * A reduced-motion caller should use `burstFrame` instead; this function is the
 * full-motion timeline only.
 */
export function sampleBurst(elapsedMs: number): BurstFrame {
  const elapsed = Number.isFinite(elapsedMs)
    ? Math.max(0, elapsedMs)
    : elapsedMs > 0
      ? BURST_MS
      : 0;

  if (elapsed < BURST_PEAK_MS) {
    const p = easeOutCubic(clamp01(elapsed / TIMELINE.pop));
    return {
      phase: "pop",
      scale: lerp(TIMELINE.scale.from, TIMELINE.scale.peak, p),
      opacity: lerp(TIMELINE.opacity.from, TIMELINE.opacity.peak, p),
      lift: lerp(TIMELINE.lift.from, TIMELINE.lift.peak, p),
    };
  }

  if (elapsed < BURST_SETTLE_MS) {
    const p = easeInOutCubic(
      clamp01((elapsed - BURST_PEAK_MS) / TIMELINE.settle),
    );
    return {
      phase: "settle",
      scale: lerp(TIMELINE.scale.peak, TIMELINE.scale.rest, p),
      opacity: TIMELINE.opacity.rest,
      lift: lerp(TIMELINE.lift.peak, TIMELINE.lift.rest, p),
    };
  }

  if (elapsed < BURST_HOLD_END_MS) {
    return {
      phase: "hold",
      scale: TIMELINE.scale.rest,
      opacity: TIMELINE.opacity.rest,
      lift: TIMELINE.lift.rest,
    };
  }

  if (elapsed < BURST_MS) {
    const p = easeInQuad(
      clamp01((elapsed - BURST_HOLD_END_MS) / TIMELINE.fade),
    );
    return {
      phase: "fade",
      scale: lerp(TIMELINE.scale.rest, TIMELINE.scale.gone, p),
      opacity: lerp(TIMELINE.opacity.rest, TIMELINE.opacity.gone, p),
      lift: lerp(TIMELINE.lift.rest, TIMELINE.lift.gone, p),
    };
  }

  return {
    phase: "fade",
    scale: TIMELINE.scale.gone,
    opacity: TIMELINE.opacity.gone,
    lift: TIMELINE.lift.gone,
  };
}

/**
 * Reduced motion short-circuits the burst: `null` means "render nothing". The
 * chip in the row is the whole feedback, exactly as it is today.
 */
export function burstFrame(
  elapsedMs: number,
  reducedMotion: boolean,
): BurstFrame | null {
  if (reducedMotion) return null;
  return sampleBurst(elapsedMs);
}

/**
 * Anchor at the top-right corner of a measured bubble. Feed this the values
 * React Native's `measureInWindow` hands back.
 */
export function anchorFromRect(rect: BurstRect): BurstAnchor {
  return { x: rect.x + rect.width, y: rect.y };
}

/**
 * Where to draw the burst for an anchor point. The glyph box straddles the
 * anchor, then is clamped inside `bounds` so a bubble touching the screen edge
 * still shows the whole burst.
 */
export function placeBurst(
  anchor: BurstAnchor,
  options: BurstPlacementOptions = {},
): BurstPlacement {
  const size = options.size ?? BURST_SIZE;
  const inset = options.inset ?? BURST_INSET;

  let left = anchor.x - size / 2;
  let top = anchor.y - size / 2;

  const { bounds } = options;
  if (bounds) {
    const maxLeft = bounds.width - size - inset;
    const maxTop = bounds.height - size - inset;
    left =
      maxLeft < inset
        ? Math.max(0, (bounds.width - size) / 2)
        : Math.min(Math.max(left, inset), maxLeft);
    top =
      maxTop < inset
        ? Math.max(0, (bounds.height - size) / 2)
        : Math.min(Math.max(top, inset), maxTop);
  }

  return { left, top };
}

/** One request from a row: "pop this emoji at this point". */
export interface BurstRequest {
  anchor: BurstAnchor;
  emoji: string;
}

type BurstListener = (request: BurstRequest) => void;

/**
 * A tiny module-level bus, so a memoised `MessageRow` can fire a burst without
 * a ref or a context threaded through FlashList. The overlay subscribes once at
 * the chat screen root; rows only call `fireReactionBurst`.
 */
const listeners = new Set<BurstListener>();

export function subscribeBursts(listener: BurstListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Notifies every mounted overlay. Returns the number of overlays reached. */
export function fireReactionBurst(anchor: BurstAnchor, emoji: string): number {
  if (!emoji) return 0;
  const request: BurstRequest = { anchor, emoji };
  // Copy first: a listener may unsubscribe while we iterate.
  for (const listener of [...listeners]) listener(request);
  return listeners.size;
}

/**
 * Rect of the bubble whose action sheet is open, remembered when the long
 * press opens the sheet. The sheet lives in its own Modal window, so its
 * reaction tap schedules the burst for after the close animation using this
 * rect; a recycled/offscreen row has no visible rect and skips the burst.
 */
const bubbleRects = new Map<string, BurstRect>();

export function rememberReactionBubbleRect(
  messageId: string,
  rect: BurstRect,
): void {
  if (!messageId || !validRect(rect)) return;
  bubbleRects.set(messageId, { ...rect });
}

export function forgetReactionBubbleRect(messageId: string): void {
  bubbleRects.delete(messageId);
}

export function reactionBubbleRect(messageId: string): BurstRect | null {
  const rect = bubbleRects.get(messageId);
  return rect ? { ...rect } : null;
}

function validRect(rect: BurstRect | null | undefined): rect is BurstRect {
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

/** Whether any part of `rect` is inside the window bounds. */
export function isBurstRectVisible(rect: BurstRect, bounds: BurstBounds): boolean {
  if (!validRect(rect)) return false;
  if (
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    return false;
  }
  return (
    rect.x + rect.width > 0 &&
    rect.x < bounds.width &&
    rect.y + rect.height > 0 &&
    rect.y < bounds.height
  );
}

/** Fire a burst from a previously measured bubble rect; invalid rects skip. */
export function fireReactionBurstFromRect(
  rect: BurstRect | null | undefined,
  emoji: string,
): number {
  if (!validRect(rect)) return 0;
  return fireReactionBurst(anchorFromRect(rect), emoji);
}
