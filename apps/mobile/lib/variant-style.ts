//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Token → style numbers, in one pure place.
 *
 * `StyleSheet.create` runs at module load, so a component cannot compute these
 * in render without giving up the baked table. Keeping the arithmetic here
 * means the mapping is unit-testable without a device: a test can assert that
 * the active mode's declared tokens are exactly the numbers the row and the
 * bubble draw, which is the bug this pass exists to fix (23 of 26 tokens were
 * ignored).
 */

import type { BubbleTokens } from "./appearance";
import type { PaletteScheme } from "./palettes";
import { contrastRatio, mixColors, relativeLuminance } from "./scheme";
import type { Variant } from "./variant";

/**
 * WhatsApp's read receipt. Measured: `#53BDEB`, literal in the shipped colour
 * table (`docs/WHATSAPP-REFERENCE.md` §3). It is not the mode accent — the
 * accent is the send/badge green — so it cannot come from the palette.
 */
export const MEASURED_READ_TICK = "#53BDEB";

/**
 * WhatsApp classic chrome, used where the measured 2026 tokens are not what
 * the reference screens show at a glance: the compose FAB, the unread pill and
 * the send circle are the brand green, the inbox title is white in dark mode,
 * and the composer pill is the classic `#2A3942`.
 *
 * Kept here rather than in `appearance.ts` because these are mode chrome
 * *overrides* on top of the measured tokens, not a new palette: a mode that
 * does not name one falls back to exactly what it drew before.
 */
export const WHATSAPP_GREEN = "#25D366";
export const WHATSAPP_CHIP = "#1F2C34";
export const WHATSAPP_CHIP_ACTIVE = "#005C4B";
export const WHATSAPP_COMPOSER = "#2A3942";
export const WHATSAPP_HEADER = "#1F2C34";
export const WHATSAPP_LIGHT_INK = "#E9EDEF";
export const WHATSAPP_DARK_INK = "#0B141A";

export interface ModeChromeOverrides {
  /** Inbox wordmark. */
  titleInk?: string;
  /** Inbox filter chip: resting fill, selected fill and selected ink. */
  chipColor?: string;
  chipActive?: string;
  chipActiveInk?: string;
  /** Compose FAB: fill, glyph ink. */
  fabColor?: string;
  fabInk?: string;
  /** Unread count pill. */
  unreadBadge?: string;
  unreadBadgeInk?: string;
  /** Composer pill and its placeholder. */
  composerSurface?: string;
  composerPlaceholder?: string;
  /** Send / mic circle and its glyph. */
  sendColor?: string;
  sendInk?: string;
  /** Chat header surface and title ink. */
  headerSurface?: string;
  headerInk?: string;
}

/**
 * Chrome a mode redraws over its measured tokens. WhatsApp's brief values are
 * the classic dark set; the light scheme keeps the mirrored palette (a dark
 * chip on a white inbox would be a regression), so only dark is overridden.
 */
export function modeChromeOverrides(
  id: string,
  scheme: PaletteScheme,
): ModeChromeOverrides {
  if (id !== "whatsapp" || scheme !== "dark") return {};
  return {
    titleInk: "#FFFFFF",
    chipColor: WHATSAPP_CHIP,
    chipActive: WHATSAPP_CHIP_ACTIVE,
    chipActiveInk: WHATSAPP_LIGHT_INK,
    fabColor: WHATSAPP_GREEN,
    fabInk: "#FFFFFF",
    unreadBadge: WHATSAPP_GREEN,
    unreadBadgeInk: WHATSAPP_DARK_INK,
    composerSurface: WHATSAPP_COMPOSER,
    composerPlaceholder: WHATSAPP_LIGHT_INK,
    sendColor: WHATSAPP_GREEN,
    sendInk: "#FFFFFF",
    headerSurface: WHATSAPP_HEADER,
    headerInk: "#FFFFFF",
  };
}

/**
 * Whether a row keeps its network corner tag. In WhatsApp mode a WhatsApp row
 * is the norm, so its badge is noise; another network's tag still says
 * something and stays.
 */
export function showsSourceBadge(
  modeId: string,
  source: string,
  showSource: boolean,
): boolean {
  if (!showSource) return false;
  return !(modeId === "whatsapp" && source === "whatsapp");
}

