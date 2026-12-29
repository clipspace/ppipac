/**
 * Pure thresholds and decisions for the experimental feed's card, story and
 * reel gestures.
 *
 * Vertical movement always wins: a card only commits a like/skip when the drag
 * is clearly horizontal, so FlashList scrolling, pull-to-refresh and carousel
 * horizontal scrolling are never hijacked. The helpers use the `worklet`
 * directive because the pan gesture evaluates them on the UI thread.
 */

import { storySwipeNavigation, storySwipeShouldClose } from "./instagram-stories";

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

/* ------------------------------------------------------- screen-edge starts */

/**
 * Touches starting this close to the left or right screen edge belong to the
 * Android back gesture and never move a story or a reel.
 */
export const GESTURE_EDGE_INSET = 28;

export function startsAtScreenEdge(
  startX: number,
  width: number,
  // A literal: worklet parameter defaults cannot capture module constants.
  inset: number = 28,
): boolean {
  "worklet";
  if (!Number.isFinite(startX) || !Number.isFinite(width) || width <= 0) {
    return true;
  }
  return startX < inset || startX > width - inset;
}

/* ------------------------------------------------------------------ stories */

/** Travel before a touch on a story stops being a tap or a hold. */
export const STORY_DRAG_ACTIVE_DISTANCE = 12;
/** How much one axis must dominate before the drag locks to it. */
export const STORY_DRAG_AXIS_RATIO = 1.2;
/** A press longer than this was a hold: releasing it only resumes playback. */
export const STORY_HOLD_MS = 280;
/** A press ending this soon after a committed drag is the drag's own release. */
export const STORY_TAP_AFTER_DRAG_MS = 350;

export type StoryDragAxis = "horizontal" | "vertical";
export type StoryDragOutcome = "close" | "next" | "previous" | "none";

/**
 * Axis a touch locks to, or null while it is still a tap, a hold, an upward
 * drag, or a sideways drag from the screen edge.
 */
export function storyDragAxis(metrics: {
  dx: number;
  dy: number;
  startX: number;
  width: number;
}): StoryDragAxis | null {
  const absX = Math.abs(metrics.dx);
  const absY = Math.abs(metrics.dy);
  if (absX > STORY_DRAG_ACTIVE_DISTANCE && absX > absY * STORY_DRAG_AXIS_RATIO) {
    return startsAtScreenEdge(metrics.startX, metrics.width)
      ? null
      : "horizontal";
  }
  return metrics.dy > STORY_DRAG_ACTIVE_DISTANCE &&
    absY > absX * STORY_DRAG_AXIS_RATIO
    ? "vertical"
    : null;
}

/**
 * What releasing a locked drag does. Velocities are in dp/ms, as PanResponder
 * reports them. `next`/`previous` mean the neighbouring person.
 */
export function storyDragOutcome(
  axis: StoryDragAxis | null,
  drag: { dx: number; dy: number; vx: number; vy: number },
  targets: { hasNext: boolean; hasPrevious: boolean },
): StoryDragOutcome {
  if (axis === "vertical") {
    return storySwipeShouldClose(drag.dy, drag.vy) ? "close" : "none";
  }
  if (axis !== "horizontal") return "none";
  const direction = storySwipeNavigation(
    drag.dx,
    drag.dy,
    drag.vx * 1000,
    drag.vy * 1000,
  );
  if (direction === "next") return targets.hasNext ? "next" : "none";
  if (direction === "previous") return targets.hasPrevious ? "previous" : "none";
  return "none";
}

/** Whether a finished press may navigate, as opposed to ending a hold or drag. */
export function storyPressIsTap(
  heldMs: number,
  sinceDragMs: number,
  /** Travel between touch and release, e.g. of a drag left to the system. */
  movedDp = 0,
): boolean {
  return (
    heldMs <= STORY_HOLD_MS &&
    sinceDragMs >= STORY_TAP_AFTER_DRAG_MS &&
    movedDp <= STORY_DRAG_ACTIVE_DISTANCE
  );
}

/* -------------------------------------------------------------------- reels */

/** Rightward travel before the back swipe takes the touch from the pager. */
export const REEL_BACK_ACTIVE_X = 24;
/** Vertical travel that leaves the touch to vertical paging for good. */
export const REEL_BACK_FAIL_Y = 14;
/** Rightward travel, or flick speed in dp/s, that goes back. */
export const REEL_BACK_DISTANCE = 96;
export const REEL_BACK_VELOCITY = 800;

/** Bottom strip of a reel that belongs to the seek bar. */
export const REEL_SEEK_ZONE_HEIGHT = 44;
/** After this long the touch is a hold (2x playback), never a back swipe. */
export const REEL_BACK_MAX_START_MS = 280;

/**
 * Whether a touch on the reels pager becomes the back swipe. Vertical paging,
 * the seek bar, a hold and the system edge gesture all keep their touches.
 */
export function reelBackActivation(touch: {
  dx: number;
  dy: number;
  startX: number;
  startY: number;
  width: number;
  height: number;
  heldMs: number;
  pointers: number;
}): "activate" | "fail" | "wait" {
  "worklet";
  if (
    touch.pointers > 1 ||
    startsAtScreenEdge(touch.startX, touch.width) ||
    touch.startY > touch.height - REEL_SEEK_ZONE_HEIGHT ||
    touch.heldMs > REEL_BACK_MAX_START_MS ||
    Math.abs(touch.dy) > REEL_BACK_FAIL_Y ||
    touch.dx < -10
  ) {
    return "fail";
  }
  return touch.dx >= REEL_BACK_ACTIVE_X ? "activate" : "wait";
}

/** Whether a finished rightward drag leaves reels. */
export function reelBackCommits(metrics: {
  translationX: number;
  translationY: number;
  velocityX: number;
}): boolean {
  "worklet";
  const { translationX, translationY, velocityX } = metrics;
  if (
    !Number.isFinite(translationX) ||
    !Number.isFinite(translationY) ||
    !Number.isFinite(velocityX)
  ) {
    return false;
  }
  if (translationX <= 0 || translationX <= Math.abs(translationY)) return false;
  // Dragging back to the left before letting go cancels.
  if (velocityX < -100) return false;
  return (
    translationX >= REEL_BACK_DISTANCE ||
    (translationX >= REEL_BACK_ACTIVE_X && velocityX >= REEL_BACK_VELOCITY)
  );
}
