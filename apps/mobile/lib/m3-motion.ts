/**
 * Material Design 3 motion tokens for ppipac mobile.
 *
 * One source for every cubic-bezier and duration value (docs/M3-DESIGN.md §5).
 * Components must not define local durations or curves. Pure module so token
 * tests can inspect it without loading native animation code.
 */

export type M3EasingName =
  | "emphasized"
  | "emphasizedDecelerate"
  | "emphasizedAccelerate"
  | "standard"
  | "standardDecelerate"
  | "standardAccelerate"
  | "linear";

export type M3Curve = readonly [number, number, number, number];

export const m3EasingCurves: Readonly<Record<M3EasingName, M3Curve>> =
  Object.freeze({
    emphasized: [0.2, 0, 0, 1],
    emphasizedDecelerate: [0.05, 0.7, 0.1, 1],
    emphasizedAccelerate: [0.3, 0, 0.8, 0.15],
    standard: [0.2, 0, 0, 1],
    standardDecelerate: [0, 0, 0, 1],
    standardAccelerate: [0.3, 0, 1, 1],
    linear: [0, 0, 1, 1],
  });

export const m3Durations = Object.freeze({
  short1: 50,
  short2: 100,
  short3: 150,
  short4: 200,
  medium1: 250,
  medium2: 300,
  medium3: 350,
  medium4: 400,
  long1: 450,
  long2: 500,
  long3: 550,
  long4: 600,
  extraLong1: 700,
  extraLong2: 800,
  extraLong3: 900,
  extraLong4: 1000,
});

export type M3DurationName = keyof typeof m3Durations;

export interface M3MotionStep {
  readonly duration: number;
  readonly delay?: number;
  readonly easing: M3EasingName;
}

/**
 * Pattern timings from §5.3. Values are in ms and use the easing token names
 * above; the UI layer maps them onto Reanimated timing configs. `outgoing` and
 * `incoming` describe split shared-axis/fade-through transitions.
 */
