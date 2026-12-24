import { describe, expect, it, vi } from "vitest";

vi.mock("react-native-reanimated", () => ({
  Easing: {
    bezier: () => (t: number) => t,
    inOut: (fn: (t: number) => number) => fn,
    ease: (t: number) => t,
  },
}));

import { m3Durations } from "./m3-motion";
import { motion, timing } from "./motion";

describe("motion facade", () => {
  it("maps legacy motion durations onto M3 tokens", () => {
    expect(motion.duration.press).toBe(m3Durations.short2);
    expect(motion.duration.quick).toBe(m3Durations.short3);
    expect(motion.duration.base).toBe(m3Durations.medium2);
    expect(motion.duration.entrance).toBe(m3Durations.medium2);
    expect(motion.duration.medium3).toBe(350);
  });

  it("exposes the full M3 easing set", () => {
    for (const name of [
      "emphasized",
      "emphasizedDecelerate",
      "emphasizedAccelerate",
      "standard",
      "standardDecelerate",
      "standardAccelerate",
      "linear",
    ]) {
      expect(typeof (motion.easing as Record<string, unknown>)[name]).toBe(
        "function",
      );
    }
  });

  it("collapses timing to ≤50ms and linear under reduced motion", () => {
    const full = timing(m3Durations.medium3, "emphasizedDecelerate", false);
    expect(full.duration).toBe(350);
    const reduced = timing(m3Durations.medium3, "emphasizedDecelerate", true);
    expect(reduced.duration).toBeLessThanOrEqual(50);
    expect(reduced.easing).toBe(motion.easing.linear);
  });

  it("keeps spring presets numeric and reserved for gestures", () => {
    for (const preset of Object.values(motion.spring)) {
      for (const value of Object.values(preset)) {
        expect(typeof value).toBe("number");
      }
    }
  });
});
