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
 *
 * Bubble geometry (radius, padding, max width, line box) now goes through
 * `variantFor` + `bubbleFrame` exactly like `message-row.tsx`, so there is no
 * `literal` category left for the bubble: the WhatsApp card draws 10/6/6 and
 * 79 % because the real bubble does, not because the preview was told so.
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
import { variantFor } from "./variant";
import { bubbleFrame } from "./variant-style";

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
  /** `live` — the bubble's real box through the variant (10/6/6 for WhatsApp). */
  bubblePadX: number;
  bubblePadTop: number;
  bubblePadBottom: number;
  /** `live` — `maxWidth` in `message-row.tsx` (79 % WhatsApp, 82 % ppipac). */
  bubbleMaxWidthPct: number;
  /** `live` — the body's line box, scaled to the miniature (see below). */
  bubbleLineHeight: number;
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
 * The miniature's body size, and the real one (`type.message` in `theme.ts`).
 * Bubble line boxes are scaled by their ratio so a 20 pt WhatsApp line reads
 * tighter than ppipac's 22 pt at preview size too. Every other number comes
 * from the mode's variant, not from a literal.
 */
const PREVIEW_MESSAGE_SIZE = 10.5;
const MESSAGE_SIZE = 16;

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
  /*
   * The bubble box is resolved exactly the way `message-row.tsx` resolves it:
   * same tokens, same variant. A preview that hardcoded 11/8/10 drew ppipac's
   * box on the WhatsApp card while the real bubble drew 10/6/6.
   */
  const frame = bubbleFrame(bubble, variantFor(id, bubble));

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
    bubbleRadius: frame.borderRadius,
    tailRadius: bubble.tailRadius,
    bubblePadX: frame.paddingHorizontal,
    bubblePadTop: frame.paddingTop,
    bubblePadBottom: frame.paddingBottom,
    bubbleMaxWidthPct: frame.maxWidthPercent,
    bubbleLineHeight: (frame.lineHeight * PREVIEW_MESSAGE_SIZE) / MESSAGE_SIZE,
    composerColor: chrome.composerColor,
    composerBarColor: colors.ground,
    composerRadius: chrome.composerRadius,
    composerInk: colors.muted,
    sendColor: chrome.sendColor,
    sendInk: chrome.sendInk,
  };
}
