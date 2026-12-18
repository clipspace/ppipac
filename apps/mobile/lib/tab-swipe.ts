/**
 * Pure decisions for swiping between the primary destinations.
 *
 * The content swipe (`components/tab-swipe.tsx`) and the dock drag both walk
 * `DOCK_ORDER`. Keeping the release rule here means the threshold and the
 * clamp/wrap behaviour can be unit-tested without React Native.
 */

import type { DockItemId } from "./app-dock";

/** Which neighbour a horizontal swipe moves to. */
export type TabDirection = "previous" | "next";

/**
 * px of horizontal travel before the content pan activates. Matches yotim's
 * in-page swipe (`CalendarScreen.tsx`: activeOffsetX ±10) and its dock
 * (`TabBar.tsx`: activeOffsetX ±10); the native pager uses a 16dp touch slop.
 * Also must stay above the message reply swipe's 8 px so dragging a bubble in
 * the clip pal room still replies instead of paging.
 */
export const SWIPE_SLOP = 10;

/** What the axis test says about the gesture so far. */
export type SwipeActivation = "wait" | "activate" | "fail";

/**
 * Decide whether the pager should take the touch, hand it to a vertical list,
 * or keep waiting.
 *
 * Native `activeOffsetX` + `failOffsetY` thresholds fail before they activate
 * when one move event crosses both (RNGH checks fail first), so a slightly
 * diagonal swipe died silently. Comparing the axes directly on every move picks
 * whichever direction dominates as soon as it passes `slop`: horizontal wins
 * the page, vertical wins the scroll, with no same-frame race. Runs on the UI
 * thread from `onTouchesMove`.
 */
export function swipeActivation(
  dx: number,
  dy: number,
  // Literal default: parameter defaults run before the worklets plugin's
  // closure binding (see `13cfb5a`); keep in sync with SWIPE_SLOP.
  slop: number = 10,
): SwipeActivation {
  "worklet";
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return "wait";
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  // Vertical at least as strong: let the list have it (ties go to scrolling).
  if (ay >= slop && ay >= ax) return "fail";
  if (ax >= slop && ax > ay) return "activate";
  return "wait";
}

/**
 * How long the page takes to finish sliding off after release, scaled by the
 * distance it still has to travel. Short so the switch feels immediate, and a
 * decelerating curve carries the release velocity instead of easing in from a
 * standstill.
 */
export function swipeCommitMs(remaining: number, width: number): number {
  "worklet";
  // Literals mirror SWIPE_COMMIT_MIN_MS / SWIPE_COMMIT_MAX_MS below.
  const span = width > 0 ? width : 1;
  const ratio = Math.abs(remaining) / span;
  const clamped = ratio > 1 ? 1 : ratio < 0 ? 0 : ratio;
  return Math.round(120 + 100 * clamped);
}

export const SWIPE_COMMIT_MIN_MS = 120;
export const SWIPE_COMMIT_MAX_MS = 220;

/** px of travel after which a release commits, even without speed. */
export const SWIPE_COMMIT_DISTANCE = 48;

/** px/s of flick speed that commits a shorter drag. */
export const SWIPE_COMMIT_VELOCITY = 500;

/** A flick still needs this much horizontal travel so a tap-like micro-move cannot page. */
export const SWIPE_FLICK_MIN_DISTANCE = SWIPE_SLOP;

/** The page follows the finger 1:1 while dragging (like the native pager). */
export const SWIPE_FOLLOW = 1;
/** Rubber-band damping when at the first / last destination (no neighbour). */
export const SWIPE_RUBBER_DAMP = 0.12;
/** How far a drag at the first / last destination may pull (rubber band). */
export const SWIPE_RUBBER_LIMIT = 10;

export interface SwipeMetrics {
  translationX: number;
  velocityX: number;
}

/**
 * Decide whether releasing a horizontal drag pages, and which way.
 *
 * A leftward drag (negative `translationX` / `velocityX`) reveals the next
 * destination on the right; a rightward drag goes back to the previous one.
 * A drag commits when it travelled `SWIPE_COMMIT_DISTANCE`, or when it is a
 * fast flick in the same direction with at least a slop of travel. A
 * diagonal or contradictory release is ignored. Runs on the UI thread from the
 * pan gesture, hence the worklet marker.
 */
export function swipeDirection(
  translationX: number,
  velocityX: number,
  // Literals, not the module constants: worklet parameter defaults run before
  // the worklets plugin's closure binding, and an unbound module constant
  // throws on the UI runtime. Keep in sync with SWIPE_COMMIT_* below.
  distance: number = 48,
  velocity: number = 500,
): TabDirection | null {
  "worklet";
  const flickMinDistance = 10;
  if (!Number.isFinite(translationX) || !Number.isFinite(velocityX)) {
    return null;
  }
  if (Math.abs(translationX) >= distance) {
    return translationX < 0 ? "next" : "previous";
  }
  if (
    Math.abs(velocityX) >= velocity &&
    Math.abs(translationX) >= flickMinDistance &&
    Math.sign(velocityX) === Math.sign(translationX)
  ) {
    return translationX < 0 ? "next" : "previous";
  }
  return null;
}

/**
 * The destination adjacent to `index` in `direction`, clamped at the ends
 * (like yotim's pager: no wrap). Returns null when there is no neighbour.
 */
export function adjacentTab<T>(
  order: readonly T[],
  index: number,
  direction: TabDirection,
): T | null {
  "worklet";
  if (!Number.isInteger(index) || index < 0 || index >= order.length) {
    return null;
  }
  const next = direction === "next" ? index + 1 : index - 1;
  return next >= 0 && next < order.length ? (order[next] ?? null) : null;
}

/** The destination a released swipe should open, or null when it stays put. */
export function swipeTarget(
  order: readonly DockItemId[],
  index: number,
  metrics: SwipeMetrics,
): DockItemId | null {
  "worklet";
  const direction = swipeDirection(metrics.translationX, metrics.velocityX);
  if (!direction) return null;
  return adjacentTab(order, index, direction);
}

/**
 * The page offset while the finger drags: the page follows the finger 1:1 up
 * to one page width when there is a destination (like a pager), and only
 * rubber-bands at the ends where there is no neighbour.
 */
export function swipeDragOffset(
  translationX: number,
  hasTarget: boolean,
  // Literal default: a worklet parameter default cannot reference a module
  // constant (unbound on the UI runtime). Callers pass the measured width.
  width: number = 100000,
): number {
  "worklet";
  if (hasTarget) {
    const limit = width > 0 ? width : 100000;
    return Math.max(-limit, Math.min(limit, translationX));
  }
  // Literals mirror SWIPE_RUBBER_DAMP / SWIPE_RUBBER_LIMIT.
  const offset = translationX * 0.12;
  return Math.max(-10, Math.min(10, offset));
}
