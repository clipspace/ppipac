import { describe, expect, it } from "vitest";

import {
  canStartReelHoldSpeed,
  isReelChromeLongPressPoint,
  REEL_HOLD_SPEED_IDLE,
  REEL_HOLD_SPEED_RATE,
  REEL_HOLD_SPEED_THRESHOLD_MS,
  REEL_NORMAL_PLAYBACK_RATE,
  reelHoldPlaybackRate,
  reelHoldSpeedReducer,
  type ReelHoldSpeedConditions,
} from "./reels-hold-speed";

const playingVideo: ReelHoldSpeedConditions = {
  isVideo: true,
  ready: true,
  eligible: true,
  paused: false,
  scrubbing: false,
};

describe("reel hold-to-2x helpers", () => {
  it("uses a ~250-300 ms hold threshold and 2x/1x rates", () => {
    expect(REEL_HOLD_SPEED_THRESHOLD_MS).toBeGreaterThanOrEqual(250);
    expect(REEL_HOLD_SPEED_THRESHOLD_MS).toBeLessThanOrEqual(300);
    expect(REEL_HOLD_SPEED_RATE).toBe(2);
    expect(REEL_NORMAL_PLAYBACK_RATE).toBe(1);
    expect(reelHoldPlaybackRate(false)).toBe(1);
    expect(reelHoldPlaybackRate(true)).toBe(2);
  });

  it("only allows holding on a ready, active, playing video that is not scrubbing", () => {
    expect(canStartReelHoldSpeed(playingVideo)).toBe(true);
    expect(canStartReelHoldSpeed({ ...playingVideo, isVideo: false })).toBe(false);
    expect(canStartReelHoldSpeed({ ...playingVideo, ready: false })).toBe(false);
    expect(canStartReelHoldSpeed({ ...playingVideo, eligible: false })).toBe(false);
    expect(canStartReelHoldSpeed({ ...playingVideo, paused: true })).toBe(false);
    expect(canStartReelHoldSpeed({ ...playingVideo, scrubbing: true })).toBe(false);
  });

  it("starts 2x on hold, then restores 1x on release", () => {
    const held = reelHoldSpeedReducer(REEL_HOLD_SPEED_IDLE, {
      type: "holdStart",
      conditions: playingVideo,
    });
    expect(held.fastForwarding).toBe(true);
    expect(reelHoldPlaybackRate(held.fastForwarding)).toBe(2);

    const released = reelHoldSpeedReducer(held, { type: "release" });
    expect(released.fastForwarding).toBe(false);
    expect(reelHoldPlaybackRate(released.fastForwarding)).toBe(1);

    // Repeating release while idle leaves the state unchanged.
    expect(reelHoldSpeedReducer(released, { type: "release" })).toBe(released);
  });

  it("does nothing when holding a paused video, keeping playback paused", () => {
    const paused = { ...playingVideo, paused: true };
    const state = reelHoldSpeedReducer(REEL_HOLD_SPEED_IDLE, {
      type: "holdStart",
      conditions: paused,
    });
    expect(state.fastForwarding).toBe(false);
    expect(reelHoldPlaybackRate(state.fastForwarding)).toBe(1);
  });

  it("cancels an active hold on every cancellation path", () => {
    const held = reelHoldSpeedReducer(REEL_HOLD_SPEED_IDLE, {
      type: "holdStart",
      conditions: playingVideo,
    });
    expect(reelHoldSpeedReducer(held, { type: "cancel" })).toEqual(
      REEL_HOLD_SPEED_IDLE,
    );
    expect(
      reelHoldSpeedReducer(held, {
        type: "sync",
        conditions: { ...playingVideo, paused: true },
      }).fastForwarding,
    ).toBe(false);
    expect(
      reelHoldSpeedReducer(held, {
        type: "sync",
        conditions: { ...playingVideo, scrubbing: true },
      }).fastForwarding,
    ).toBe(false);
    expect(
      reelHoldSpeedReducer(held, {
        type: "sync",
        conditions: { ...playingVideo, eligible: false },
      }).fastForwarding,
    ).toBe(false);
    expect(
      reelHoldSpeedReducer(held, {
        type: "sync",
        conditions: { ...playingVideo, ready: false },
      }).fastForwarding,
    ).toBe(false);
  });

  it("keeps an active hold while conditions remain valid", () => {
    const held = reelHoldSpeedReducer(REEL_HOLD_SPEED_IDLE, {
      type: "holdStart",
      conditions: playingVideo,
    });
    expect(
      reelHoldSpeedReducer(held, { type: "sync", conditions: playingVideo }),
    ).toBe(held);
  });

  it("reserves header and caption long presses for the actions sheet", () => {
    const chrome = {
      headerBottom: 94,
      caption: { x: 14, y: 620, width: 300, height: 120 },
    };
    expect(isReelChromeLongPressPoint({ x: 180, y: 40 }, chrome)).toBe(true);
    expect(isReelChromeLongPressPoint({ x: 180, y: 94 }, chrome)).toBe(true);
    expect(isReelChromeLongPressPoint({ x: 180, y: 95 }, chrome)).toBe(false);
    expect(isReelChromeLongPressPoint({ x: 180, y: 400 }, chrome)).toBe(false);
    expect(isReelChromeLongPressPoint({ x: 14, y: 620 }, chrome)).toBe(true);
    expect(isReelChromeLongPressPoint({ x: 314, y: 740 }, chrome)).toBe(true);
    expect(isReelChromeLongPressPoint({ x: 315, y: 740 }, chrome)).toBe(false);
    expect(isReelChromeLongPressPoint({ x: 20, y: 760 }, chrome)).toBe(false);
    expect(isReelChromeLongPressPoint(null, chrome)).toBe(false);
    expect(
      isReelChromeLongPressPoint(
        { x: 10, y: 400 },
        { headerBottom: 94, caption: null },
      ),
    ).toBe(false);
  });
});
