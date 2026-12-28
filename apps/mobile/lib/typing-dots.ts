/**
 * Pure timing and geometry for the three pulsing typing dots.
 *
 * Kept free of React Native imports so the stagger and loop can be unit-tested
 * in the node test environment. The component in `components/typing-dots.tsx`
 * is the only consumer.
 */

export interface TypingDotsTiming {
  /** Number of dots in the inline row. */
  count: number;
  /** Dot diameter in points. */
  size: number;
  /** Gap between neighbouring dots. */
  gap: number;
  /** Vertical travel of the bounce. */
  travel: number;
  /** Rise to the peak. */
  liftMs: number;
  /** Fall back to rest. */
  dropMs: number;
  /** Quiet beat after each dot settles, inside the repeating cycle. */
  pauseMs: number;
  /** Offset between neighbouring dots so the pulse travels left to right. */
  staggerMs: number;
  /** Opacity at rest. */
  restOpacity: number;
  /** Opacity at the top of the pulse. */
  peakOpacity: number;
  /** Static opacity when the system asks for reduced motion. */
  reducedOpacity: number;
}

export const TYPING_DOTS: TypingDotsTiming = {
  count: 3,
  size: 4,
  gap: 3,
  travel: 3,
  liftMs: 300,
  dropMs: 240,
  pauseMs: 420,
  staggerMs: 140,
  restOpacity: 0.35,
  peakOpacity: 1,
  reducedOpacity: 0.55,
};

/** One full loop of a single dot, including the pause between pulses. */
export const TYPING_DOTS_CYCLE_MS =
  TYPING_DOTS.liftMs + TYPING_DOTS.dropMs + TYPING_DOTS.pauseMs;

/** Start delay for dot `index` (negative indices clamp to zero). */
export function typingDotDelay(
  index: number,
  timing: Pick<TypingDotsTiming, "staggerMs"> = TYPING_DOTS,
): number {
  const stagger = Number.isFinite(timing.staggerMs)
    ? Math.max(0, timing.staggerMs)
    : 0;
  const safeIndex = Number.isFinite(index) ? Math.max(0, index) : 0;
  return safeIndex * stagger;
}

/** Fixed width of the row, so swapping the subtitle for dots never reflows. */
export function typingDotsWidth(
  timing: Pick<TypingDotsTiming, "count" | "size" | "gap"> = TYPING_DOTS,
): number {
  const count = Math.max(0, timing.count);
  if (count === 0) return 0;
  return count * timing.size + (count - 1) * timing.gap;
}
