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

/** px of horizontal travel before the content pan activates (vertical stays with the list). */
export const SWIPE_SLOP = 12;

/** px of travel after which a release commits, even without speed. */
export const SWIPE_COMMIT_DISTANCE = 48;

/** px/s of flick speed that commits a shorter drag. */
export const SWIPE_COMMIT_VELOCITY = 500;

/** A flick still needs this much horizontal travel so a tap-like micro-move cannot page. */
export const SWIPE_FLICK_MIN_DISTANCE = SWIPE_SLOP;

/** Horizontal follow while dragging; unbounded only by a rubber-band limit. */
export const SWIPE_FOLLOW = 0.35;
/** How far a drag with a neighbour in that direction may pull the page. */
export const SWIPE_FOLLOW_LIMIT = 40;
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
  const flickMinDistance = 12;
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
 * The page offset while the finger drags: follows the finger a little, more
 * when there is a destination to reveal, and only a rubber band at the ends.
 */
export function swipeDragOffset(
  translationX: number,
  hasTarget: boolean,
): number {
  "worklet";
  // Literals mirror SWIPE_FOLLOW / SWIPE_FOLLOW_LIMIT / SWIPE_RUBBER_LIMIT.
  const limit = hasTarget ? 40 : 10;
  const damp = hasTarget ? 0.35 : 0.12;
  const offset = translationX * damp;
  return Math.max(-limit, Math.min(limit, offset));
}
