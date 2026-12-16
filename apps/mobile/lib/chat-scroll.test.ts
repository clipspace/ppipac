import { describe, expect, it } from "vitest";

import {
  anchorDisabledAtTail,
  COMPOSER_BASE_HEIGHT,
  COMPOSER_TAIL,
  listBottomInset,
  nextTailPin,
  planQuoteJump,
  QUOTE_HIGHLIGHT_FADE_MS,
  QUOTE_HIGHLIGHT_MS,
  quoteHighlightTiming,
  REPLY_BANNER_HEIGHT,
  shouldFollowTail,
  tailPinActive,
  TAIL_PIN_MS,
} from "./chat-scroll";

/** The composer box: input row + its own bottom padding (nav bar or IME tail). */
const COMPOSER_OPEN = COMPOSER_BASE_HEIGHT + COMPOSER_TAIL; // 58
const COMPOSER_CLOSED = COMPOSER_BASE_HEIGHT + 34; // 84, gesture bar

describe("list bottom inset", () => {
  it("puts the newest bubble one tail above the composer, keyboard open", () => {
    expect(
      listBottomInset({
        composerHeight: COMPOSER_OPEN,
        safeArea: 34,
        keyboardCovered: true,
      }),
    ).toBe(COMPOSER_OPEN + COMPOSER_TAIL);
  });

  it("keeps the same gap with the keyboard closed", () => {
    // The composer's own padding grows to the nav bar, the measurement carries
    // it, and the bubble still stops one tail above the composer's top edge.
    expect(
      listBottomInset({ composerHeight: COMPOSER_CLOSED, safeArea: 34 }),
    ).toBe(COMPOSER_CLOSED + COMPOSER_TAIL);
  });

  it("includes the reply banner because it is inside the measured box", () => {
    const withBanner = COMPOSER_OPEN + REPLY_BANNER_HEIGHT;
    expect(listBottomInset({ composerHeight: withBanner })).toBe(
      withBanner + COMPOSER_TAIL,
    );
  });

  it("includes a staged-attachment strip the same way", () => {
    const withStrip = COMPOSER_OPEN + 76;
    expect(listBottomInset({ composerHeight: withStrip })).toBe(
      withStrip + COMPOSER_TAIL,
    );
  });

  it("never adds the banner, the strip or the safe area to a measurement", () => {
    // All four inputs at once: the measured box already holds the banner, the
    // strip is part of the same box, and the nav bar is inside its padding.
    expect(
      listBottomInset({
        composerHeight: 140,
        replyHeight: REPLY_BANNER_HEIGHT,
        stagedHeight: 76,
        safeArea: 34,
        keyboardCovered: false,
      }),
    ).toBe(140 + COMPOSER_TAIL);
  });

  it("estimates the box before the first measurement", () => {
    expect(listBottomInset({ composerHeight: 0 })).toBe(
      COMPOSER_BASE_HEIGHT + COMPOSER_TAIL,
    );
    expect(
      listBottomInset({ composerHeight: 0, replyHeight: REPLY_BANNER_HEIGHT }),
    ).toBe(COMPOSER_BASE_HEIGHT + REPLY_BANNER_HEIGHT + COMPOSER_TAIL);
    expect(
      listBottomInset({ composerHeight: 0, stagedHeight: 76, safeArea: 34 }),
    ).toBe(COMPOSER_BASE_HEIGHT + 76 + 34 + COMPOSER_TAIL);
    // Open, the IME covers the nav bar: no safe area in the estimate.
    expect(
      listBottomInset({ composerHeight: 0, safeArea: 34, keyboardCovered: true }),
    ).toBe(COMPOSER_BASE_HEIGHT + COMPOSER_TAIL);
  });

  it("is never negative, however bad the measurement is", () => {
    for (const composerHeight of [-40, Number.NaN, Number.POSITIVE_INFINITY]) {
      const inset = listBottomInset({ composerHeight });
      expect(inset).toBe(COMPOSER_BASE_HEIGHT + COMPOSER_TAIL);
      expect(inset).toBeGreaterThan(0);
    }
    expect(listBottomInset({ composerHeight: 10, tail: -100 })).toBe(10);
  });

  it("adds the tail exactly once", () => {
    expect(listBottomInset({ composerHeight: 100, tail: 0 })).toBe(100);
    expect(listBottomInset({ composerHeight: 100, tail: 24 })).toBe(124);
    // A measurement that already contains the tail still gets one more: the
    // number is the composer's height, not the gap.
    expect(listBottomInset({ composerHeight: 58 })).toBe(66);
  });
});

