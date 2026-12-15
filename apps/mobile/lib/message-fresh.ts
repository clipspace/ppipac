/**
 * Whether a message is new enough to play its entrance.
 *
 * Kept pure so the decision is testable without a renderer. The row calls it
 * once per mount: a recycled cell must not restamp an old message as fresh on
 * a later render.
 */

/** How long a just-arrived message keeps its entrance. */
export const FRESH_WINDOW_MS = 4_000;

export function isFresh(
  timestamp: string,
  now: number,
  windowMs = FRESH_WINDOW_MS,
): boolean {
  const at = new Date(timestamp).getTime();
  // An unparseable timestamp is not fresh; a future one (clock skew) is.
  if (!Number.isFinite(at)) return false;
  return now - at < windowMs;
}
