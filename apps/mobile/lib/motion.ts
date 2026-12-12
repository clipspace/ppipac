//Co-created by ai DeepSeek V4.1 Flash 1017
import { Easing } from "react-native-reanimated";

/**
 * One motion vocabulary for the app.
 *
 * The interface is warm graphite: motion should read as a slow, certain hand
 * rather than a bounce. Transitions stay inside 120–240 ms, and springs are
 * reserved for things the finger is actually holding (press feedback, drags,
 * the speed-dial). Everything that animates must check `useReducedMotion()` at
 * the call site and jump to the end state instead.
 */
export const motion = {
  duration: {
    /** A surface acknowledging a finger. */
    press: 120,
    /** A small state swap, e.g. a skeleton leaving. */
    quick: 150,
    /** A panel, image or sheet arriving. */
    base: 180,
    /** A row or section settling into place. */
    entrance: 240,
  },
  easing: {
    /** Decelerate into rest; the default for arrivals. */
    out: Easing.bezier(0.2, 0, 0.2, 1),
    /** Accelerate away; for dismissals only. */
    in: Easing.bezier(0.4, 0, 1, 1),
  },
  spring: {
    /** Finger-lift return. Firm enough that it never wobbles. */
    press: { damping: 22, stiffness: 320, mass: 0.7 },
    /** A settling element that was dragged or toggled directly. */
    settle: { damping: 20, stiffness: 200 },
  },
} as const;
