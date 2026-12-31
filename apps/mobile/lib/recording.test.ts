import { describe, expect, it } from "vitest";

import {
  appendMeterSample,
  createRecordingClock,
  dbfsToLevel,
  downsamplePeaks,
  elapsedRecordingMs,
  formatRecordingElapsed,
  formatRecordingRemaining,
  isRecordingLongEnough,
  latestMeterBars,
  METER_FLOOR_DBFS,
  normalizeWaveformPeaks,
  pauseRecordingClock,
  RECORDING_BARS,
  RECORDING_MAX_MS,
  RECORDING_MAX_PEAKS,
  RECORDING_MIN_MS,
  RECORDING_WARN_MS,
  recordingCountdown,
  recordingProgress,
  recordingRemainingMs,
  resumeRecordingClock,
  seekSecondsFromTap,
  serializeRecordingWaveform,
  shouldAutoStopRecording,
  shouldWarnRecordingLimit,
  smoothMeterLevel,
  waveformPeaksToBars,
  waveformSignature,
} from "./recording";

describe("dBFS metering conversion", () => {
  it("maps silence and missing metering to zero", () => {
    expect(dbfsToLevel(null)).toBe(0);
    expect(dbfsToLevel(undefined)).toBe(0);
    expect(dbfsToLevel(Number.NaN)).toBe(0);
    expect(dbfsToLevel(-160)).toBe(0);
    expect(dbfsToLevel(METER_FLOOR_DBFS)).toBe(0);
  });

  it("maps full scale to one and clamps values above it", () => {
    expect(dbfsToLevel(0)).toBe(1);
    expect(dbfsToLevel(12)).toBe(1);
  });

  it("is linear between the floor and ceiling", () => {
    const mid = METER_FLOOR_DBFS / 2;
    expect(dbfsToLevel(mid)).toBeCloseTo(0.5, 5);
  });

  it("honours custom calibration bounds", () => {
    expect(dbfsToLevel(-30, -60, 0)).toBeCloseTo(0.5, 5);
    expect(dbfsToLevel(-30, -30, 0)).toBe(0);
    expect(dbfsToLevel(-1, -30, 0)).toBeCloseTo(29 / 30, 5);
  });
});

describe("meter smoothing", () => {
  it("attacks faster than it decays", () => {
    const rise = smoothMeterLevel(0, 1);
    const fall = smoothMeterLevel(1, 0);
    expect(rise).toBeGreaterThan(0.5);
    // After falling from 1 toward 0, most of the level remains (slow decay).
    expect(fall).toBeGreaterThan(1 - rise);
    expect(1 - rise).toBeLessThan(fall);
  });

  it("approaches the target monotonically and stays in range", () => {
    let level = 0;
    let previous = 0;
    for (let index = 0; index < 20; index += 1) {
      level = smoothMeterLevel(level, 0.8);
      expect(level).toBeGreaterThanOrEqual(previous);
      expect(level).toBeLessThanOrEqual(0.8);
      previous = level;
    }
    expect(level).toBeCloseTo(0.8, 1);
    expect(smoothMeterLevel(0, 2)).toBeLessThanOrEqual(1);
    expect(smoothMeterLevel(0, -1)).toBeGreaterThanOrEqual(0);
  });
});

