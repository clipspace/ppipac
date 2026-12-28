/**
 * Which export actions a photo may offer.
 *
 * View-once is the only interesting case. Before the one view is spent there is
 * nothing to export: offering "Save" next to a blurred preview would defeat the
 * whole feature (WhatsApp behaves the same way). After it is spent, the answer
 * follows the account's `archive.keep_view_once` preference: if the app keeps
 * the opened media on the server, the archived copy can be exported; if it does
 * not, there is nothing left to export and the buttons must not appear.
 *
 * Separate from `media-preview` on purpose: that one answers "what may the
 * bubble draw", this one answers "what may leave the app". They share the same
 * inputs, but a change to one must not silently widen the other.
 *
 * Pure and worklet-free: the call sites only need it on press.
 */

import type { MediaKind } from "@ppipac/contracts";

export interface MediaExportInput {
  /** The message still references bytes (a deleted message may not). */
  hasMedia: boolean;
  /**
   * Carried for the call sites and for future rules (e.g. a sticker that must
   * not land in the camera roll). Every kind the viewer can show exports the
   * same way today: the server serves one authenticated file for each.
   */
  kind: MediaKind;
  /** The message is a view-once message. */
  viewOnce: boolean;
  /** The server recorded the one view (`message.viewed_at`). */
  viewed: boolean;
  /** This session spent the view, before the broadcast lands. */
  opened: boolean;
  /** The archived copy was explicitly revealed. */
  revealed: boolean;
  /** The message is deleted (`message.deleted`). */
  deleted: boolean;
  /** `prefs.archive.keep_view_once`: the opened media stays on the server. */
  keepViewOnce: boolean;
}

/**
 * The bytes are reachable by an export request (`reveal=1` where needed).
 *
 * This mirrors `needsReveal()` from `media-preview.ts`; it is re-derived rather
 * than imported so the two policies can diverge without one changing the other.
 */
export function mediaExportable(input: MediaExportInput): boolean {
  if (!input.hasMedia) return false;
  if (input.viewOnce) {
    if (input.revealed) return true;
    // Not opened yet: there is nothing to save, and nothing to leak.
    if (!input.viewed && !input.opened) return false;
    return input.keepViewOnce;
  }
  // A deleted photo is only readable when its archived copy was revealed.
  if (input.deleted && !input.revealed) return false;
  return true;
}

export function exportReveal(input: MediaExportInput): boolean {
  if (!mediaExportable(input)) return false;
  if (input.revealed) return true;
  // Opened view-once media kept on the server lives behind `reveal=1`. Freeze
  // that for the whole export: waiting for `viewed_at` to arrive over the
  // socket would leave a window where the first request is spent with `open=0`
  // and the server answers 410.
  if (input.viewOnce) return input.viewed || input.opened;
  return false;
}

/**
 * Whether the viewer should say the server keeps an archived copy of a
 * view-once item. That copy only exists when `keep_view_once` is on and the
 * item has actually been viewed/opened or explicitly revealed.
 */
export function showsKeptViewOnceCopy(
  input: Pick<
    MediaExportInput,
    "viewOnce" | "viewed" | "opened" | "revealed" | "keepViewOnce"
  >,
): boolean {
  if (!input.viewOnce || !input.keepViewOnce) return false;
  return input.viewed || input.opened || input.revealed;
}

/** Save and Share are gated by the same rule; kept as two names so a future
 * difference (e.g. sharing a sticker but not saving it) has one place to live. */
export function canSave(input: MediaExportInput): boolean {
  return mediaExportable(input);
}

export function canShare(input: MediaExportInput): boolean {
  return mediaExportable(input);
}
