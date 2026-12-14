/**
 * Geometry and follow rules for the conversation list's bottom edge.
 *
 * The list is inverted: `contentOffset.y === 0` is the newest message, and any
 * positive offset is further up the history. The composer is docked over the
 * bottom of that list (see the chat screen), so the scroll content has to end
 * above it: the padding at the visual bottom is the *only* number that decides
 * where the newest bubble stops, and it has one owner — the measured height of
 * the composer box.
 *
 * The reply/edit banner and the staged-attachment strip live inside that box,
 * so they are included by construction and cannot be counted twice. The
 * estimates below only cover the frame or two between a banner appearing and
 * the next `onLayout`. The keyboard is never part of the number: the
 * keyboard-avoiding container owns the IME inset, and the composer box already
 * ends above the keyboard.
 */

/** Air between the newest bubble and the composer's top edge. */
export const COMPOSER_TAIL = 8;

/** The input row (44) plus its 6pt top padding, from `components/composer.tsx`. */
export const COMPOSER_BASE_HEIGHT = 50;

/** Reply/edit banner, estimated until the composer reports its real height. */
export const REPLY_BANNER_HEIGHT = 40;

export interface ListBottomInsetInput {
  /**
   * Height of the composer box as measured by `onLayout`. It already contains
   * the reply banner, the staged strip, the nav-bar tail and the composer's own
   * hair-thin chrome, so nothing else is added to it.
   */
  composerHeight: number;
  /** Reply/edit banner height; only used before the first measurement. */
  replyHeight?: number;
  /** Staged-attachment strip height; only used before the first measurement. */
  stagedHeight?: number;
  /** Bottom safe-area inset; only used for the closed-keyboard estimate. */
  safeArea?: number;
  /** True while the IME covers the bottom safe area; the estimate drops it. */
  keyboardCovered?: boolean;
  /** Air between the newest bubble and the composer. Defaults to the tail. */
  tail?: number;
}

/** Non-negative finite number, or 0 for a missing/garbage one. */
function positive(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, value)
    : 0;
}

/**
 * Points the scroll content must be padded by at its visual bottom so the
 * newest bubble clears the composer, reply banner and staged strip included.
 *
 * Measured height wins outright: the caller passes `composerHeight` as soon as
 * `onLayout` has fired, and the estimates below are dead weight from then on.
 * The tail is added exactly once. The result is never negative, so a first
 * frame with no measurement cannot push the list up out of the screen.
 */
export function listBottomInset({
  composerHeight,
  replyHeight = 0,
  stagedHeight = 0,
  safeArea = 0,
  keyboardCovered = false,
  tail = COMPOSER_TAIL,
}: ListBottomInsetInput): number {
  const measured = positive(composerHeight);
  const box =
    measured > 0
      ? measured
      : COMPOSER_BASE_HEIGHT +
        positive(replyHeight) +
        positive(stagedHeight) +
        // Closed, the composer clears the navigation bar itself; open, the IME
        // covers that bar, so only its key tail is left.
        (keyboardCovered ? 0 : positive(safeArea));
  return Math.round(Math.max(0, box + positive(tail)));
}

/**
 * Whether the reader is close enough to the newest message that a new one must
 * stay glued to the bottom instead of anchoring the row they are looking at.
 *
 * `offsetFromBottom` is the inverted list's `contentOffset.y` (0 = newest). A
 * negative offset is iOS rubber-banding past the end and still counts as the
 * tail; an offset we have not measured yet (NaN) does not, because yanking a
 * reader down the history on a guess is worse than leaving them where they are.
 */
export function shouldFollowTail({
  offsetFromBottom,
  threshold,
}: {
  offsetFromBottom: number;
  threshold: number;
}): boolean {
  if (!Number.isFinite(offsetFromBottom)) return false;
  const slack = Number.isFinite(threshold) ? Math.max(0, threshold) : 0;
  return offsetFromBottom <= slack;
}