describe("rolling peak samples", () => {
  it("appends samples and keeps the newest bars", () => {
    let samples: number[] = [];
    for (let index = 0; index < RECORDING_BARS + 5; index += 1) {
      samples = appendMeterSample(samples, index / 100);
    }
    expect(samples).toHaveLength(RECORDING_BARS + 5);
    const bars = latestMeterBars(samples, RECORDING_BARS);
    expect(bars).toHaveLength(RECORDING_BARS);
    expect(bars[0]).toBeCloseTo(5 / 100, 5);
    expect(bars[bars.length - 1]).toBeCloseTo((RECORDING_BARS + 4) / 100, 5);
  });

  it("bounds the ring history and clamps levels", () => {
    let samples: number[] = [];
    for (let index = 0; index < 10; index += 1) {
      samples = appendMeterSample(samples, index % 2 === 0 ? 2 : -1, 4);
    }
    expect(samples).toHaveLength(4);
    expect(samples.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(latestMeterBars(samples, 4)).toEqual(samples);
  });
});

describe("waveform serialization", () => {
  it("max-pools long recordings down to the peak cap as 0..100 integers", () => {
    const samples = Array.from({ length: 200 }, (_, index) => index / 199);
    const peaks = serializeRecordingWaveform(samples);
    expect(peaks).toHaveLength(RECORDING_MAX_PEAKS);
    expect(peaks.every((peak) => Number.isInteger(peak))).toBe(true);
    expect(Math.min(...peaks)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(100);
    // Each bucket keeps its peak: the first bucket covers a few samples, so
    // it is small but non-zero, and the last bucket reaches full scale.
    const first = peaks[0] ?? 0;
    const second = peaks[1] ?? 0;
    const last = peaks[peaks.length - 1] ?? 0;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(100);
    expect(second).toBeGreaterThan(first);
    expect(last).toBe(100);
  });

  it("keeps short recordings as-is and clamps out-of-range samples", () => {
    expect(serializeRecordingWaveform([])).toEqual([]);
    expect(serializeRecordingWaveform([0, 0.5, 1, 2, -1])).toEqual([
      0, 50, 100, 100, 0,
    ]);
  });

  it("validates server/upload peaks and caps them on request", () => {
    expect(normalizeWaveformPeaks(null)).toEqual([]);
    expect(normalizeWaveformPeaks("nope")).toEqual([]);
    expect(normalizeWaveformPeaks([12.4, 140, -5, Number.NaN, "9"])).toEqual([
      12, 100, 0,
    ]);
    const many = Array.from({ length: 100 }, (_, index) => index);
    const capped = normalizeWaveformPeaks(many, 64);
    expect(capped).toHaveLength(64);
    expect(capped.every((value) => value >= 0 && value <= 100)).toBe(true);
  });

  it("downsamples by peak, not average", () => {
    expect(downsamplePeaks([0, 10, 0, 0, 0, 90], 2)).toEqual([10, 90]);
    expect(downsamplePeaks([1, 2, 3], 10)).toEqual([1, 2, 3]);
  });

  it("builds a stable signature", () => {
    expect(waveformSignature([0, 50.4, 120])).toBe("0-50-100");
    expect(waveformSignature([10, 20])).not.toBe(waveformSignature([20, 10]));
  });
});

describe("playback waveform bars", () => {
  it("prefers real peaks and resamples them to the requested count", () => {
    const bars = waveformPeaksToBars([100, 0, 100, 0], 4);
    expect(bars).toEqual([1, 0.08, 1, 0.08]);
    const long = waveformPeaksToBars(
      Array.from({ length: 64 }, (_, index) => (index === 40 ? 100 : 0)),
      24,
    );
    expect(long).toHaveLength(24);
    expect(Math.max(...(long ?? []))).toBe(1);
  });

  it("returns null for absent or invalid waveforms so callers can fall back", () => {
    expect(waveformPeaksToBars(null, 24)).toBeNull();
    expect(waveformPeaksToBars(undefined, 24)).toBeNull();
    expect(waveformPeaksToBars([], 24)).toBeNull();
    expect(
      waveformPeaksToBars([Number.NaN, "x" as unknown as number], 24),
    ).toBeNull();
  });
});

describe("pause-aware recording clock", () => {
  it("excludes paused time from elapsed and duration", () => {
    let clock = createRecordingClock(1_000);
    expect(elapsedRecordingMs(clock, 3_000)).toBe(2_000);
    clock = pauseRecordingClock(clock, 3_000);
    // Paused for 10 seconds: the clock stays frozen at 2 s.
    expect(elapsedRecordingMs(clock, 13_000)).toBe(2_000);
    expect(
      recordingCountdown(elapsedRecordingMs(clock, 13_000)).elapsed,
    ).toBe("0:02");
    clock = resumeRecordingClock(clock, 13_000);
    // One more second of speech ends at 3 s total, not 13 s.
    expect(elapsedRecordingMs(clock, 14_000)).toBe(3_000);
  });

  it("caps elapsed time at the maximum duration", () => {
    let clock = createRecordingClock(0);
    expect(elapsedRecordingMs(clock, RECORDING_MAX_MS + 5_000)).toBe(
      RECORDING_MAX_MS,
    );
    clock = pauseRecordingClock(clock, RECORDING_MAX_MS + 1_000);
    expect(clock.startedAt).toBeNull();
    expect(elapsedRecordingMs(clock, 999_999)).toBe(RECORDING_MAX_MS);
    expect(shouldAutoStopRecording(RECORDING_MAX_MS)).toBe(true);
    expect(shouldAutoStopRecording(RECORDING_MAX_MS - 1)).toBe(false);
  });

  it("is idempotent on pause/resume", () => {
    const clock = createRecordingClock(100);
    const paused = pauseRecordingClock(clock, 600);
    expect(pauseRecordingClock(paused, 5_000)).toEqual(paused);
    const running = createRecordingClock(100);
    expect(resumeRecordingClock(running, 5_000)).toEqual(running);
  });
});

describe("countdown and live indicator state", () => {
  it("formats elapsed by flooring and remaining by ceiling", () => {
    expect(formatRecordingElapsed(0)).toBe("0:00");
    expect(formatRecordingElapsed(4_900)).toBe("0:04");
    expect(formatRecordingElapsed(60_000)).toBe("1:00");
    expect(formatRecordingRemaining(4_000)).toBe("0:56");
    expect(formatRecordingRemaining(59_100)).toBe("0:01");
    expect(formatRecordingRemaining(60_000)).toBe("0:00");
    expect(formatRecordingRemaining(0)).toBe("1:00");
  });

  it("produces a single subtitle state for the bar", () => {
    expect(recordingCountdown(4_000)).toEqual({
      elapsed: "0:04",
      remaining: "0:56",
      remainingMs: 56_000,
      progress: 4_000 / 60_000,
    });
    expect(recordingProgress(120_000)).toBe(1);
    expect(recordingProgress(-5)).toBe(0);
    expect(recordingProgress(100, 0)).toBe(0);
    expect(recordingRemainingMs(70_000)).toBe(0);
  });

  it("enforces the minimum take length", () => {
    expect(isRecordingLongEnough(RECORDING_MIN_MS - 1)).toBe(false);
    expect(isRecordingLongEnough(RECORDING_MIN_MS)).toBe(true);
    expect(isRecordingLongEnough(Number.NaN)).toBe(false);
  });

  it("warns once in the last five seconds and auto-stops at the limit", () => {
    const warnAt = RECORDING_MAX_MS - RECORDING_WARN_MS;
    expect(shouldWarnRecordingLimit(warnAt - 1)).toBe(false);
    expect(shouldWarnRecordingLimit(warnAt)).toBe(true);
    expect(shouldWarnRecordingLimit(RECORDING_MAX_MS - 1)).toBe(true);
    expect(shouldWarnRecordingLimit(RECORDING_MAX_MS)).toBe(false);
    expect(shouldWarnRecordingLimit(RECORDING_MAX_MS + 100)).toBe(false);
  });
});

describe("playback seek from a waveform tap", () => {
  it("maps tap x to seconds and clamps out-of-range input", () => {
    expect(seekSecondsFromTap(50, 100, 30)).toBe(15);
    expect(seekSecondsFromTap(-10, 100, 30)).toBe(0);
    expect(seekSecondsFromTap(150, 100, 30)).toBe(30);
    expect(seekSecondsFromTap(50, 0, 30)).toBe(0);
    expect(seekSecondsFromTap(Number.NaN, 100, 30)).toBe(0);
    expect(seekSecondsFromTap(50, 100, 0)).toBe(0);
  });
});