describe("shouldFollowTail", () => {
  const threshold = 48;

  it("follows when the reader sits on the newest message", () => {
    expect(shouldFollowTail({ offsetFromBottom: 0, threshold })).toBe(true);
  });

  it("follows exactly at the threshold", () => {
    expect(shouldFollowTail({ offsetFromBottom: 48, threshold })).toBe(true);
    expect(shouldFollowTail({ offsetFromBottom: 48.5, threshold })).toBe(false);
  });

  it("treats a bounce past the end as the tail", () => {
    expect(shouldFollowTail({ offsetFromBottom: -64, threshold })).toBe(true);
  });

  it("does not follow a reader scrolled up the history", () => {
    // Half a screen up: a send must not yank them down; the "Latest" pill is
    // the way back.
    expect(shouldFollowTail({ offsetFromBottom: 312, threshold })).toBe(false);
    expect(shouldFollowTail({ offsetFromBottom: 4_000, threshold })).toBe(false);
  });

  it("does not follow an unmeasured offset", () => {
    expect(shouldFollowTail({ offsetFromBottom: Number.NaN, threshold })).toBe(
      false,
    );
    expect(
      shouldFollowTail({
        offsetFromBottom: Number.POSITIVE_INFINITY,
        threshold,
      }),
    ).toBe(false);
  });

  it("treats a broken threshold as zero slack", () => {
    expect(
      shouldFollowTail({ offsetFromBottom: 0, threshold: Number.NaN }),
    ).toBe(true);
    expect(shouldFollowTail({ offsetFromBottom: 1, threshold: Number.NaN })).toBe(
      false,
    );
  });
});

describe("list anchor", () => {
  const threshold = 48;

  it("is disabled exactly at the tail", () => {
    // Offset 0 is the newest message in the inverted list.
    expect(anchorDisabledAtTail({ offsetFromBottom: 0, threshold })).toBe(true);
    expect(anchorDisabledAtTail({ offsetFromBottom: threshold, threshold })).toBe(
      true,
    );
    expect(
      anchorDisabledAtTail({ offsetFromBottom: threshold + 1, threshold }),
    ).toBe(false);
  });

  it("stays disabled through a bounce past the end", () => {
    expect(anchorDisabledAtTail({ offsetFromBottom: -80, threshold })).toBe(true);
  });

  it("is enabled for a reader up the history", () => {
    // The anchor is what keeps their row in place while new messages arrive.
    expect(anchorDisabledAtTail({ offsetFromBottom: 312, threshold })).toBe(
      false,
    );
    expect(anchorDisabledAtTail({ offsetFromBottom: 4_000, threshold })).toBe(
      false,
    );
  });

  it("is enabled before the offset is measured", () => {
    expect(
      anchorDisabledAtTail({ offsetFromBottom: Number.NaN, threshold }),
    ).toBe(false);
  });
});

