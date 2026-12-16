/**
 * Stable per-person sender colours for group bubbles.
 *
 * In a group the sender name is the only thing that says who wrote a bubble.
 * Drawn in one token, every author reads as the same person; drawn from a small
 * palette keyed by the sender id, each person keeps a colour across chats and
 * modes. The key is the remote id, not the display name, so renaming a contact
 * does not repaint them.
 *
 * The hash is FNV-1a, the same one `colorForKey` uses for avatar initials, so
 * the two "this person" colours never disagree about who is who. Two arrays,
 * one per scheme: the dark set is pastel ink for a dark bubble/wall, the light
 * set is darker ink for a near-white one. Every entry clears 4.5:1 against
 * every shipped mode, scheme and palette surface (see `sender-color.test.ts`),
 * so a group can never draw an unreadable name.
 */

import type { PaletteScheme } from "./palettes";

/**
 * Eight slots per scheme, index-aligned: slot 3 is the same person in both
 * schemes, only the ink changes with the fill behind it. Deliberately separate
 * from the avatar fills in `format.ts`: those sit behind white initials, these
 * are text on a bubble or wall.
 */
export const SENDER_NAME_PALETTE: Record<PaletteScheme, readonly string[]> = {
  dark: [
    "#E4B363",
    "#8FBF9F",
    "#88AEDB",
    "#C29AD6",
    "#DF9A9A",
    "#76C7BE",
    "#CBB07A",
    "#A3A0DE",
  ],
  light: [
    "#0B6E51",
    "#9C3D8F",
    "#0E5E9B",
    "#7A4E2D",
    "#A03D3D",
    "#2F6B4F",
    "#5C4B8A",
    "#8A5A16",
  ],
};

/** Slots in the palette; both scheme arrays must have exactly this many. */
export const SENDER_COLOR_SLOTS = SENDER_NAME_PALETTE.dark.length;

/**
 * FNV-1a over the id. Identical to `colorForKey`'s loop so one person cannot
 * get two unrelated colours from the two helpers.
 */
function hashSender(senderId: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < senderId.length; index += 1) {
    hash ^= senderId.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

/** The palette slot for one sender id; stable for the id's whole life. */
export function senderColorIndex(senderId: string): number {
  return hashSender(senderId) % SENDER_COLOR_SLOTS;
}

/**
 * Sender-name ink for one scheme.
 *
 * An empty id (a 1:1 chat or a row with no attribution) keeps `fallback`:
 * that is the mode's own `senderNameColor` token, so nothing that used to be
 * one colour changes.
 */
export function senderColor(
  senderId: string | null | undefined,
  scheme: PaletteScheme,
  fallback: string,
): string {
  const id = senderId?.trim() ?? "";
  if (id === "") return fallback;
  const palette = SENDER_NAME_PALETTE[scheme] ?? SENDER_NAME_PALETTE.dark;
  return (
    palette[senderColorIndex(id) % palette.length] ??
    palette[0] ??
    fallback
  );
}
