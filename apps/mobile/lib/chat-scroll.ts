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

/**
 * Whether `maintainVisibleContentPosition` must be disabled for the inverted
 * list: `true` while the reader sits at the tail.
 *
 * At the tail the anchor's job ("keep the previously visible row where it was")
 * is exactly wrong after an insert: it re-anchors the old newest row and the
 * new bubble slides under the composer. Up the history the same correction is
 * what keeps the reader's place. It is the slack rule of `shouldFollowTail`,
 * named for the list prop it feeds.
 */
export function anchorDisabledAtTail({
  offsetFromBottom,
  threshold,
}: {
  offsetFromBottom: number;
  threshold: number;
}): boolean {
  return shouldFollowTail({ offsetFromBottom, threshold });
}

/** How long a tail pin keeps re-asserting offset 0 after a send or arrival. */
export const TAIL_PIN_MS = 600;

/** True while the deadline-based tail pin still has time left. */
export function tailPinActive(now: number, until: number): boolean {
  return Number.isFinite(until) && until > now;
}

export type TailPinEvent =
  | { type: "content"; now: number; offsetFromBottom: number; threshold: number }
  | { type: "drag"; now: number; offsetFromBottom: number; threshold: number }
  | { type: "tick"; now: number };

/**
 * Next deadline for the tail pin, or 0 when it is done.
 *
 * `content` keeps an armed pin even when the offset is past the slack:
 * FlashList's own correction moves the list by the new row's height right
 * after an insert, and reading that scroll as "the reader left" is exactly
 * how the one-shot pin used to disarm itself. With no pin armed it arms only
 * at the tail, so an incoming message follows but a reader up the history is
 * never yanked down. `drag` is the finger: inside the slack it keeps the
 * deadline, past it the reader owns the list. `tick` is the timer.
 */
export function nextTailPin(
  until: number,
  event: TailPinEvent,
  window = TAIL_PIN_MS,
): number {
  switch (event.type) {
    case "content": {
      if (tailPinActive(event.now, until)) return until;
      if (!shouldFollowTail(event)) return 0;
      const span = Number.isFinite(window) ? Math.max(0, window) : 0;
      return event.now + span;
    }
    case "drag":
      return tailPinActive(event.now, until) && shouldFollowTail(event)
        ? until
        : 0;
    case "tick":
      return tailPinActive(event.now, until) ? until : 0;
  }
}

/** How long a quote jump keeps its tint on the target row. */
export const QUOTE_HIGHLIGHT_MS = 600;

/** Length of each fade of that tint (in and out). */
export const QUOTE_HIGHLIGHT_FADE_MS = 150;

export interface QuoteHighlightTiming {
  /** Total time the tint stays on the row. */
  holdMs: number;
  /** Length of one fade; 0 under reduced motion, which keeps a steady tint. */
  fadeMs: number;
}

/**
 * Timing for the quote jump's highlight.
 *
 * Reduced motion keeps the tint, because it is the answer to "where did I
 * land", but drops the fade so nothing pulses.
 */
export function quoteHighlightTiming(
  reducedMotion: boolean,
): QuoteHighlightTiming {
  return {
    holdMs: QUOTE_HIGHLIGHT_MS,
    fadeMs: reducedMotion ? 0 : QUOTE_HIGHLIGHT_FADE_MS,
  };
}

/** One rendered row and the message ids it draws (an album draws several). */
export interface QuoteRow {
  ids: readonly string[];
}

export type QuoteJumpPlan =
  | { kind: "jump"; index: number }
  | { kind: "fetch" }
  | { kind: "unreachable" };

/**
 * What a tap on a quote should do.
 *
 * Usually the original is a few rows away, so the list can scroll straight to
 * it. A reply may also point at a message older than the loaded page: then one
 * context fetch is allowed. After that (`fetchTried`), or when there is no way
 * to fetch, the honest answer is that the message is further up instead of a
 * silent no-op.
 */
export function planQuoteJump({
  targetId,
  rows,
  canFetch,
  fetchTried,
}: {
  targetId: string;
  rows: readonly QuoteRow[];
  canFetch: boolean;
  fetchTried: boolean;
}): QuoteJumpPlan {
  const index = rows.findIndex((row) => row.ids.includes(targetId));
  if (index >= 0) return { kind: "jump", index };
  if (canFetch && !fetchTried) return { kind: "fetch" };
  return { kind: "unreachable" };
}
