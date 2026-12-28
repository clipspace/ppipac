/**
 * Box geometry for a single emoji drawn at an exact visual size.
 *
 * A colour emoji is wider and taller than its font size: Android's Noto Color
 * Emoji advances about 1.17–1.25 em and needs about 1.17 em of line height. A
 * `Text` squeezed into a `fontSize × fontSize` box is therefore cut off on the
 * right and at the bottom. The glyph gets its own larger box here, centred on
 * the logical `size × size` box so the surrounding animation math is unchanged.
 */

/** Text box edge relative to the font size; covers wide flags and ZWJ glyphs. */
export const EMOJI_GLYPH_BOX_RATIO = 1.6;

export interface EmojiGlyphBox {
  fontSize: number;
  lineHeight: number;
  width: number;
  height: number;
  /** Offset from the logical box's top-left corner; never positive. */
  left: number;
  top: number;
}

export function emojiGlyphBox(size: number): EmojiGlyphBox {
  const fontSize = Number.isFinite(size) && size > 0 ? size : 0;
  const edge = Math.ceil(fontSize * EMOJI_GLYPH_BOX_RATIO);
  const offset = fontSize === 0 ? 0 : (fontSize - edge) / 2;
  return {
    fontSize,
    lineHeight: edge,
    width: edge,
    height: edge,
    left: offset,
    top: offset,
  };
}

/** The plain red heart, with or without the emoji variation selector. */
export function isRedHeartEmoji(emoji: string | null | undefined): boolean {
  return (
    typeof emoji === "string" && /^\u2764[\ufe0e\ufe0f]?$/.test(emoji.trim())
  );
}
