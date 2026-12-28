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

/**
 * Bottom padding a chat column needs so the composer sits exactly on the IME.
 *
 * This is the single owner of the keyboard offset in the chat screen: the
 * column is padded by it and nothing else (no `KeyboardAvoidingView`, no OS
 * resize assumption), so the two can never be added on top of each other.
 *
 * `bottomInset` is only subtracted when the container already stops above the
 * bottom safe area (`Screen` with a bottom edge). The default chat screen runs
 * to the bottom of the screen, and the covered height includes the system bar
 * band, so the whole value is the right padding there.
 */
export function chatKeyboardPadding(input: {
  /** Covered height from `useKeyboardCoveredInset`; 0 when hidden. */
  coveredHeight: number;
  /** Bottom safe-area inset the container may already exclude. */
  bottomInset?: number;
  /**
   * True when the parent already ends above the bottom safe area (e.g. a
   * `Screen` with `edges` including `bottom`).
   */
  containerExcludesBottomInset?: boolean;
  /**
   * Bottom band already taken by a flow sibling below the chat column (the
   * workspace dock in clip pal). The covered height is measured from the screen
   * bottom, so that band is inside it: subtract it once while the keyboard is
   * open, or the column ends above the IME by exactly the dock height.
   */
  reservedBottom?: number;
}): number {
  const covered = Number.isFinite(input.coveredHeight)
    ? Math.max(0, input.coveredHeight)
    : 0;
  if (covered === 0) return 0;
  const alreadyExcluded = input.containerExcludesBottomInset === true
    ? Math.max(0, input.bottomInset ?? 0)
    : 0;
  const reserved = Number.isFinite(input.reservedBottom)
    ? Math.max(0, input.reservedBottom ?? 0)
    : 0;
  return Math.round(Math.max(0, covered - alreadyExcluded - reserved));
}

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

/**
 * Whether RN's `KeyboardAvoidingView` may be mounted on this platform.
 *
 * Android pads for the IME itself through `useKeyboardInset` (and
 * `chatKeyboardPadding`), so `KeyboardAvoidingView` would only ever mount with
 * `behavior` undefined there. React Native 0.88's class still calls
 * `_setBottom(0)` (a `setState`) from `componentDidMount`, which during a
 * screen mount right after a share-intent resume chained into
 * "Maximum update depth exceeded" before the login screen could paint. iOS is
 * the one platform that actually uses the component's padding behavior.
 */
export function usesNativeKeyboardAvoiding(platform: string): boolean {
  return platform === "ios";
}