describe("tail pin", () => {
  const threshold = 48;
  const now = 1_000;

  it("arms a fresh window for an incoming message at the tail", () => {
    expect(
      nextTailPin(0, { type: "content", now, offsetFromBottom: 0, threshold }),
    ).toBe(now + TAIL_PIN_MS);
  });

  it("does not arm for content that grew while the reader is up the history", () => {
    expect(
      nextTailPin(0, { type: "content", now, offsetFromBottom: 312, threshold }),
    ).toBe(0);
  });

  it("stays active until the deadline, then expires", () => {
    expect(tailPinActive(now, now + TAIL_PIN_MS)).toBe(true);
    expect(
      nextTailPin(now + TAIL_PIN_MS, { type: "tick", now: now + TAIL_PIN_MS - 1 }),
    ).toBe(now + TAIL_PIN_MS);
    expect(
      nextTailPin(now + TAIL_PIN_MS, { type: "tick", now: now + TAIL_PIN_MS }),
    ).toBe(0);
    expect(tailPinActive(now + TAIL_PIN_MS + 1, now + TAIL_PIN_MS)).toBe(false);
  });

  it("keeps an armed pin through FlashList's correction scroll", () => {
    // The offset is past the slack because the anchor correction moved it;
    // the send pin must survive that, or the newest bubble slips under the
    // composer exactly when two sends overlap.
    expect(
      nextTailPin(now + TAIL_PIN_MS, {
        type: "content",
        now: now + 100,
        offsetFromBottom: 120,
        threshold,
      }),
    ).toBe(now + TAIL_PIN_MS);
  });

  it("clears when a drag leaves the slack and keeps it inside", () => {
    expect(
      nextTailPin(now + TAIL_PIN_MS, {
        type: "drag",
        now,
        offsetFromBottom: threshold,
        threshold,
      }),
    ).toBe(now + TAIL_PIN_MS);
    expect(
      nextTailPin(now + TAIL_PIN_MS, {
        type: "drag",
        now,
        offsetFromBottom: threshold + 1,
        threshold,
      }),
    ).toBe(0);
  });

  it("treats a broken deadline as inactive", () => {
    expect(tailPinActive(now, Number.NaN)).toBe(false);
    expect(
      nextTailPin(Number.NaN, { type: "content", now, offsetFromBottom: 0, threshold }),
    ).toBe(now + TAIL_PIN_MS);
  });
});

describe("quote jump", () => {
  const rows = [
    { ids: ["newest"] },
    { ids: ["photo-a", "photo-b"] },
    { ids: ["older"] },
  ];

  it("jumps to a loaded row, album members included", () => {
    expect(
      planQuoteJump({ targetId: "older", rows, canFetch: true, fetchTried: false }),
    ).toEqual({ kind: "jump", index: 2 });
    expect(
      planQuoteJump({ targetId: "photo-b", rows, canFetch: false, fetchTried: false }),
    ).toEqual({ kind: "jump", index: 1 });
  });

  it("fetches once when the original is older than the loaded page", () => {
    expect(
      planQuoteJump({ targetId: "ancient", rows, canFetch: true, fetchTried: false }),
    ).toEqual({ kind: "fetch" });
  });

  it("is honest when the target cannot be reached", () => {
    expect(
      planQuoteJump({ targetId: "ancient", rows, canFetch: true, fetchTried: true }),
    ).toEqual({ kind: "unreachable" });
    expect(
      planQuoteJump({ targetId: "ancient", rows, canFetch: false, fetchTried: false }),
    ).toEqual({ kind: "unreachable" });
  });

  it("prefers a loaded row over a fetch", () => {
    expect(
      planQuoteJump({ targetId: "photo-a", rows, canFetch: false, fetchTried: true }),
    ).toEqual({ kind: "jump", index: 1 });
  });
});

describe("quote highlight timing", () => {
  it("holds the tint for about half a second and fades both ways", () => {
    const timing = quoteHighlightTiming(false);
    expect(timing.holdMs).toBe(QUOTE_HIGHLIGHT_MS);
    expect(timing.fadeMs).toBe(QUOTE_HIGHLIGHT_FADE_MS);
    expect(timing.fadeMs * 2).toBeLessThan(timing.holdMs);
  });

  it("keeps the tint but drops the fade under reduced motion", () => {
    expect(quoteHighlightTiming(true)).toEqual({
      holdMs: QUOTE_HIGHLIGHT_MS,
      fadeMs: 0,
    });
  });
});
