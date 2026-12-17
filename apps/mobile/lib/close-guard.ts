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

/** The viewer lifecycle, as the close animation sees it. */
export type ClosePhase = "idle" | "measuring" | "open" | "closing";

/** What a finished close animation should do with the viewer. */
export type CloseAction = "finish" | "ignore" | "defer";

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
 * Decide what a closing viewer does when its shrink/fade reaches the end.
 *
 * The animation takes a couple of hundred milliseconds, and the photo stays
 * interactive while it runs: a pinch can start after the close began. The
 * animation callback then asks this helper instead of unmounting blindly.
 *
 * - `ignore`: no close is running, so there is nothing to finish.
 * - `defer`: the close is running but fingers are still on the photo; the
 *   caller keeps the viewer mounted and retries from `onPinchEnd`.
 * - `finish`: the close is running and the photo is free; unmount.
 */
export function closeAction(pointers: number, phase: ClosePhase): CloseAction {
  if (phase !== "closing") return "ignore";
  if (pointers > 0) return "defer";
  return "finish";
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

/**
 * Run `run` after the current gesture callback stack has unwound.
 *
 * RNGH 3.4 can crash when a handler is detached or its state changes inside the
 * native `onEnd`/`onFinalize` callback stack. A `runOnJS` call is forwarded to
 * the JS thread asynchronously, but scheduling it one turn later (via a zero
 * timeout) guarantees the native handler has finished finalizing before the
 * caller navigates or unmounts the detector.
 *
 * Returns a cancel function, so a component can drop a queued callback on
 * unmount or when a new gesture supersedes it.
 */
export function afterGesture(run: () => void): () => void {
  const timer = setTimeout(run, 0);
  return () => clearTimeout(timer);
}
