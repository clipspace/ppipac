/**
 * Token → geometry helpers for the M3 chat bubble and inbox row.
 *
 * There is one visual system; no appearance modes exist. Kept pure so the
 * arithmetic can be unit-tested without React Native.
 */

import type { BubbleTokens, Variant } from "./theme";

export interface BubbleFrame {
  paddingHorizontal: number;
  paddingTop: number;
  paddingBottom: number;
  borderRadius: number;
  /** `maxWidth` needs a percentage string; the number is kept for tests. */
  maxWidthPercent: number;
  lineHeight: number;
}

export function bubbleFrame(_tokens: BubbleTokens, variant: Variant): BubbleFrame {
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

/** Timestamp / metadata ink inside a bubble (full opacity per M3 spec). */
export function bubbleMetaInk(tokens: BubbleTokens, outgoing: boolean): string {
  return outgoing ? tokens.outgoingMeta : tokens.incomingMeta;
}

/** Read-receipt ink: the M3 primary accent. */
export function tickInk(_variant: Variant, accent: string): string {
  return accent;
}

export interface RowFrame {
  minHeight: number;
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

export function rowFrame(variant: Variant): RowFrame {
  const previewScale = variant["row.previewSize"] / 13.5;
  return {
    minHeight: variant["row.height"],
    paddingVertical: Math.max(
      0,
      (variant["row.height"] - variant["row.avatar"]) / 2,
    ),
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
