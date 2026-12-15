import { describe, expect, it, vi } from "vitest";

// motion.ts imports reanimated only for `Easing`; the tokens themselves are
// pure data, so stub the module instead of pulling React Native into node.
vi.mock("react-native-reanimated", () => ({
  Easing: {
    bezier: () => (t: number) => t,
    inOut: (fn: (t: number) => number) => fn,
    ease: (t: number) => t,
  },
}));

import { motion } from "./motion";

describe("motion tokens", () => {
  it("keeps one spring per interaction", () => {
    expect(motion.spring.press).toEqual({ damping: 26, stiffness: 420, mass: 0.7 });
    expect(motion.spring.snap).toEqual({ damping: 22, stiffness: 300, mass: 0.8 });
    expect(motion.spring.bouncy).toEqual({ damping: 12, stiffness: 260, mass: 0.8 });
    expect(motion.spring.gentle).toEqual({ damping: 20, stiffness: 140, mass: 1 });
  });

  it("keeps the legacy settle token alive for existing call sites", () => {
    expect(motion.spring.settle).toEqual({ damping: 20, stiffness: 200 });
  });

  it("orders durations from finger feedback to arrivals", () => {
    expect(motion.duration.press).toBe(120);
    expect(motion.duration.quick).toBe(160);
    expect(motion.duration.base).toBe(220);
    expect(motion.duration.entrance).toBe(260);
    expect(motion.duration.press).toBeLessThan(motion.duration.quick);
    expect(motion.duration.quick).toBeLessThan(motion.duration.base);
    expect(motion.duration.base).toBeLessThan(motion.duration.entrance);
  });

  it("only ever puts numeric parameters in a spring preset", () => {
    for (const preset of Object.values(motion.spring)) {
      for (const value of Object.values(preset)) {
        expect(typeof value).toBe("number");
      }
    }
  });
});
