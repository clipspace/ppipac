//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { DOUBLE_TAP_MS, createDoubleTapDetector } from "./double-tap";

describe("double-tap detector", () => {
  it("does nothing on the first tap", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(1_000)).toBe(false);
  });

  it("fires on a second tap inside the window", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(1_000)).toBe(false);
    expect(detector.register(1_000 + 120)).toBe(true);
  });

  it("treats the window edge as inside", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(0)).toBe(false);
    expect(detector.register(DOUBLE_TAP_MS)).toBe(true);
  });

  it("starts a new sequence after a double tap", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(0)).toBe(false);
    expect(detector.register(100)).toBe(true);
    expect(detector.register(150)).toBe(false);
    expect(detector.register(200)).toBe(true);
  });

  it("ignores taps further apart than the window", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(0)).toBe(false);
    expect(detector.register(DOUBLE_TAP_MS + 1)).toBe(false);
    expect(detector.register(1_000 + DOUBLE_TAP_MS + 1)).toBe(false);
  });

  it("measures a late tap against the tap before it", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(0)).toBe(false);
    expect(detector.register(500)).toBe(false);
    expect(detector.register(550)).toBe(true);
  });

  it("honours a custom window", () => {
    const short = createDoubleTapDetector(100);
    expect(short.register(0)).toBe(false);
    expect(short.register(100)).toBe(true);

    const strict = createDoubleTapDetector(100);
    expect(strict.register(0)).toBe(false);
    expect(strict.register(101)).toBe(false);
  });

  it("never goes backwards on out-of-order taps", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(1_000)).toBe(false);
    expect(detector.register(900)).toBe(false);
    expect(detector.register(950)).toBe(false);
    expect(detector.register(1_200)).toBe(true);
  });

  it("forgets the pending tap on reset", () => {
    const detector = createDoubleTapDetector();
    expect(detector.register(0)).toBe(false);
    detector.reset();
    expect(detector.register(100)).toBe(false);
    expect(detector.register(150)).toBe(true);
  });
});
