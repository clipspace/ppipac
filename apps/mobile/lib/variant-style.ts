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
import type { Variant } from "./variant";

/**
 * WhatsApp's read receipt. Measured: `#53BDEB`, literal in the shipped colour
 * table (`docs/WHATSAPP-REFERENCE.md` §3). It is not the mode accent — the
 * accent is the send/badge green — so it cannot come from the palette.
 */
export const MEASURED_READ_TICK = "#53BDEB";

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
  /** `(height - avatar) / 2`, which is what today's padding 11 + minHeight 68 draws. */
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
