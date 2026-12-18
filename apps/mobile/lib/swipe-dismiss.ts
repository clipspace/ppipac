/**
 * Swipe-down-to-dismiss math for the full-screen photo viewers.
 *
 * The same functions run in the unit tests on node and in the gesture worklets
 * on the UI thread, so the thresholds and the zoom/pan hand-off are tested
 * without a device. Every worklet keeps its constants as literals: parameter
 * defaults and module constants can be unbound on the UI runtime (see
 * `13cfb5a`), so the exported values below are pinned in the tests instead.
 */

import {
  clampScale,
  clampTranslation,
  containSize,
  type Point,
  type Size,
} from "./zoom";

/** px of downward travel before releasing dismisses the photo. */
export const SWIPE_DISMISS_DISTANCE = 120;

/** px/s of downward flick speed that dismisses even below the distance. */
export const SWIPE_DISMISS_VELOCITY = 800;

/** px of travel over which the backdrop fades out completely. */
export const SWIPE_DISMISS_FADE_DISTANCE = 240;

/**
 * 0..1 progress for the backdrop fade and the slight shrink, from a downward
 * offset in px. It reaches 1 at `SWIPE_DISMISS_FADE_DISTANCE`, before the
 * photo has travelled far enough to be off-screen.
 */
export function dismissProgressFor(offset: number): number {
  "worklet";
  if (!(offset > 0)) return 0;
  const fade = offset / 240;
  if (!Number.isFinite(fade)) return 0;
  return fade > 1 ? 1 : fade;
}

/**
 * Whether letting go at this offset / speed dismisses rather than springs
 * back. Only downward motion counts; a horizontal zoom pan never contributes.
 */
export function shouldDismissPhoto(offset: number, velocityY: number): boolean {
  "worklet";
  if (!Number.isFinite(offset) || !Number.isFinite(velocityY)) return false;
  // A flick only counts once the dismiss drag has actually engaged (offset > 0):
  // a zoomed pan that has not reached the top edge must never dismiss.
  return offset > 120 || (offset > 0 && velocityY > 800);
}

/**
 * A drag frame while the photo is zoomed: pan the picture inside its frame,
 * and when the top edge is reached, turn the remaining downward travel into a
 * viewer dismiss offset.
 *
 * The returned `pan` is clamped as usual (so horizontal pan and upward pan
 * stay inside the photo). `dismiss` is the overflow past the top edge, so
 * `pan.y + dismiss` follows the finger 1:1 across the hand-off. A mostly
 * horizontal drag never dismisses.
 */
export function panOrDismiss(
  start: Point,
  delta: Point,
  scale: number,
  container: Size,
  content: Size,
): { pan: Point; dismiss: number } {
  "worklet";
  const sx = Number.isFinite(start.x) ? start.x : 0;
  const sy = Number.isFinite(start.y) ? start.y : 0;
  const dx = Number.isFinite(delta.x) ? delta.x : 0;
  const dy = Number.isFinite(delta.y) ? delta.y : 0;
  const desired = { x: sx + dx, y: sy + dy };
  const pan = clampTranslation(desired, scale, container, content);

  const fit = containSize(container, content);
  const zoom = clampScale(scale);
  const maxY = Math.max(0, (fit.height * zoom - container.height) / 2);
  // Literals: keep in sync with the zoom clamp; a mostly horizontal drag is a
  // pan, never a dismiss.
  let overflow = desired.y - maxY;
  if (Math.abs(dx) > Math.abs(dy)) overflow = 0;
  if (!(overflow > 0) || !Number.isFinite(overflow)) overflow = 0;
  return { pan, dismiss: overflow };
}
