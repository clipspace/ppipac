//Co-created by ai DeepSeek V4.1 Flash 1017
import { Easing } from "react-native-reanimated";

/**
 * One motion vocabulary for the app.
 *
 * The interface is warm graphite: motion should read as a slow, certain hand
 * rather than a bounce. Transitions stay inside 120–260 ms, and springs are
 * reserved for things the finger is actually holding (press feedback, drags,
 * the speed-dial) or a surface snapping into place. Everything that animates
 * must check `useReducedMotion()` at the call site and jump to the end state.
 *
 * Rules for new motion:
 * - Springs only drive `transform`; opacity always uses a timing curve.
 * - Never bounce content that appears in a list.
 * - One driver per node: never animate the same property from two values.
 * - `useReducedMotion()` must short-circuit every new animation.
 */
export const motion = {
  duration: {
    /** A surface acknowledging a finger. */
    press: 120,
    /** A small state swap, e.g. a skeleton leaving. */
    quick: 160,
    /** A panel, image or sheet arriving. */
    base: 220,
    /** A row or section settling into place. */
    entrance: 260,
  },
  easing: {
    /** Decelerate into rest; the default for arrivals. */
    out: Easing.bezier(0.2, 0, 0.2, 1),
    /** Accelerate away; for dismissals only. */
    in: Easing.bezier(0.4, 0, 1, 1),
  },
  spring: {
    /** Finger feedback: tight, quick, and never wobbling under the finger. */
    press: { damping: 26, stiffness: 420, mass: 0.7 },
    /** Sheets, dialogs and the viewer: a fast snap with no visible overshoot. */
    snap: { damping: 22, stiffness: 300, mass: 0.8 },
    /** Direct manipulation only (a drag the finger owns); never arrivals. */
    bouncy: { damping: 12, stiffness: 260, mass: 0.8 },
    /** An arrival that must settle without bouncing. */
    gentle: { damping: 20, stiffness: 140, mass: 1 },
    /** Legacy token for dragged or toggled elements; kept so call sites hold. */
    settle: { damping: 20, stiffness: 200 },
  },
} as const;
