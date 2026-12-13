//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * Points of the screen the on-screen keyboard covers, including the system bars
 * the IME is drawn above.
 *
 * React Native's `endCoordinates.height` is *not* that number. `ReactRootView`
 * reports `imeInsets.bottom - barInsets.bottom`, i.e. it subtracts the
 * navigation bar, on the assumption that the app window ends at the nav bar.
 * Under edge-to-edge (Expo SDK 54+, mandatory from SDK 55) the window reaches
 * the bottom of the screen, so a view pinned to the bottom and padded by that
 * value leaves its last `barInsets.bottom` points *under* the keyboard — the
 * composer disappearing behind Gboard's suggestion strip is exactly that gap
 * (a 3-button bar is ~48dp, a gesture bar ~24dp).
 *
 * `endCoordinates.screenY` is the top of the IME in screen coordinates, so the
 * distance from it to the bottom of the screen is the whole covered area, bars
 * included. It is only trusted as a top-up of the system-bar band: some
 * `softInputMode`s report a visible frame that already excludes the IME, and a
 * stale or zero `screenY` must never pad a whole screen.
 */

/** Largest correction the screen measurement may add to the event value. */
export const SYSTEM_BAR_BAND = 96;

export function keyboardCoveredHeight(input: {
  /** `endCoordinates.height`, in points. */
  height: number;
  /** `endCoordinates.screenY`, in points from the top of the screen. */
  screenY: number;
  /** `Dimensions.get("screen").height`, in points. */
  screenHeight: number;
  /**
   * Bottom safe-area inset the caller knows about. Not required: the screen
   * measurement recovers the bar on its own, this only makes the base value
   * exact for `softInputMode`s that report a short `screenY`.
   */
  bottomInset?: number;
}): number {
  const { height, screenY, screenHeight, bottomInset = 0 } = input;
  if (!Number.isFinite(height) || height <= 0) return 0;

  const fromEvent =
    height + Math.max(0, Number.isFinite(bottomInset) ? bottomInset : 0);
  const fromScreen =
    Number.isFinite(screenY) && screenY > 0 && screenY < screenHeight
      ? screenHeight - screenY
      : 0;

  // Prefer the screen measurement when it is bigger (it is the only one that
  // cannot be short), but never let it jump past the system-bar band.
  if (fromScreen > fromEvent) {
    return Math.min(fromScreen, fromEvent + SYSTEM_BAR_BAND);
  }
  return fromEvent;
}
