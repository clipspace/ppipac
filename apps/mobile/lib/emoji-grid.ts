/**
 * Pure layout math for the emoji gallery grid.
 *
 * Kept out of the component so the column/cell sizing and the keyboard
 * handling can be tested directly. The Android activity is `adjustResize`, so
 * `windowHeight` may already exclude the keyboard; subtracting the measured
 * IME height again would double-count it. We subtract only when the window did
 * not shrink by at least half the reported keyboard height.
 */

export const EMOJI_GRID_GAP = 4;
export const EMOJI_GRID_MIN_CELL = 44;
export const EMOJI_GRID_MAX_CELL = 52;
export const EMOJI_GRID_MIN_COLUMNS = 5;
export const EMOJI_GRID_MAX_COLUMNS = 9;
export const EMOJI_GRID_MIN_HEIGHT = 200;
export const EMOJI_GRID_MAX_HEIGHT = 380;
export const EMOJI_GRID_HEIGHT_RATIO = 0.42;

export interface EmojiGridMetrics {
  columns: number;
  /** Width/height of one emoji target in points. */
  cellSize: number;
  /** Height of the scrollable grid viewport in points. */
  gridHeight: number;
  /** Window height left after accounting for the keyboard exactly once. */
  availableHeight: number;
  /** True when the keyboard height was subtracted from `windowHeight`. */
  keyboardSubtracted: boolean;
}

export interface EmojiGridInput {
  /** Measured content width inside the sheet gutters, or a screen fallback. */
  width: number;
  /** Current window height (already shrunk by adjustResize on Android). */
  windowHeight: number;
  /**
   * Full screen height, used to tell an already-resized window from an
   * overlaid keyboard (iOS) or an Android 15 modal that no longer resizes.
   */
  screenHeight?: number;
  /** Measured keyboard height in points; 0 when closed. */
  keyboardInset?: number;
}

export function gridMetrics({
  width,
  windowHeight,
  screenHeight,
  keyboardInset = 0,
}: EmojiGridInput): EmojiGridMetrics {
  const safeWidth = Math.max(240, Number.isFinite(width) ? width : 240);
  const columns = Math.max(
    EMOJI_GRID_MIN_COLUMNS,
    Math.min(
      EMOJI_GRID_MAX_COLUMNS,
      Math.floor(
        (safeWidth + EMOJI_GRID_GAP) /
          (EMOJI_GRID_MIN_CELL + EMOJI_GRID_GAP),
      ),
    ),
  );
  const cellSize = Math.min(
    EMOJI_GRID_MAX_CELL,
    Math.floor(
      (safeWidth - EMOJI_GRID_GAP * (columns - 1)) / columns,
    ),
  );

  const inset = Number.isFinite(keyboardInset) ? Math.max(0, keyboardInset) : 0;
  const windowH = Number.isFinite(windowHeight)
    ? Math.max(0, windowHeight)
    : 0;
  const screenH =
    screenHeight !== undefined && Number.isFinite(screenHeight)
      ? Math.max(0, screenHeight)
      : undefined;
  const windowShrankForKeyboard =
    inset > 0 &&
    screenH !== undefined &&
    screenH > windowH &&
    screenH - windowH >= inset * 0.5;
  const keyboardSubtracted = inset > 0 && !windowShrankForKeyboard;
  const availableHeight = keyboardSubtracted
    ? Math.max(0, windowH - inset)
    : windowH;
  const gridHeight = Math.max(
    EMOJI_GRID_MIN_HEIGHT,
    Math.min(
      EMOJI_GRID_MAX_HEIGHT,
      Math.round(availableHeight * EMOJI_GRID_HEIGHT_RATIO),
    ),
  );

  return {
    columns,
    cellSize,
    gridHeight,
    availableHeight,
    keyboardSubtracted,
  };
}
