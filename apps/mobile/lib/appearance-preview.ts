//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * The flat token set one gallery card renders from.
 *
 * The miniature draws the mode's own block, not the app's current wiring, and
 * the difference is the point: `docs/APPEARANCE-V2.md` found that only three of
 * the 26 tokens are live (`bubbleRadius`, `tailRadius`, `outgoingColor`). The
 * `BubbleTokens` block *is* the measured real-client look (WhatsApp's #C6D2D6
 * timestamp, Instagram's #0B2540 ink on blue), so a preview built from it shows
 * the variant Jáchym is choosing between. `message-row.tsx` still paints
 * `colors.raised` / `colors.text` / `colors.muted` instead of the matching
 * tokens; where that changes what the app really draws today, the field comment
 * says so, and the report lists it as input for the Variant work.
 *
 * Categories, marked on every field:
 *
 * - `token`   — read from the mode's measured `BubbleTokens`.
 * - `live`    — the component already reads that token; the preview does too.
 * - `palette` — the component paints `colors.*`; the preview uses the resolved
 *               palette value, which is what the screen shows.
 * - `literal` — the component hardcodes the value; the preview uses the same
 *               literal and this file says so out loud.
 *
 * `composer.tsx` was wired to `ChromeTokens` in the same working tree, so the
 * composer strip uses those tokens; `chat-row.tsx` has not been wired yet, so
 * the inbox row still shows the palette values it really paints.
 */

import {
  bubbleTokensFor,
  chromeTokensFor,
  paletteForAppearance,
  type AppearanceMode,
} from "./appearance";
import type { Palette, PaletteScheme } from "./palettes";

export interface AppearancePreviewTokens {
  /** Chat wall. `token` — equals `colors.ground` in every palette. */
  wallColor: string;
  /** Inbox row surface. `palette` — `chat-row.tsx` paints `colors.ground`. */
  rowColor: string;
  /** Inset hairline under the row. `palette` — `(app)/index.tsx` separator. */
  dividerColor: string;
  /** Avatar disc. `palette` — `chat-avatar.tsx` paints `colors.raised`. */
  avatarColor: string;
  rowTitle: string;
  rowSnippet: string;
  rowTime: string;
  /** `palette` — `chat-row.tsx` paints `colors.accent`, not `chrome.unreadBadge`. */
  unreadBadge: string;
  unreadBadgeText: string;
  /** `token` — the mode's measured incoming fill (`message-row` paints raised). */
  incomingColor: string;
  /** `live` — `message-row.tsx` uses `bubbleTint`. */
  outgoingColor: string;
  /** `token` — measured body ink (`message-row` still paints `colors.text`). */
  incomingText: string;
  outgoingText: string;
  /** `token` — measured timestamp ink (`message-row` still paints `colors.muted`). */
  incomingMeta: string;
  outgoingMeta: string;
  /** `live` — `bubble.radius` in `message-row.tsx`. */
  bubbleRadius: number;
  /** `live` — the one tail corner; 0 where the mode has no tail. */
  tailRadius: number;
  /** `literal` — `message-row.tsx` hardcodes 11; `bubble.padX` is dead. */
  bubblePadX: number;
  /** `literal` — hardcoded 8; `bubble.padY` is dead. */
  bubblePadTop: number;
  /** `literal` — hardcoded 10; `bubble.padY` is dead. */
  bubblePadBottom: number;
  /** `palette` — the composer input paints `colors.bubbleIn` (token: chrome). */
  composerColor: string;
  /** `palette` — the composer bar sits on the wall (`colors.ground`). */
  composerBarColor: string;
  /** `live` — `chrome.composerRadius` (composer.tsx); mode-specific 22–24. */
  composerRadius: number;
  /** `palette` — placeholder is `colors.muted`. */
  composerInk: string;
  /** `live` — `chrome.sendColor` / `chrome.sendInk` (composer.tsx). */
  sendColor: string;
  sendInk: string;
}

/**
 * The only numbers that are not tokens: `message-row.tsx` still hardcodes its
 * bubble padding, so the preview uses the same literals rather than the dead
 * `bubble.padX/padY`. They are equal in every mode — the gallery cannot fake a
 * structural difference with them.
 */
const BUBBLE_PAD_X = 11;
const BUBBLE_PAD_TOP = 8;
const BUBBLE_PAD_BOTTOM = 10;

/**
 * Everything a miniature needs, for one mode in one scheme. Pure: pass the
 * palette the app would paint (`ppipac` follows it, imitations ignore it).
 */
export function appearancePreviewTokens(
  id: AppearanceMode,
  scheme: PaletteScheme,
  userPalette: Palette,
): AppearancePreviewTokens {
  const palette = paletteForAppearance(id, scheme, userPalette);
  const colors = palette.colors;
  const bubble = bubbleTokensFor(id, palette, scheme);
  const chrome = chromeTokensFor(id, palette, scheme);

  return {
    wallColor: bubble.wallColor,
    rowColor: colors.ground,
    dividerColor: colors.rule,
    avatarColor: colors.raised,
    rowTitle: colors.text,
    rowSnippet: colors.muted,
    rowTime: colors.muted,
    unreadBadge: colors.accent,
    unreadBadgeText: colors.accentInk,
    incomingColor: bubble.incomingColor,
    outgoingColor: bubble.outgoingColor,
    incomingText: bubble.incomingText,
    outgoingText: bubble.outgoingText,
    incomingMeta: bubble.incomingMeta,
    outgoingMeta: bubble.outgoingMeta,
    bubbleRadius: bubble.bubbleRadius,
    tailRadius: bubble.tailRadius,
    bubblePadX: BUBBLE_PAD_X,
    bubblePadTop: BUBBLE_PAD_TOP,
    bubblePadBottom: BUBBLE_PAD_BOTTOM,
    composerColor: chrome.composerColor,
    composerBarColor: colors.ground,
    composerRadius: chrome.composerRadius,
    composerInk: colors.muted,
    sendColor: chrome.sendColor,
    sendInk: chrome.sendInk,
  };
}
