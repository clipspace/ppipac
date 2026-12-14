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
