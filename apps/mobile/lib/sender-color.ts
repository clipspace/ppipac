/**
 * Group sender-name ink. The M3 spec maps incoming sender names to the
 * `primary` role; there is no per-person rainbow palette or mode override.
 */

import type { M3Scheme } from "./m3";

export const SENDER_COLOR_SLOTS = 1;

/** Stable slot for one sender id (always 0; kept for callers/tests). */
export function senderColorIndex(_senderId: string): number {
  return 0;
}

/** Sender-name ink for the active bubble side: caller-supplied token. */
export function senderColor(
  _senderId: string | null | undefined,
  _scheme: M3Scheme,
  fallback: string,
): string {
  return fallback;
}
