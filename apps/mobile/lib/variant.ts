//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Structural variant layer.
 *
 * A palette changes the paint; a mode also changes the *shape*. `Variant` is
 * the one flat object a component reads for that shape, so no component has to
 * ask `mode === "whatsapp"`. The keys are named the way they read at the call
 * site (`"row.height"`, `"bubble.tail"`) but the object itself is flat on
 * purpose: each mode is a `Partial<Variant>` and the resolver is one shallow
 * `{ ...defaults, ...mode }`, so a mode that says nothing about a key renders
 * exactly what ppipac renders today. Porting a surface is therefore
 * incremental and cannot regress a mode.
 *
 * Defaults are ppipac's own shape, not a wish list: the row sits on the modern
 * 72 dp / 48 dp pitch, and geometry that already has a token (`bubbleRadius`,
 * `padX/padY/padBottom`, `timestamp`) is passed into `variantFor` from the
 * resolved `BubbleTokens` instead of being repeated here — one source, and a
 * test pins the two together.
 *
 * A mode switch reloads the bundle (see `palettes.ts`), so the variant is
 * resolved once in `theme.ts` like `colors`. `StyleSheet.create` stays at
 * module scope; `useVariant()` exists so live switching later touches one file.
 *
 * Deliberately NOT here: measured geometry that lives in `bubbleTokens` /
 * `chromeTokens` (radii, fills, composer radius) and anything a screenshot
 * cannot settle — `docs/WHATSAPP-REFERENCE.md` marks those UNVERIFIED and they
 * keep today's default.
 *
 * `"settings.rows"` was declared here but nothing read it; it is gone rather
 * than kept as a promise. The settings row is now one shape (56 dp, leading
 * icon when given, trailing chevron icon) in every mode.
 */

import type { AppearanceMode, BubbleTokens } from "./appearance";
import { META_GAP, META_GUTTER } from "./bubble-meta";

export interface BubblePadding {
  x: number;
  top: number;
  bottom: number;
}

/** Rounded corners as a shape, not a colour. `corner` draws one sharper corner. */
export type BubbleTail = "corner" | "none";
/** `read` is WhatsApp's measured blue receipt tick; `accent` is the mode accent. */
export type TickInk = "accent" | "read";
export type InboxHeader = "search" | "title";
export type ComposerShape = "pill" | "box";
/** Where an unread marker sits: on the preview line, under the time, or a bare dot. */
export type UnreadPlacement = "preview" | "under-time" | "dot";
/** How a day separator and a system notice are drawn. */
export type SeparatorStyle = "rules" | "chip" | "text";

export interface Variant {
  /* Bubble */
  "bubble.radius": number;
  /** Share of the row width a bubble may take; 79 is WhatsApp's measured width. */
  "bubble.maxWidthPct": number;
  "bubble.padding": BubblePadding;
  "bubble.tail": BubbleTail;
  /** Line box of the bubble body; compact 20 pt toward WhatsApp's measured 20. */
  "bubble.lineHeight": number;
  /* Time and receipts */
  "meta.inline": boolean;
  /** Air before the time when it sits on the last text line. */
  "meta.gutter": number;
  "meta.tickColor": TickInk;
  /** Stamp every bubble, not only the newest one of a group (WhatsApp). */
  "meta.everyBubble": boolean;
  /* Separators */
  "separator.style": SeparatorStyle;
  /* Chat */
  /** Draw the mode's own wallpaper behind the thread (WhatsApp's doodle). */
  "chat.wallpaper": boolean;
  /* Inbox row */
  "row.height": number;
  "row.avatar": number;
  /** Inbox gutter: rows, wordmark and the chip row share it. */
  "row.inset": number;
  /** Diameter of the unread badge. */
  "row.unread": number;
  /** Where the unread marker sits (WhatsApp under the time, Instagram a dot). */
  "row.unreadPlacement": UnreadPlacement;
  "row.divider": boolean;
  "row.nameSize": number;
  "row.previewSize": number;
  "row.timeSize": number;
  /** Paint the timestamp with the accent while the row is unread. */
  "row.unreadTime": boolean;
  /** Prefix a group row's snippet with the sender's name. */
  "row.senderPrefix": boolean;
  /** Stagger-and-rise entrance on the first inbox paint; WhatsApp has none. */
  "row.entrance": boolean;
  /* Inbox header and filters */
  "header.kind": InboxHeader;
  "chip.height": number;
  "chip.gap": number;
  /* Composer */
  "composer.shape": ComposerShape;
  "composer.pillHeight": number;
  "composer.actionSize": number;
  /** Line box of the composer field; ppipac 22, measured WhatsApp 20. */
  "composer.lineHeight": number;
}

