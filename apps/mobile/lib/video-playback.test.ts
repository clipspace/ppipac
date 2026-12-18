import { describe, expect, it, vi } from "vitest";

import {
  createPlaybackArbiter,
  clampPlaybackTime,
  formatPlaybackClock,
  playbackProgress,
  playbackToggle,
  reducePlayback,
  scrubTimeAt,
  shouldLoopClip,
  videoAspectRatio,
  videoFitRatio,
} from "./video-playback";

describe("video aspect", () => {
  it("reads the real ratio from the media metadata", () => {
    expect(videoAspectRatio({ width: 1920, height: 1080 })).toBeCloseTo(1.777, 2);
    expect(videoAspectRatio({ width: 1080, height: 1920 })).toBeCloseTo(0.5625, 4);
    expect(videoFitRatio({ width: 720, height: 1280 })).toBeCloseTo(0.5625, 4);
  });

  it("falls back to the square box when the size is unknown", () => {
    expect(videoAspectRatio(null)).toBeNull();
    expect(videoAspectRatio({})).toBeNull();
    expect(videoAspectRatio({ width: 0, height: 1080 })).toBeNull();
    expect(videoAspectRatio({ width: 1920, height: 0 })).toBeNull();
    expect(videoAspectRatio({ width: Number.NaN, height: 1080 })).toBeNull();
    expect(videoFitRatio({ width: 0, height: 0 })).toBe(1);
  });
});

describe("playback toggle", () => {
  it("starts a stopped clip and stops a playing one", () => {
    expect(playbackToggle(false)).toBe("play");
    expect(playbackToggle(true)).toBe("pause");
  });
});

describe("playback clock", () => {
  it("formats seconds as m:ss and truncates instead of rounding up", () => {
    expect(formatPlaybackClock(0)).toBe("0:00");
    expect(formatPlaybackClock(5.9)).toBe("0:05");
    expect(formatPlaybackClock(65)).toBe("1:05");
  });

  it("shows hours only once the clip reaches one", () => {
    expect(formatPlaybackClock(3599.9)).toBe("59:59");
    expect(formatPlaybackClock(3600)).toBe("1:00:00");
    expect(formatPlaybackClock(3661)).toBe("1:01:01");
  });

  it("treats missing or negative times as zero", () => {
    expect(formatPlaybackClock(-4)).toBe("0:00");
    expect(formatPlaybackClock(Number.NaN)).toBe("0:00");
    expect(formatPlaybackClock(Number.POSITIVE_INFINITY)).toBe("0:00");
  });
});

describe("clip seek math", () => {
  it("clamps a position to the clip duration", () => {
    expect(clampPlaybackTime(5, 10)).toBe(5);
    expect(clampPlaybackTime(-2, 10)).toBe(0);
    expect(clampPlaybackTime(12, 10)).toBe(10);
    expect(clampPlaybackTime(5, 0)).toBe(0);
    expect(clampPlaybackTime(Number.NaN, 10)).toBe(0);
  });

  it("reports progress as a bounded fraction", () => {
    expect(playbackProgress(2.5, 10)).toBe(0.25);
    expect(playbackProgress(20, 10)).toBe(1);
    expect(playbackProgress(5, 0)).toBe(0);
  });

  it("maps a scrub coordinate onto the clip timeline", () => {
    expect(scrubTimeAt(50, 100, 20)).toBe(10);
    expect(scrubTimeAt(-10, 100, 20)).toBe(0);
    expect(scrubTimeAt(200, 100, 20)).toBe(20);
    expect(scrubTimeAt(50, 0, 20)).toBe(0);
  });
});

describe("short clip looping", () => {
  it("loops clips up to the short threshold", () => {
    expect(shouldLoopClip(2)).toBe(true);
    expect(shouldLoopClip(8)).toBe(true);
    expect(shouldLoopClip(8.01)).toBe(false);
    expect(shouldLoopClip(60)).toBe(false);
  });

  it("does not loop when the duration is unknown", () => {
    expect(shouldLoopClip(0)).toBe(false);
    expect(shouldLoopClip(-1)).toBe(false);
    expect(shouldLoopClip(Number.NaN)).toBe(false);
  });
});

describe("single-player arbitration", () => {
  it("a first play claims the slot without pausing anyone", () => {
    expect(reducePlayback({ activeId: null }, { type: "play", id: "a" })).toEqual(
      { activeId: "a", pauseId: null },
    );
  });

  it("another clip takes over and pauses the previous one", () => {
    expect(reducePlayback({ activeId: "a" }, { type: "play", id: "b" })).toEqual(
      { activeId: "b", pauseId: "a" },
    );
  });

  it("replaying the holder never pauses itself", () => {
    expect(reducePlayback({ activeId: "a" }, { type: "play", id: "a" })).toEqual(
      { activeId: "a", pauseId: null },
    );
  });

  it("pausing the holder frees the slot", () => {
    expect(reducePlayback({ activeId: "a" }, { type: "pause", id: "a" })).toEqual(
      { activeId: null, pauseId: null },
    );
  });

  it("pausing a clip that is not playing changes nothing", () => {
    expect(reducePlayback({ activeId: "a" }, { type: "pause", id: "b" })).toEqual(
      { activeId: "a", pauseId: null },
    );
    expect(reducePlayback({ activeId: null }, { type: "pause", id: "b" })).toEqual(
      { activeId: null, pauseId: null },
    );
  });

  it("releasing behaves like pausing", () => {
    expect(reducePlayback({ activeId: "a" }, { type: "release", id: "a" })).toEqual(
      { activeId: null, pauseId: null },
    );
    expect(reducePlayback({ activeId: "a" }, { type: "release", id: "b" })).toEqual(
      { activeId: "a", pauseId: null },
    );
  });
});

describe("playback arbiter", () => {
  it("pauses the previous player when another one plays", () => {
    const arbiter = createPlaybackArbiter();
    const pauseA = vi.fn();
    const pauseB = vi.fn();
    arbiter.register("a", pauseA);
    arbiter.register("b", pauseB);

    arbiter.requestPlay("a");
    expect(pauseA).not.toHaveBeenCalled();

    arbiter.requestPlay("b");
    expect(pauseA).toHaveBeenCalledTimes(1);
    expect(pauseB).not.toHaveBeenCalled();
    expect(arbiter.activeId()).toBe("b");
  });

  it("frees the slot when the playing row unmounts", () => {
    const arbiter = createPlaybackArbiter();
    arbiter.register("a", vi.fn());
    arbiter.requestPlay("a");
    arbiter.unregister("a");
    expect(arbiter.activeId()).toBeNull();
  });

  it("does not free the slot when a different row unmounts", () => {
    const arbiter = createPlaybackArbiter();
    arbiter.register("a", vi.fn());
    arbiter.register("b", vi.fn());
    arbiter.requestPlay("a");
    arbiter.unregister("b");
    expect(arbiter.activeId()).toBe("a");
  });

  it("does not pause a player that is already paused", () => {
    const arbiter = createPlaybackArbiter();
    const pauseA = vi.fn();
    arbiter.register("a", pauseA);
    arbiter.requestPlay("a");
    arbiter.requestPause("a");
    arbiter.requestPlay("b");
    expect(pauseA).toHaveBeenCalledTimes(0);
  });
});
