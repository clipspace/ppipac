/**
 * Static reaction-chip metrics shared by `components/message-row.tsx` and its
 * unit guard. Kept free of React Native imports so the spacing that keeps the
 * emoji glyph unclipped under system font scaling can be tested directly.
 */
export const REACTION_CHIP_EMOJI_FONT_SIZE = 13;
export const REACTION_CHIP_EMOJI_LINE_HEIGHT = 18;
export const REACTION_CHIP_MIN_HEIGHT = 26;
export const REACTION_CHIP_PADDING_VERTICAL = 3;
/** Bottom padding inside the reaction band (negative margin pulls the row back). */
export const REACTION_BAND_PADDING_BOTTOM = 4;
export const REACTION_BAND_MARGIN_BOTTOM = -2;
/** Peak scale of the chip pop on mount / landing. */
export const REACTION_CHIP_POP_PEAK = 1.08;
