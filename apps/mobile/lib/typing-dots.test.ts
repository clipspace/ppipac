import { describe, expect, it } from "vitest";

import {
  TYPING_DOTS,
  TYPING_DOTS_CYCLE_MS,
  typingDotDelay,
  typingDotsWidth,
} from "./typing-dots";

describe("typing dots animation config", () => {
  it("uses three staggered dots inside one loop", () => {
    expect(TYPING_DOTS.count).toBe(3);
    expect(typingDotDelay(0)).toBe(0);
    expect(typingDotDelay(1)).toBe(140);
    expect(typingDotDelay(2)).toBe(280);
    expect(typingDotDelay(2)).toBeGreaterThan(typingDotDelay(1));
    // The last dot settles before the first one starts its next pulse.
    expect(typingDotDelay(2) + TYPING_DOTS.liftMs + TYPING_DOTS.dropMs).toBeLessThan(
      TYPING_DOTS_CYCLE_MS,
    );
  });

  it("keeps the row geometry fixed and accessible", () => {
    expect(typingDotsWidth()).toBe(3 * 4 + 2 * 3);
    expect(typingDotsWidth({ count: 1, size: 4, gap: 3 })).toBe(4);
    expect(typingDotsWidth({ count: 0, size: 4, gap: 3 })).toBe(0);
    expect(TYPING_DOTS.size).toBeGreaterThan(0);
    expect(TYPING_DOTS.gap).toBeGreaterThan(0);
    expect(TYPING_DOTS.travel).toBeGreaterThan(0);
  });

  it("has a readable reduced-motion state and a visible pulse range", () => {
    expect(TYPING_DOTS.reducedOpacity).toBeGreaterThan(TYPING_DOTS.restOpacity);
    expect(TYPING_DOTS.peakOpacity).toBeGreaterThan(TYPING_DOTS.reducedOpacity);
    expect(TYPING_DOTS.peakOpacity).toBeLessThanOrEqual(1);
    expect(TYPING_DOTS_CYCLE_MS).toBeGreaterThan(0);
    expect(typingDotDelay(-1)).toBe(0);
    expect(typingDotDelay(Number.NaN)).toBe(0);
  });
});
