//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Where the time/tick row can sit inside a text bubble.
 *
 * WhatsApp hugs the text with the timestamp: when the last line of a message is
 * short, the time is drawn on that same line, right aligned. React Native has
 * no CSS float, so the row is drawn absolutely in the bottom-right corner of
 * the text box and the text is left untouched. That only works if the corner is
 * provably empty, which is what this module decides.
 *
 * The decision is pure so the geometry can be unit tested without a device: the
 * caller feeds the measured last line (from `onTextLayout`), the width of the
 * text box it wrapped inside, the measured width of the whole meta row (time,
 * ticks, "edited", "Not sent") and the minimum air it wants between them.
 */

/** Air between the last glyph of the text and the timestamp. */
export const META_GAP = 4;

/**
 * The measured WhatsApp gutter: its text layout keeps 11 dp free at the end of
 * the last line before the time may join it (`docs/WHATSAPP-REFERENCE.md` §6).
 * ppipac keeps `META_GAP`; the mode's variant picks which one is in force.
 */
export const META_GUTTER = 11;

export interface BubbleMetaFit {
  /** Width of the last text line; 0 before the text has laid out. */
  lastLineWidth: number;
  /** Width of the text box the last line ended in (its longest line). */
  containerWidth: number;
  /** Measured width of the timestamp/tick row; 0 before it laid out. */
  metaWidth: number;
  /** Minimum air between text and timestamp. */
  gap?: number;
  /**
   * Left edge of the last line. Anything but ~0 means the free space is not at
   * the right edge (RTL, centred text), so the row cannot be anchored there.
   */
  lastLineX?: number;
}

/**
 * `true` only when the meta row fits beside the last line with `gap` to spare.
 * Everything unmeasured, empty or non-finite answers `false`: a stacked row is
 * always readable, an overlapping one is not.
 */
export function metaFitsOnLastLine({
  lastLineWidth,
  containerWidth,
  metaWidth,
  gap = META_GAP,
  lastLineX = 0,
}: BubbleMetaFit): boolean {
  if (
    !Number.isFinite(lastLineWidth) ||
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(metaWidth) ||
    !Number.isFinite(gap) ||
    !Number.isFinite(lastLineX)
  ) {
    return false;
  }
  // No text to hug, nothing measured yet, or no air to give.
  if (lastLineWidth <= 0 || containerWidth <= 0 || metaWidth <= 0 || gap <= 0) {
    return false;
  }
  // The last line must start at the left edge: in RTL the free space is on the
  // other side, and a right-anchored row would land on top of the text.
  if (lastLineX > 0.5) return false;

  // Space left over after the last line, which is where the row would go.
  const free = containerWidth - lastLineWidth;
  return free >= metaWidth + gap;
}

/** Where the time/tick row sits relative to the text inside one bubble. */
export type BubbleTimePlacement = "stacked" | "row" | "float";

export interface TimePlacementFit {
  /** The mode wants the timestamp inline when the geometry allows it. */
  metaInline: boolean;
  /** The bubble draws a timestamp at all. */
  timeInside: boolean;
  /** The text is the last thing in the bubble (no media, poll, retry...). */
  timeCanHugText: boolean;
  /** A quoted reply block sits above the text inside the same bubble. */
  hasQuote: boolean;
  /** Latched: a single-line bubble can widen and share its line with time. */
  timeJoinsLine: boolean;
  /** Measured last text line; null before/after a rejected measurement. */
  lastLine: { count: number; width: number; x: number } | null;
  textBoxWidth: number;
  metaWidth: number;
  gutter: number;
}

/**
 * Pick where the time row sits for one bubble.
 *
 * A quoted reply always gets its own footer row: the quote header above the
 * text makes the bubble at least as wide as the quote, so a reserve derived
 * from the text line alone does not describe the space the timestamp actually
 * occupies. Keeping the meta below the text guarantees the reply text keeps its
 * full width and line height (diacritics included) and can never be overlapped
 * by the timestamp, whether the reply is one short word or wraps over lines.
 */
export function timePlacementFor({
  metaInline,
  timeInside,
  timeCanHugText,
  hasQuote,
  timeJoinsLine,
  lastLine,
  textBoxWidth,
  metaWidth,
  gutter,
}: TimePlacementFit): BubbleTimePlacement {
  if (!metaInline || !timeInside || !timeCanHugText) return "stacked";
  if (hasQuote) return "stacked";
  if (timeJoinsLine) return "row";
  if (
    lastLine &&
    lastLine.count > 1 &&
    metaFitsOnLastLine({
      lastLineWidth: lastLine.width,
      containerWidth: textBoxWidth,
      metaWidth,
      gap: gutter,
      lastLineX: lastLine.x,
    })
  ) {
    return "float";
  }
  return "stacked";
}

/* -------------------------------------------------------------------------- */
/* Reply quote                                                                */
/* -------------------------------------------------------------------------- */

