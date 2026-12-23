import { describe, expect, it } from "vitest";

import {
  clampReelIndex,
  REEL_BOTTOM_INFO_INSET,
  REEL_BOTTOM_INFO_RIGHT,
  REEL_BOTTOM_SCRIM_ALPHAS,
  REEL_CAPTION_COLLAPSED_LINES,
  REEL_RAIL_GAP,
  REEL_RAIL_RIGHT,
  REEL_RAIL_WIDTH,
  REEL_TOP_SCRIM_ALPHAS,
  REEL_VIEWABILITY_PERCENT,
  reelBottomInfoWidth,
  reelIndexAtOffset,
  reelPageOffset,
  shouldShowReelCaptionToggle,
} from "./experimental-reels";

describe("reel paging geometry", () => {
  it("uses the same 60% visibility threshold as the reference reels pager", () => {
    expect(REEL_VIEWABILITY_PERCENT).toBe(60);
  });

  it("clamps reel indexes to the list and tolerates bad input", () => {
    expect(clampReelIndex(0, 3)).toBe(0);
    expect(clampReelIndex(2, 3)).toBe(2);
    expect(clampReelIndex(5, 3)).toBe(2);
    expect(clampReelIndex(-4, 3)).toBe(0);
    expect(clampReelIndex(1.9, 3)).toBe(1);
    expect(clampReelIndex(1, 0)).toBe(0);
    expect(clampReelIndex(1, -2)).toBe(0);
    expect(clampReelIndex(Number.NaN, 3)).toBe(0);
  });

  it("computes full-page scroll offsets and ignores unusable heights", () => {
    expect(reelPageOffset(0, 720)).toBe(0);
    expect(reelPageOffset(2, 720)).toBe(1440);
    expect(reelPageOffset(5, 720, 3)).toBe(1440);
    expect(reelPageOffset(1, 720, 0)).toBe(0);
    expect(reelPageOffset(1, 0)).toBe(0);
    expect(reelPageOffset(1, -10)).toBe(0);
    expect(reelPageOffset(Number.NaN, 720)).toBe(0);
    expect(reelPageOffset(1, Number.NaN)).toBe(0);
  });

  it("rounds momentum offsets to the nearest reel index", () => {
    expect(reelIndexAtOffset(0, 720, 4)).toBe(0);
    expect(reelIndexAtOffset(719, 720, 4)).toBe(1);
    expect(reelIndexAtOffset(360, 720, 4)).toBe(1);
    expect(reelIndexAtOffset(359, 720, 4)).toBe(0);
    expect(reelIndexAtOffset(2400, 720, 4)).toBe(3);
    expect(reelIndexAtOffset(-500, 720, 4)).toBe(0);
    expect(reelIndexAtOffset(100, 0, 4)).toBe(0);
    expect(reelIndexAtOffset(100, 720, 0)).toBe(0);
    expect(reelIndexAtOffset(Number.NaN, 720, 4)).toBe(0);
  });
});

describe("reel caption overflow", () => {
  it("stays collapsed for empty and short captions", () => {
    expect(shouldShowReelCaptionToggle("")).toBe(false);
    expect(shouldShowReelCaptionToggle("   ")).toBe(false);
    expect(shouldShowReelCaptionToggle("short caption")).toBe(false);
    expect(
      shouldShowReelCaptionToggle("one\ntwo\nthree"),
    ).toBe(false);
  });

  it("offers expansion for long captions or many hard line breaks", () => {
    expect(shouldShowReelCaptionToggle("a".repeat(91))).toBe(true);
    expect(
      shouldShowReelCaptionToggle("one\ntwo\nthree\nfour"),
    ).toBe(true);
    expect(
      shouldShowReelCaptionToggle("one\ntwo\nthree\nfour", 4),
    ).toBe(false);
    // Two lines under the character cap can still wrap to four visual lines.
    expect(
      shouldShowReelCaptionToggle(
        `${"x".repeat(35)}\n${"y".repeat(35)}`,
      ),
    ).toBe(true);
    expect(REEL_CAPTION_COLLAPSED_LINES).toBe(3);
  });

  it("counts wide CJK glyphs as two columns when estimating wrapping", () => {
    // 42 wide glyphs fit exactly three 28-column lines; 43 spill to four.
    expect(shouldShowReelCaptionToggle("漢".repeat(42))).toBe(false);
    expect(shouldShowReelCaptionToggle("漢".repeat(43))).toBe(true);
  });
});

describe("reel overlay layout and scrims", () => {
  it("keeps the bottom-left copy clear of the right action rail", () => {
    expect(REEL_BOTTOM_INFO_RIGHT).toBe(
      REEL_RAIL_RIGHT + REEL_RAIL_WIDTH + REEL_RAIL_GAP,
    );
    for (const width of [320, 360, 393, 412]) {
      const copyWidth = reelBottomInfoWidth(width);
      expect(copyWidth).toBeGreaterThan(0);
      const copyRightEdge = REEL_BOTTOM_INFO_INSET + copyWidth;
      const railLeftEdge = width - REEL_RAIL_RIGHT - REEL_RAIL_WIDTH;
      expect(copyRightEdge).toBeLessThanOrEqual(railLeftEdge - REEL_RAIL_GAP + 1e-6);
      expect(copyWidth).toBeLessThanOrEqual(
        width - REEL_RAIL_WIDTH - REEL_RAIL_RIGHT - REEL_RAIL_GAP,
      );
    }
    expect(reelBottomInfoWidth(0)).toBe(0);
    expect(reelBottomInfoWidth(Number.NaN)).toBe(0);
  });

  it("uses stacked gradient bands for readable chrome without boxes", () => {
    expect(REEL_TOP_SCRIM_ALPHAS.length).toBeGreaterThanOrEqual(3);
    expect(REEL_BOTTOM_SCRIM_ALPHAS.length).toBeGreaterThanOrEqual(6);
    expect(REEL_BOTTOM_SCRIM_ALPHAS.length).toBeLessThanOrEqual(10);
    expect(REEL_TOP_SCRIM_ALPHAS[0]).toBeGreaterThan(
      REEL_TOP_SCRIM_ALPHAS[REEL_TOP_SCRIM_ALPHAS.length - 1]!,
    );
    for (let i = 1; i < REEL_BOTTOM_SCRIM_ALPHAS.length; i += 1) {
      expect(REEL_BOTTOM_SCRIM_ALPHAS[i]).toBeGreaterThan(
        REEL_BOTTOM_SCRIM_ALPHAS[i - 1]!,
      );
    }
    expect(REEL_BOTTOM_SCRIM_ALPHAS[0]).toBeLessThan(0.1);
    expect(REEL_BOTTOM_SCRIM_ALPHAS[REEL_BOTTOM_SCRIM_ALPHAS.length - 1]).toBe(0.55);
  });
});
