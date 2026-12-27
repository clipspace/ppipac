import { describe, expect, it } from "vitest";

import {
  REACTION_BAND_MARGIN_BOTTOM,
  REACTION_BAND_PADDING_BOTTOM,
  REACTION_CHIP_EMOJI_FONT_SIZE,
  REACTION_CHIP_EMOJI_LINE_HEIGHT,
  REACTION_CHIP_MIN_HEIGHT,
  REACTION_CHIP_PADDING_VERTICAL,
  REACTION_CHIP_POP_PEAK,
} from "./reaction-chip";

describe("reaction chip metrics", () => {
  it("gives the emoji a line box taller than its font size", () => {
    expect(REACTION_CHIP_EMOJI_LINE_HEIGHT).toBeGreaterThanOrEqual(
      REACTION_CHIP_EMOJI_FONT_SIZE * 1.25,
    );
  });

  it("gives the chip vertical padding room around the emoji line box", () => {
    expect(REACTION_CHIP_MIN_HEIGHT).toBeGreaterThanOrEqual(
      REACTION_CHIP_EMOJI_LINE_HEIGHT + 2 * REACTION_CHIP_PADDING_VERTICAL,
    );
  });

  it("leaves room below the chip for the pop scale inside the clipped swipe row", () => {
    const netBottomSlack =
      REACTION_BAND_PADDING_BOTTOM + REACTION_BAND_MARGIN_BOTTOM;
    const popOverflow = (REACTION_CHIP_MIN_HEIGHT * (REACTION_CHIP_POP_PEAK - 1)) / 2;
    expect(netBottomSlack).toBeGreaterThan(popOverflow);
  });
});