export interface ReplyQuoteLayout {
  /**
   * A percentage maxWidth on the quote resolved against the row width in
   * Yoga, not the shrink-wrapped bubble, so a short reply under a quote was
   * stretched into a huge empty bubble. It stays null so the quote is
   * content-sized; the row still applies this field directly.
   */
  maxWidthPercent: number | null;
  showAuthor: boolean;
  /** Long author names are capped to one ellipsized line. */
  authorNumberOfLines: 0 | 1;
  showSnippet: boolean;
  /** A long quoted snippet is capped to two lines. */
  snippetNumberOfLines: 1 | 2;
}

export interface ReplyQuoteContent {
  author?: string | null;
  snippet?: string | null;
  /** The quoted message is media, so its snippet is a short media label. */
  quotedHasMedia?: boolean;
}

/**
 * Width/content policy for the quote block inside a reply bubble.
 *
 * Regression note: the original bug was the quote's `maxWidth: "92%"` (a
 * percentage that Yoga resolved against the row's width) plus an uncapped
 * author line. Removing the percentage cap and capping the author to one line
 * leaves the bubble free to shrink-wrap short content such as
 * "Damian Losos / Photo" + "tufff"; `flexShrink`/`minWidth` only let long
 * quotes wrap inside that measured width.
 */
export function replyQuoteLayout({
  author,
  snippet,
  quotedHasMedia = false,
}: ReplyQuoteContent = {}): ReplyQuoteLayout {
  const authorText = (author ?? "").trim();
  const snippetText = (snippet ?? "").trim();
  const showAuthor = authorText.length > 0;
  const showSnippet = snippetText.length > 0 || quotedHasMedia;
  return {
    maxWidthPercent: null,
    showAuthor,
    authorNumberOfLines: showAuthor ? 1 : 0,
    showSnippet,
    snippetNumberOfLines: showSnippet ? 2 : 1,
  };
}

/* -------------------------------------------------------------------------- */
/* Media box                                                                   */
/* -------------------------------------------------------------------------- */

/** `message-row.tsx` pads every row by this much on each side. */
export const MESSAGE_ROW_INSET = 12;
/** Group incoming rows reserve 28 pt for the avatar plus an 8 pt gap. */
export const GROUP_GUTTER = 36;
/** The bubble leaves 4 pt on each side around media. */
export const MEDIA_BUBBLE_PADDING = 4;
/** One tall photo may not fill the whole thread. */
export const MEDIA_MAX_WIDTH = 340;
export const MEDIA_MIN_HEIGHT = 120;
export const MEDIA_MAX_HEIGHT = 340;

/**
 * Width available to media inside the bubble, from the same numbers the row
 * itself lays out with: the 12 pt row inset, the mode's max-width share and the
 * group avatar gutter. The old hard-coded `(screenWidth - 24) * 0.82 - 8` was
 * wider than WhatsApp's 79 % column, so `bubbleMedia` clipped the right edge.
 */
export function mediaBoxWidth(
  screenWidth: number,
  maxWidthPct: number,
  groupGutter = 0,
): number {
  if (!Number.isFinite(screenWidth) || !Number.isFinite(maxWidthPct)) return 0;
  const rowWidth = Math.max(0, screenWidth - MESSAGE_ROW_INSET * 2);
  const column = Math.max(0, rowWidth - Math.max(0, groupGutter));
  const cap = (column * Math.max(0, maxWidthPct)) / 100;
  return Math.max(
    0,
    Math.min(MEDIA_MAX_WIDTH, Math.floor(cap) - MEDIA_BUBBLE_PADDING * 2),
  );
}

export interface MediaBox {
  width: number;
  height: number;
}

/** A seeded/missing-media card gets a bounded box so Yoga cannot shrink-wrap it. */
export const PLACEHOLDER_CARD_MAX_WIDTH = 260;
export const PLACEHOLDER_CARD_MIN_HEIGHT = 64;
export const PLACEHOLDER_CARD_MAX_HEIGHT = 260;
/** Fallback aspect (width/height) when the payload carried no dimensions. */
export const PLACEHOLDER_CARD_FALLBACK_RATIO = 4 / 3;

/**
 * Bounded box for a placeholder or generic file card inside a shrink-wrapped
 * message bubble. A `width: "100%"` card had no explicit parent width there,
 * so Yoga collapsed its text column to one character per line. The card width
 * is the available media column capped at a realistic card width, and the
 * height follows the media ratio (clamped both ways) with a readable fallback.
 */
export function placeholderCardBox(
  availableWidth: number,
  ratio: number = Number.NaN,
): MediaBox {
  const safeRatio =
    Number.isFinite(ratio) && ratio > 0
      ? Math.min(4, Math.max(0.25, ratio))
      : PLACEHOLDER_CARD_FALLBACK_RATIO;
  const available =
    Number.isFinite(availableWidth) && availableWidth > 0
      ? Math.floor(availableWidth)
      : PLACEHOLDER_CARD_MAX_WIDTH;
  const width = Math.max(0, Math.min(PLACEHOLDER_CARD_MAX_WIDTH, available));
  const height = Math.max(
    PLACEHOLDER_CARD_MIN_HEIGHT,
    Math.min(PLACEHOLDER_CARD_MAX_HEIGHT, Math.round(width / safeRatio)),
  );
  return { width, height };
}

