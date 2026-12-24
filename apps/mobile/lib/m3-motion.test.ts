import { describe, expect, it } from "vitest";

import {
  m3Durations,
  m3EasingCurves,
  m3MotionPatterns,
  motionCurve,
  motionDuration,
  reducedDuration,
  REDUCED_MOTION_MAX_MS,
  transformAllowed,
} from "./m3-motion";

describe("M3 motion tokens", () => {
  it("matches the cubic-bezier easing table", () => {
    expect(m3EasingCurves).toEqual({
      emphasized: [0.2, 0, 0, 1],
      emphasizedDecelerate: [0.05, 0.7, 0.1, 1],
      emphasizedAccelerate: [0.3, 0, 0.8, 0.15],
      standard: [0.2, 0, 0, 1],
      standardDecelerate: [0, 0, 0, 1],
      standardAccelerate: [0.3, 0, 1, 1],
      linear: [0, 0, 1, 1],
    });
  });

  it("matches the duration token table", () => {
    expect(m3Durations).toEqual({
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
  });

  it("pins the key pattern timings and curves", () => {
    expect(m3MotionPatterns.fadeThrough.total).toBe(300);
    expect(m3MotionPatterns.sharedAxisX.travel).toBe(30);
    expect(m3MotionPatterns.sharedAxisY.travel).toBe(30);
    expect(m3MotionPatterns.bottomSheetEnter.duration).toBe(350);
    expect(m3MotionPatterns.bottomSheetEnter.easing).toBe("emphasizedDecelerate");
    expect(m3MotionPatterns.bottomSheetExit.duration).toBe(250);
    expect(m3MotionPatterns.dialogEnter.duration).toBe(300);
    expect(m3MotionPatterns.dialogEnter.scaleFrom).toBe(0.9);
    expect(m3MotionPatterns.dialogExit.duration).toBe(200);
    expect(m3MotionPatterns.dialogExit.scaleTo).toBe(0.95);
    expect(m3MotionPatterns.menuEnter.duration).toBe(200);
    expect(m3MotionPatterns.menuExit.duration).toBe(100);
    expect(m3MotionPatterns.snackbarEnter.duration).toBe(250);
    expect(m3MotionPatterns.snackbarEnter.autoDismiss).toBe(4000);
    expect(m3MotionPatterns.snackbarExit.duration).toBe(200);
    expect(m3MotionPatterns.navIndicator.duration).toBe(300);
    expect(m3MotionPatterns.listItemAppear.stagger).toBe(25);
    expect(m3MotionPatterns.listItemAppear.maxStaggeredItems).toBe(8);
    expect(m3MotionPatterns.reactionToggle.duration).toBe(150);
    expect(m3MotionPatterns.flyingReaction.flightDuration).toBe(600);
    expect(m3MotionPatterns.tooltip.showDelay).toBe(500);
    expect(m3MotionPatterns.tooltip.hold).toBe(1500);
    expect(m3MotionPatterns.searchView.openDuration).toBe(300);
  });

  it("collapses durations/curves/transforms under reduced motion", () => {
    expect(REDUCED_MOTION_MAX_MS).toBe(50);
    expect(reducedDuration(600)).toBe(50);
    expect(reducedDuration(20)).toBe(20);
    expect(motionDuration(350, false)).toBe(350);
    expect(motionDuration(350, true)).toBeLessThanOrEqual(50);
    expect(motionCurve("emphasizedDecelerate", false)).toEqual([
      0.05, 0.7, 0.1, 1,
    ]);
    expect(motionCurve("emphasizedDecelerate", true)).toEqual([0, 0, 1, 1]);
    expect(transformAllowed(false)).toBe(true);
    expect(transformAllowed(true)).toBe(false);
  });
});