/**
 * Whether the inbox should hand rows a source tag at all. One source leaves
 * nothing to compare, except in WhatsApp mode: there the mode hides WhatsApp's
 * own badge, so a WhatsApp-only list would lose it entirely.
 */
export function showsSourceTag(
  modeId: string,
  availableSources: number,
): boolean {
  return availableSources > 1 || modeId !== "whatsapp";
}

/**
 * Subtle shade behind the quoted original inside a reply bubble.
 *
 * Derived from the bubble fill and its body ink rather than hard-coded, so a
 * new palette or mode gets the same treatment automatically. A bubble with
 * contrast headroom (neutral incoming bubbles, light/white bubbles) shifts
 * 10 % toward its ink; a saturated bubble already close to the 4.5:1 floor
 * (white on blue, black on hot pink) shifts away from its ink so contrast only
 * grows while the shade still reads as distinct. Both stay a low-alpha step.
 */
export function quoteWash(bubbleColor: string, inkColor: string): string {
  const amount = 0.1;
  if (contrastRatio(inkColor, bubbleColor) >= 8) {
    return mixColors(bubbleColor, inkColor, amount);
  }
  const inkIsLighter =
    relativeLuminance(inkColor) > relativeLuminance(bubbleColor);
  return mixColors(bubbleColor, inkIsLighter ? "#000000" : "#FFFFFF", amount);
}

export interface BubbleFrame {
  paddingHorizontal: number;
  paddingTop: number;
  paddingBottom: number;
  borderRadius: number;
  /** `maxWidth` needs a percentage string; the number is kept for tests. */
  maxWidthPercent: number;
  lineHeight: number;
}

/** The bubble's measured box, from its tokens and the mode's variant. */
export function bubbleFrame(tokens: BubbleTokens, variant: Variant): BubbleFrame {
  return {
    paddingHorizontal: variant["bubble.padding"].x,
    paddingTop: variant["bubble.padding"].top,
    paddingBottom: variant["bubble.padding"].bottom,
    borderRadius: variant["bubble.radius"],
    maxWidthPercent: variant["bubble.maxWidthPct"],
    lineHeight: variant["bubble.lineHeight"],
  };
}

/** Body ink for one bubble, from its own side of the conversation. */
export function bubbleTextInk(tokens: BubbleTokens, outgoing: boolean): string {
  return outgoing ? tokens.outgoingText : tokens.incomingText;
}

/** Timestamp ink inside a bubble; a plain grey fails on the WhatsApp fills. */
export function bubbleMetaInk(tokens: BubbleTokens, outgoing: boolean): string {
  return outgoing ? tokens.outgoingMeta : tokens.incomingMeta;
}

/**
 * Read-receipt ink. `accent` keeps ppipac's green tick; `read` is the measured
 * WhatsApp blue. Both are returned as plain strings so an icon can use them.
 */
export function tickInk(variant: Variant, accent: string): string {
  return variant["meta.tickColor"] === "read" ? MEASURED_READ_TICK : accent;
}

export interface RowFrame {
  minHeight: number;
  /** `(height - avatar) / 2`, the vertical air the row's styles draw. */
  paddingVertical: number;
  inset: number;
  avatar: number;
  badge: number;
  nameSize: number;
  nameLineHeight: number;
  previewSize: number;
  previewLineHeight: number;
  timeSize: number;
  timeLineHeight: number;
}

/**
 * Inbox row geometry. The line heights are the ratios today's styles use
 * (16/21 for the name, 13.5/18 for the preview, 11/15.4 for the time), so a
 * mode that changes only a size keeps the rest of the row on the same grid.
 */
export function rowFrame(variant: Variant): RowFrame {
  /** 18 is the line box today's 13.5 pt snippet sits in. */
  const previewScale = variant["row.previewSize"] / 13.5;
  return {
    minHeight: variant["row.height"],
    paddingVertical: Math.max(0, (variant["row.height"] - variant["row.avatar"]) / 2),
    inset: variant["row.inset"],
    avatar: variant["row.avatar"],
    badge: variant["row.unread"],
    nameSize: variant["row.nameSize"],
    nameLineHeight: variant["row.nameSize"] * 1.3125,
    previewSize: variant["row.previewSize"],
    previewLineHeight: 18 * previewScale,
    timeSize: variant["row.timeSize"],
    timeLineHeight: variant["row.timeSize"] * 1.4,
  };
}