/**
 * Fit an image ratio inside the media box without cropping it: cap the height
 * first, then let the width shrink to keep the ratio. Clamping both sides
 * independently (the old code) turned a tall screenshot into a centre-cropped
 * 268×340 frame.
 */
export function fitMediaBox(width: number, ratio: number): MediaBox {
  if (!Number.isFinite(width) || width <= 0) {
    return { width: 0, height: MEDIA_MIN_HEIGHT };
  }
  const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const height = Math.max(
    MEDIA_MIN_HEIGHT,
    Math.min(MEDIA_MAX_HEIGHT, Math.round(width / safeRatio)),
  );
  return {
    width: Math.max(0, Math.min(width, Math.round(height * safeRatio))),
    height,
  };
}

/* -------------------------------------------------------------------------- */
/* Measure cache                                                               */
/* -------------------------------------------------------------------------- */

/** The measured bubble geometry one message keeps across a list recycle. */
export interface CachedBubbleMeasure {
  lastLine: { count: number; width: number; x: number } | null;
  textBoxWidth: number;
  metaWidth: number;
  /** Latched: a bubble with a single text line widens for the time. */
  timeJoinsLine: boolean;
  /**
   * The single line wrapped once the meta reserve was applied. Kept so the
   * bubble stays stacked instead of flipping back to a one-line trial forever.
   */
  timeRowWrapped: boolean;
}

export interface TimeRowDecision {
  timeJoinsLine: boolean;
  timeRowWrapped: boolean;
}

/**
 * Decide whether the time may share the text line from one layout pass.
 *
 * A one-line measurement taken *without* the reserve is only a trial: the next
 * pass lays the text out with the reserve applied. It latches only when that
 * second measurement is still one line. If the reserve wraps the text onto a
 * second line, the row is rejected and the bubble stays stacked (with the full
 * text and no right padding) at this width.
 */
export function nextTimeRowDecision({
  lineCount,
  previousJoinsLine,
  previouslyWrapped,
  metaWidth,
}: {
  lineCount: number;
  previousJoinsLine: boolean;
  previouslyWrapped: boolean;
  metaWidth: number;
}): TimeRowDecision {
  if (!Number.isFinite(lineCount) || lineCount <= 0) {
    return {
      timeJoinsLine: previousJoinsLine,
      timeRowWrapped: previouslyWrapped,
    };
  }
  const reserveApplied = previousJoinsLine && metaWidth > 0;
  if (lineCount > 1) {
    if (reserveApplied) {
      return { timeJoinsLine: false, timeRowWrapped: true };
    }
    return {
      timeJoinsLine: previousJoinsLine,
      timeRowWrapped: previouslyWrapped,
    };
  }
  if (previouslyWrapped) {
    return { timeJoinsLine: false, timeRowWrapped: true };
  }
  if (previousJoinsLine) {
    // Keep waiting until the meta width is known and the reserve is applied.
    return { timeJoinsLine: true, timeRowWrapped: previouslyWrapped };
  }
  // A one-line bubble tries the row once; the next pass has the reserve.
  return { timeJoinsLine: true, timeRowWrapped: false };
}

export interface MeasureCache {
  get(messageId: string): CachedBubbleMeasure | undefined;
  set(messageId: string, measure: CachedBubbleMeasure): void;
  size(): number;
}

/**
 * A tiny LRU keyed by message id. FlashList recycles cells, so without it a
 * row that scrolls back into view starts stacked and jumps inline again; with
 * it the first render already has the numbers from the last visit. Entries
 * carry their own `textBoxWidth`, and the caller drops one measured at another
 * width.
 */
export function createMeasureCache(limit = 60): MeasureCache {
  const max = Math.max(1, Math.floor(limit));
  const entries = new Map<string, CachedBubbleMeasure>();
  return {
    get(messageId) {
      const hit = entries.get(messageId);
      if (!hit) return undefined;
      // Touch: the most recently read entry is the last to be evicted.
      entries.delete(messageId);
      entries.set(messageId, hit);
      return hit;
    },
    set(messageId, measure) {
      entries.delete(messageId);
      entries.set(messageId, measure);
      while (entries.size > max) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    size() {
      return entries.size;
    },
  };
}

/**
 * Right padding a single-line bubble reserves once the time joins its line, so
 * the text is laid out against the final width in one pass instead of
 * re-wrapping after the meta mounts.
 */
export function metaReserve(
  measure: Pick<CachedBubbleMeasure, "timeJoinsLine" | "metaWidth">,
  gutter: number,
): number {
  if (!measure.timeJoinsLine || measure.metaWidth <= 0) return 0;
  return measure.metaWidth + Math.max(0, gutter);
}