export const m3MotionPatterns = Object.freeze({
  fadeThrough: {
    total: m3Durations.medium2,
    outgoing: {
      duration: 90,
      easing: "emphasizedAccelerate" as M3EasingName,
    },
    incoming: {
      duration: 210,
      easing: "emphasizedDecelerate" as M3EasingName,
    },
    incomingScaleFrom: 0.92,
  },
  fade: {
    in: { duration: m3Durations.short3, easing: "emphasizedDecelerate" as M3EasingName },
    out: { duration: m3Durations.short3, easing: "emphasizedAccelerate" as M3EasingName },
  },
  sharedAxisX: {
    total: m3Durations.medium2,
    outgoing: { duration: 90, easing: "emphasizedAccelerate" as M3EasingName },
    incoming: { duration: 210, easing: "emphasizedDecelerate" as M3EasingName },
    travel: 30,
  },
  sharedAxisY: {
    total: m3Durations.medium2,
    outgoing: { duration: 90, easing: "emphasizedAccelerate" as M3EasingName },
    incoming: { duration: 210, easing: "emphasizedDecelerate" as M3EasingName },
    travel: 30,
  },
  containerTransform: {
    duration: m3Durations.medium2,
    largeDuration: m3Durations.long2,
    easing: "emphasized" as M3EasingName,
    contentFade: m3Durations.short3,
  },
  screenTransition: {
    duration: m3Durations.medium2,
    easingX: "emphasizedAccelerate" as M3EasingName,
    easingY: "emphasizedDecelerate" as M3EasingName,
  },
  bottomSheetEnter: {
    duration: m3Durations.medium3,
    easing: "emphasizedDecelerate" as M3EasingName,
    scrimDuration: m3Durations.medium2,
    scrimEasing: "standard" as M3EasingName,
    scrimOpacity: 0.32,
    contentFade: m3Durations.short3,
  },
  bottomSheetExit: {
    duration: m3Durations.medium1,
    easing: "emphasizedAccelerate" as M3EasingName,
    scrimDuration: m3Durations.medium1,
    settleDuration: m3Durations.medium1,
  },
  dialogEnter: {
    duration: m3Durations.medium2,
    easing: "emphasizedDecelerate" as M3EasingName,
    scaleFrom: 0.9,
    scrimOpacity: 0.32,
  },
  dialogExit: {
    duration: m3Durations.short4,
    easing: "emphasizedAccelerate" as M3EasingName,
    scaleTo: 0.95,
  },
  menuEnter: {
    duration: m3Durations.short4,
    easing: "emphasizedDecelerate" as M3EasingName,
    scaleFrom: 0.9,
  },
  menuExit: {
    duration: m3Durations.short2,
    easing: "emphasizedAccelerate" as M3EasingName,
  },
  snackbarEnter: {
    duration: m3Durations.medium1,
    easing: "emphasizedDecelerate" as M3EasingName,
    autoDismiss: 4000,
  },
  snackbarExit: {
    duration: m3Durations.short4,
    easing: "emphasizedAccelerate" as M3EasingName,
  },
  navIndicator: {
    duration: m3Durations.medium2,
    easing: "emphasized" as M3EasingName,
    iconCrossFade: m3Durations.short3,
    labelFade: m3Durations.short4,
  },
  listItemAppear: {
    duration: m3Durations.medium2,
    easing: "standardDecelerate" as M3EasingName,
    travelY: 8,
    stagger: 25,
    maxStaggeredItems: 8,
    maxStagger: 200,
  },
  listItemState: {
    stateLayerIn: m3Durations.short2,
    stateLayerOut: m3Durations.short4,
    easing: "linear" as M3EasingName,
    selection: m3Durations.short3,
    selectionEasing: "emphasized" as M3EasingName,
  },
  buttonPress: {
    stateLayerIn: m3Durations.short2,
    stateLayerOut: m3Durations.short4,
    easing: "linear" as M3EasingName,
    rippleOut: m3Durations.medium2,
    elevatedElevation: m3Durations.short2,
  },
  fabPress: {
    duration: m3Durations.medium1,
    easing: "emphasized" as M3EasingName,
    scalePressed: 0.96,
    elevationHover: m3Durations.short2,
  },
  fabHideShow: {
    duration: m3Durations.short4,
    easing: "emphasized" as M3EasingName,
    scaleFrom: 0.8,
  },
  fabMenu: {
    openDuration: m3Durations.medium2,
    openEasing: "emphasizedDecelerate" as M3EasingName,
    closeDuration: m3Durations.short4,
    closeEasing: "emphasizedAccelerate" as M3EasingName,
    stagger: 30,
    scrimFade: m3Durations.short4,
    rise: 16,
  },
  scrimFade: {
    in: { duration: m3Durations.medium2, easing: "standard" as M3EasingName },
    out: { duration: m3Durations.medium1, easing: "standard" as M3EasingName },
    opacity: 0.32,
  },
  reactionToggle: {
    duration: m3Durations.short3,
    easing: "emphasized" as M3EasingName,
    burstDuration: m3Durations.medium2,
    scalePeak: 1.2,
  },
  flyingReaction: {
    flightDuration: m3Durations.long4,
    flightEasing: "emphasizedDecelerate" as M3EasingName,
    burstDuration: m3Durations.medium2,
    burstEasing: "emphasized" as M3EasingName,
    fadeTail: 100,
  },
  feedStoriesReels: {
    itemEnter: m3Durations.medium2,
    itemEnterEasing: "standardDecelerate" as M3EasingName,
    itemTravelY: 8,
    overlayEnter: m3Durations.medium1,
    overlayEnterEasing: "emphasizedDecelerate" as M3EasingName,
    overlayExit: m3Durations.short4,
    overlayExitEasing: "emphasizedAccelerate" as M3EasingName,
    pagerSettle: m3Durations.medium2,
    pagerEasing: "emphasized" as M3EasingName,
    progressUpdate: m3Durations.medium2,
    progressEasing: "standard" as M3EasingName,
  },
  tooltip: {
    in: { duration: m3Durations.short3, easing: "emphasizedDecelerate" as M3EasingName },
    out: { duration: 75, easing: "emphasizedAccelerate" as M3EasingName },
    showDelay: 500,
    hold: 1500,
  },
  searchView: {
    openDuration: m3Durations.medium2,
    openEasing: "emphasized" as M3EasingName,
    closeDuration: m3Durations.medium1,
    closeEasing: "emphasized" as M3EasingName,
  },
  progress: {
    circularRotation: 1333,
    circularArcSweep: 1500,
    determinateUpdate: m3Durations.medium2,
    determinateEasing: "standard" as M3EasingName,
    reducedPulse: 2000,
  },
  ripple: {
    enter: m3Durations.short2,
    exit: m3Durations.medium2,
    easing: "linear" as M3EasingName,
  },
});

/** Longest duration any reduced-motion animation may use. */
export const REDUCED_MOTION_MAX_MS = m3Durations.short1;

export function reducedDuration(duration: number): number {
  return Math.min(Math.max(0, duration), REDUCED_MOTION_MAX_MS);
}

/** Collapse a duration token for reduced motion (≤ 50 ms). */
export function motionDuration(duration: number, reduced: boolean): number {
  return reduced ? reducedDuration(duration) : duration;
}

/** Collapse a curve to linear under reduced motion. */
export function motionCurve(
  curve: M3EasingName,
  reduced: boolean,
): M3Curve {
  return reduced ? m3EasingCurves.linear : m3EasingCurves[curve];
}

/** Under reduced motion: fades only, no slides/scales/stagger/burst/ripple. */
export function transformAllowed(reduced: boolean): boolean {
  return !reduced;
}