/** ppipac's own shape; every mode is a partial on top. */
export const VARIANT_DEFAULTS: Variant = {
  "bubble.radius": 16,
  "bubble.maxWidthPct": 79,
  "bubble.padding": { x: 9, top: 6, bottom: 8 },
  "bubble.tail": "corner",
  "bubble.lineHeight": 20,
  "meta.inline": true,
  "meta.gutter": META_GAP,
  "meta.tickColor": "accent",
  "meta.everyBubble": false,
  "separator.style": "rules",
  "chat.wallpaper": false,
  "row.height": 72,
  "row.avatar": 48,
  "row.inset": 16,
  "row.unread": 21,
  "row.unreadPlacement": "preview",
  "row.divider": true,
  "row.nameSize": 16,
  "row.previewSize": 13.5,
  "row.timeSize": 11,
  "row.unreadTime": false,
  "row.senderPrefix": false,
  "row.entrance": true,
  "header.kind": "search",
  "chip.height": 36,
  "chip.gap": 8,
  "composer.shape": "pill",
  "composer.pillHeight": 44,
  "composer.actionSize": 44,
  "composer.lineHeight": 22,
};

/**
 * What each mode changes on top of the defaults. `ppipac` deliberately says
 * nothing: the defaults *are* ppipac, so the circle cannot be redrawn by a
 * partial that forgets to repeat a value.
 *
 * WhatsApp values are the ones measured in `docs/WHATSAPP-REFERENCE.md` §5–7.
 * The bubble's own geometry (radius, padding, time placement) is not repeated
 * here: those are bubble tokens, and the resolver reads them from there.
 */
export const MODE_VARIANTS: Record<AppearanceMode, Partial<Variant>> = {
  ppipac: {},
  beeper: {},
  yord: {},
  instagram: {
    "separator.style": "text",
    "row.height": 72,
    "row.avatar": 56,
    "row.unread": 8,
    "row.unreadPlacement": "dot",
  },
  whatsapp: {
    "bubble.maxWidthPct": 79,
    "bubble.tail": "none",
    "bubble.lineHeight": 20,
    "meta.gutter": META_GUTTER,
    "meta.tickColor": "read",
    "meta.everyBubble": true,
    "separator.style": "chip",
    "chat.wallpaper": true,
    "row.height": 77,
    "row.avatar": 49,
    "row.inset": 14,
    "row.unread": 20,
    "row.unreadPlacement": "under-time",
    "row.divider": false,
    "row.nameSize": 17,
    "row.previewSize": 14,
    "row.timeSize": 12,
    "row.unreadTime": true,
    "row.senderPrefix": true,
    "row.entrance": false,
    "header.kind": "title",
    "chip.height": 32,
    "chip.gap": 10,
    "composer.pillHeight": 48,
    "composer.actionSize": 48,
    "composer.lineHeight": 20,
  },
};

/** The bubble tokens the resolver needs; a subset of `BubbleTokens`. */
export type VariantGeometry = Pick<
  BubbleTokens,
  "bubbleRadius" | "padX" | "padY" | "padBottom" | "timestamp"
>;

/**
 * One flat merge: defaults, then the mode, then the token geometry the mode
 * already declares. Tokens win because the mode's bubble block is the measured
 * source and the variant must not be able to contradict it.
 */
export function variantFor(id: string, tokens: VariantGeometry): Variant {
  const mode = MODE_VARIANTS[id as AppearanceMode] ?? {};
  return {
    ...VARIANT_DEFAULTS,
    ...mode,
    "bubble.radius": tokens.bubbleRadius,
    "bubble.padding": {
      x: tokens.padX,
      top: tokens.padY,
      bottom: tokens.padBottom,
    },
    "meta.inline": tokens.timestamp === "inline",
  };
}

/** Every key, so a renamed key fails a test instead of silently doing nothing. */
export const VARIANT_KEYS = Object.keys(VARIANT_DEFAULTS) as (keyof Variant)[];
