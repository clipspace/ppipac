/**
 * Legacy motion facade mapped onto the M3 motion tokens in `lib/m3-motion.ts`.
 *
 * Existing call sites use `motion.duration.*` and `motion.easing.*`; both now
 * resolve to M3 values. New code should use the named tokens below (or the
 * pattern table) rather than inventing local timings. Springs remain only for
 * direct gestures (the finger owns the animation) and are unchanged.
 */

import { Easing } from "react-native-reanimated";

import {
  m3Durations,
  m3EasingCurves,
  motionDuration,
  type M3EasingName,
} from "./m3-motion";

function bezier(name: M3EasingName) {
  const [a, b, c, d] = m3EasingCurves[name];
  return Easing.bezier(a, b, c, d);
}

export const easing = {
  emphasized: bezier("emphasized"),
  emphasizedDecelerate: bezier("emphasizedDecelerate"),
  emphasizedAccelerate: bezier("emphasizedAccelerate"),
  standard: bezier("standard"),
  standardDecelerate: bezier("standardDecelerate"),
  standardAccelerate: bezier("standardAccelerate"),
  linear: bezier("linear"),
} as const;

export const motion = {
  duration: {
    /* Legacy names, now M3 tokens. */
    press: m3Durations.short2,
    quick: m3Durations.short3,
    base: m3Durations.medium2,
    entrance: m3Durations.medium2,
    /* Full M3 duration scale. */
    ...m3Durations,
  },
  easing: {
    /* Legacy names: arrivals decelerate, dismissals accelerate. */
    out: easing.emphasizedDecelerate,
    in: easing.emphasizedAccelerate,
    ...easing,
  },
  spring: {
    /** Finger feedback: tight, quick, and never wobbling under the finger. */
    press: { damping: 26, stiffness: 420, mass: 0.7 },
    /** Direct gesture settle, no overshoot. */
    snap: { damping: 22, stiffness: 300, mass: 0.8 },
    /** Direct manipulation only (a drag the finger owns). */
    bouncy: { damping: 12, stiffness: 260, mass: 0.8 },
    /** Gesture arrival that settles without bouncing. */
    gentle: { damping: 20, stiffness: 140, mass: 1 },
    /** Legacy token kept for dragged or toggled elements. */
    settle: { damping: 20, stiffness: 200 },
  },
} as const;

/** Timing config with reduced-motion collapse to ≤50 ms + linear. */
export function timing(
  duration: number,
  curve: M3EasingName = "standard",
  reduced = false,
) {
  return {
    duration: motionDuration(duration, reduced),
    easing: reduced ? easing.linear : easing[curve],
  };
}

export { m3Durations, m3EasingCurves };
