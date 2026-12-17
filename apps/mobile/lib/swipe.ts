//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * The reply swipe, as one pure decision.
 *
 * A message row may only reply when the finger drags towards the side the
 * bubble comes from: right in a left-to-right layout, left in an RTL one. The
 * opposite direction belongs to the list (or to nothing at all), so it must
 * never move the row, buzz, or fire the callback.
 *
 * The vertical rule exists because a diagonal drag down a long thread is a
 * scroll, not a reply: when the drag travels further vertically than
 * horizontally the list keeps the gesture.
 */
export type TextDirection = "ltr" | "rtl";

/** What the row should do with the current drag. */
export type ReplySwipeDecision =
  /** On the reply side and past the threshold: cue solid, release replies. */
  | "arm"
  /** On the reply side but not far enough: cue fades in, release springs back. */
  | "hold"
  /** Wrong side or mostly vertical: no displacement, no cue, no reply. */
  | "ignore";

/**
 * px of horizontal travel before the row starts to move at all. Kept below
 * the tab swipe's 10 px slop so a bubble drag wins before the pager (yotim:
 * inner gestures beat the pager's paging slop).
 */
export const REPLY_SWIPE_SLOP = 8;

/** px the bubble must travel on the reply side before a release replies. */
export const REPLY_SWIPE_THRESHOLD = 64;

/** How far past the threshold the row may be dragged; it stops there. */
export const REPLY_SWIPE_GIVE = 24;

/** px of vertical travel that hands the gesture to the list. */
export const REPLY_SWIPE_VERTICAL_SLOP = 12;

/** `1` when the reply side is the right edge, `-1` when it is the left. */
export function replySide(direction: TextDirection): 1 | -1 {
  "worklet";
  return direction === "rtl" ? -1 : 1;
}

/**
 * Decide what a drag of `translationX`/`translationY` means.
 *
 * `translationX` is physical (negative is leftwards) and `direction` is the
 * layout direction, so RTL mirrors without a second code path.
 *
 * Runs on the UI thread from the row's pan gesture, hence the worklet marker.
 */
export function replySwipeDecision(
  translationX: number,
  translationY: number,
  // Literals, not REPLY_SWIPE_THRESHOLD: worklet parameter defaults are
  // evaluated before the worklets plugin binds closure variables, so a module
  // constant there throws on the UI thread. Keep in sync with the export.
  threshold: number = 64,
  direction: TextDirection = "ltr",
): ReplySwipeDecision {
  "worklet";
  const travel = translationX * replySide(direction);
  // Zero, the wrong side, or a non-number: nothing here is a reply.
  if (!(travel > 0)) return "ignore";
  // More vertical than horizontal is a scroll, whatever the sign.
  if (!(Math.abs(translationX) > Math.abs(translationY))) return "ignore";
  if (travel >= threshold) return "arm";
  return "hold";
}

/** The physical offset the row should be drawn at, in px. */
export function replySwipeOffset(
  translationX: number,
  translationY: number,
  threshold: number = 64,
  direction: TextDirection = "ltr",
): number {
  "worklet";
  const ignored =
    replySwipeDecision(translationX, translationY, threshold, direction) ===
    "ignore";
  if (ignored) return 0;
  const side = replySide(direction);
  // Literal mirrors REPLY_SWIPE_GIVE.
  return side * Math.min(translationX * side, threshold + 24);
}
