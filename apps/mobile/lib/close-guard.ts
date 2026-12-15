/**
 * When a photo viewer may close.
 *
 * A pinch runs native gesture handlers: unmounting the viewer while one is
 * still active is the Android crash this guards against. The viewers track
 * the fingers on the photo in a shared value and ask these helpers before
 * they dismiss anything.
 */

/** What a close request should do right now. */
export type CloseDecision = "close" | "defer" | "ignore";

/**
 * Decide a close request.
 *
 * - `ignore`: a close is already running, so a second one cannot start.
 * - `defer`: two or more fingers are on the photo, so a pinch is in flight;
 *   the caller queues the close for the pinch's finalize.
 * - `close`: nothing is in the way.
 */
export function closeDecision(
  pointers: number,
  closing: boolean,
): CloseDecision {
  if (closing) return "ignore";
  if (pointers > 1) return "defer";
  return "close";
}

/**
 * A backdrop tap only closes when the whole touch sequence was one finger and
 * no pinch is running on the photo. `backdropPointers` is the largest finger
 * count the backdrop itself saw since the sequence began.
 */
export function allowsBackdropClose(
  pointers: number,
  backdropPointers: number,
): boolean {
  return pointers < 2 && backdropPointers < 2;
}
