/**
 * Pure thresholds for the experimental feed's horizontal card gestures.
 *
 * Vertical movement always wins: a card only commits a like/skip when the drag
 * is clearly horizontal, so FlashList scrolling, pull-to-refresh and carousel
 * horizontal scrolling are never hijacked. The helpers use the `worklet`
 * directive because the pan gesture evaluates them on the UI thread.
 */

/** Horizontal travel before the card pan activates. */
export const FEED_SWIPE_ACTIVE_X = 18;
/** Vertical travel that hands the touch straight to the list. */
export const FEED_SWIPE_FAIL_Y = 14;
/** px of horizontal drag that commits right-swipe like / left-swipe skip. */
export const FEED_SWIPE_LIKE_DISTANCE = 84;
export const FEED_SWIPE_SKIP_DISTANCE = 84;
/** px/s horizontal flick that commits after the minimum travel. */
export const FEED_SWIPE_LIKE_VELOCITY = 700;
export const FEED_SWIPE_SKIP_VELOCITY = 700;
/** A flick still needs this much travel so a tap-like jitter cannot fire. */
export const FEED_SWIPE_MIN_DISTANCE = 28;

/** Tap window: double-tap likes; single tap opens the viewer after the delay. */
export const FEED_DOUBLE_TAP_WINDOW_MS = 280;
export const FEED_TAP_OPEN_DELAY_MS = 290;

export type FeedSwipeIntent = "like" | "skip" | null;

export interface FeedSwipeMetrics {
  translationX: number;
  translationY?: number;
  velocityX?: number;
  velocityY?: number;
}

export function resolveFeedSwipe(metrics: FeedSwipeMetrics): FeedSwipeIntent {
  "worklet";
  const dx = metrics.translationX;
  const dy = metrics.translationY ?? 0;
  const vx = metrics.velocityX ?? 0;
  const vy = metrics.velocityY ?? 0;
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(vx) ||
    !Number.isFinite(vy)
  ) {
    return null;
  }
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < 0.0001) return null;
  // Vertical-dominant drags belong to the list (ties go to scrolling).
  if (ay >= ax) return null;
  const vxAbs = Math.abs(vx);
  const vyAbs = Math.abs(vy);
  if (vyAbs > 0 && vxAbs > 0 && vyAbs >= vxAbs * 1.2) return null;
  if (ax < FEED_SWIPE_MIN_DISTANCE) return null;
  const towardsLike = dx > 0;
  const velocity = towardsLike ? vx : -vx;
  const distance = towardsLike
    ? FEED_SWIPE_LIKE_DISTANCE
    : FEED_SWIPE_SKIP_DISTANCE;
  const flick = towardsLike
    ? FEED_SWIPE_LIKE_VELOCITY
    : FEED_SWIPE_SKIP_VELOCITY;
  const sameDirection = velocity > 0;
  const committed =
    ax >= distance ||
    (sameDirection && velocity >= flick && ax >= FEED_SWIPE_MIN_DISTANCE);
  if (!committed) return null;
  return towardsLike ? "like" : "skip";
}

/** 0..1 indicator strength for a drag, saturated at the commit distance. */
export function feedSwipeStrength(
  translationX: number,
  distance: number = FEED_SWIPE_LIKE_DISTANCE,
): number {
  "worklet";
  if (!Number.isFinite(translationX) || !Number.isFinite(distance) || distance <= 0) {
    return 0;
  }
  const ratio = Math.abs(translationX) / distance;
  return ratio > 1 ? 1 : ratio < 0 ? 0 : ratio;
}
