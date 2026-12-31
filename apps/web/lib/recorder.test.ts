import { describe, expect, it } from "vitest";

import {
  MAX_RECORDING_MS,
  MAX_WAVEFORM_SAMPLES,
  MIN_RECORDING_MS,
  WAVEFORM_BARS,
  RecordingClock,
  appendWaveformBar,
  audioAnalysisSupported,
  createAnalyserBuffer,
  fallbackMeterLevel,
  formatElapsedMs,
  formatMinSeconds,
  formatRemainingMs,
  formatRecorderClock,
  measureAudioLevel,
  meterTargetFromSamples,
  nextRecorderState,
  readAnalyserTarget,
  recentWaveformBars,
  sanitizeWaveformPeaks,
  serializeWaveformPeaks,
  smoothMeter,
  staticWaveformBars,
  supportsRecorderPause,
} from "./recorder";

describe("audio level meter", () => {
  it("measures RMS and peak from a time-domain block", () => {
    const level = measureAudioLevel(new Float32Array([0.5, -0.5, 0.25, -0.25]));
    expect(level.peak).toBeCloseTo(0.5);
    expect(level.rms).toBeCloseTo(Math.sqrt((0.25 + 0.25 + 0.0625 + 0.0625) / 4));
    expect(measureAudioLevel(new Float32Array())).toEqual({ rms: 0, peak: 0 });
  });

  it("ignores non-finite samples and clamps peak", () => {
    const level = measureAudioLevel([2, Number.NaN, -1]);
    expect(level.peak).toBe(1);
    expect(Number.isFinite(level.rms)).toBe(true);
  });

  it("maps quiet speech to a visible target and clamps at one", () => {
    expect(meterTargetFromSamples(new Float32Array(64))).toBe(0);
    expect(meterTargetFromSamples(new Float32Array(64).fill(0.1))).toBeGreaterThan(0.4);
    expect(meterTargetFromSamples(new Float32Array(64).fill(2))).toBe(1);
  });

  it("attacks fast and decays slowly", () => {
    const attacked = smoothMeter(0, 1);
    expect(attacked).toBeCloseTo(0.55);
    const decayed = smoothMeter(1, 0);
    expect(decayed).toBeCloseTo(0.88);
    expect(smoothMeter(0.5, 0.5)).toBe(0.5);
    expect(smoothMeter(0, 2)).toBeLessThanOrEqual(1);
  });

  it("supports custom smoothing coefficients", () => {
    expect(smoothMeter(0, 1, { attack: 0.25 })).toBeCloseTo(0.25);
    expect(smoothMeter(1, 0, { decay: 0.5 })).toBeCloseTo(0.5);
  });

  it("reads an analyser frame and falls back to silence on error", () => {
    const buffer = createAnalyserBuffer(4);
    expect(buffer.length).toBe(4);
    const analyser = {
      fftSize: 4,
      getFloatTimeDomainData(target: Float32Array) {
        target.set([0.4, -0.4, 0.4, -0.4]);
      },
    };
    expect(readAnalyserTarget(analyser, buffer)).toBeGreaterThan(0);
    const broken = {
      fftSize: 4,
      getFloatTimeDomainData() {
        throw new Error("closed");
      },
    };
    expect(readAnalyserTarget(broken, buffer)).toBe(0);
    expect(createAnalyserBuffer(Number.NaN).length).toBe(1024);
  });

  it("has a bounded deterministic fallback and static bars", () => {
    const first = fallbackMeterLevel(3);
    expect(fallbackMeterLevel(3)).toBe(first);
    expect(first).toBeGreaterThan(0.15);
    expect(first).toBeLessThan(0.5);
    const bars = staticWaveformBars(12);
    expect(bars).toHaveLength(12);
    for (const bar of bars) {
      expect(bar).toBeGreaterThan(0.1);
      expect(bar).toBeLessThan(1);
    }
  });
});

describe("live waveform bars", () => {
  it("grows until full and then rolls from the start", () => {
    let bars: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      bars = appendWaveformBar(bars, index / 10, 4);
    }
    expect(bars).toHaveLength(4);
    expect(bars).toEqual([0.1, 0.2, 0.3, 0.4].map((value) => expect.closeTo(value)));
    expect(appendWaveformBar([0.1, 0.2, 0.3, 0.4], 0.9, 4)).toEqual([
      0.2, 0.3, 0.4, 0.9,
    ]);
  });

  it("clamps bars, enforces zero limit, and takes the recent window", () => {
    expect(appendWaveformBar([], 3, 2)).toEqual([1]);
    expect(appendWaveformBar([], -2, 2)).toEqual([0]);
    expect(appendWaveformBar([0.5], 0.5, 0)).toEqual([]);
    const recent = recentWaveformBars([0.1, 0.2, 0.3, 0.4, 0.5], 3);
    expect(recent).toEqual([0.3, 0.4, 0.5]);
    expect(recentWaveformBars([0.2, 1.5], 2)).toEqual([0.2, 1]);
  });

  it("caps the history at the 60s sample budget", () => {
    expect(MAX_WAVEFORM_SAMPLES).toBeGreaterThan(500);
    let bars: number[] = [];
    for (let index = 0; index < MAX_WAVEFORM_SAMPLES + 10; index += 1) {
      bars = appendWaveformBar(bars, 0.5);
    }
    expect(bars).toHaveLength(MAX_WAVEFORM_SAMPLES);
  });
});

describe("waveform peak serialization", () => {
  it("serializes 0..1 bars into capped integer peaks", () => {
    const peaks = serializeWaveformPeaks([0, 0.234, 0.5, 1, 1.5, -1], 6);
    expect(peaks).toEqual([0, 23, 50, 100, 100, 0]);
    for (const peak of peaks) {
      expect(Number.isInteger(peak)).toBe(true);
      expect(peak).toBeGreaterThanOrEqual(0);
      expect(peak).toBeLessThanOrEqual(100);
    }
  });

  it("always emits the requested bar count and keeps the loudest bucket", () => {
    const peaks = serializeWaveformPeaks([0.1, 0.9, 0.1, 0.2], 2);
    expect(peaks).toEqual([90, 20]);
    const resampled = serializeWaveformPeaks([0.2, 0.4, 0.6], WAVEFORM_BARS);
    expect(resampled).toHaveLength(WAVEFORM_BARS);
    expect(Math.max(...resampled)).toBe(60);
    expect(serializeWaveformPeaks([], WAVEFORM_BARS)).toEqual([]);
    expect(serializeWaveformPeaks([0.5], 0)).toEqual([]);
  });

  it("sanitizes stored or malformed peaks", () => {
    expect(
      sanitizeWaveformPeaks([0, 42.4, 150, -3, Number.NaN, 100], 4),
    ).toEqual([0, 42, 100, 0]);
    expect(sanitizeWaveformPeaks(null)).toEqual([]);
  });
});

describe("recording clock and countdown", () => {
  it("formats elapsed floor and remaining ceil", () => {
    expect(formatElapsedMs(0)).toBe("0:00");
    expect(formatElapsedMs(4_100)).toBe("0:04");
    expect(formatRemainingMs(55_900)).toBe("0:56");
    expect(formatRemainingMs(60_000)).toBe("1:00");
    expect(formatRemainingMs(0)).toBe("0:00");
    expect(formatRecorderClock(Number.NaN)).toBe("0:00");
    expect(formatMinSeconds()).toBe("0.6");
    expect(formatMinSeconds(1_000)).toBe("1");
  });

  it("accumulates only running segments and freezes while paused", () => {
    const clock = new RecordingClock(1_000);
    expect(clock.paused).toBe(false);
    expect(clock.elapsed(2_500)).toBe(1_500);
    clock.pause(2_500);
    expect(clock.paused).toBe(true);
    expect(clock.elapsed(10_000)).toBe(1_500);
    clock.pause(11_000);
    expect(clock.elapsed(11_000)).toBe(1_500);
    clock.resume(20_000);
    expect(clock.elapsed(21_200)).toBe(2_700);
    expect(clock.canStop(21_200)).toBe(true);
  });

  it("guards the minimum duration", () => {
    const clock = new RecordingClock(0);
    expect(clock.canStop(MIN_RECORDING_MS - 1)).toBe(false);
    expect(clock.canStop(MIN_RECORDING_MS)).toBe(true);
    clock.pause(200);
    expect(clock.canStop(5_000)).toBe(false);
  });

  it("caps elapsed at the 60s maximum and triggers auto-stop", () => {
    const clock = new RecordingClock(0);
    expect(clock.elapsed(MAX_RECORDING_MS + 5_000)).toBe(MAX_RECORDING_MS);
    expect(clock.remaining(MAX_RECORDING_MS + 5_000)).toBe(0);
    expect(clock.reachedMax(MAX_RECORDING_MS - 1)).toBe(false);
    expect(clock.reachedMax(MAX_RECORDING_MS)).toBe(true);
  });

  it("ignores backwards timestamps and duplicate pause/resume calls", () => {
    const clock = new RecordingClock(1_000, 10_000);
    expect(clock.elapsed(900)).toBe(0);
    clock.pause(1_500);
    clock.pause(9_000);
    clock.resume(2_000);
    clock.resume(3_000);
    expect(clock.elapsed(2_500)).toBe(1_000);
    expect(clock.remaining(2_500)).toBe(9_000);
  });
});

describe("recorder feature detection and state machine", () => {
  it("detects pause/resume support", () => {
    expect(
      supportsRecorderPause({
        pause() {},
        resume() {},
      }),
    ).toBe(true);
    expect(supportsRecorderPause({ pause() {} })).toBe(false);
    expect(supportsRecorderPause(null)).toBe(false);
    expect(supportsRecorderPause({})).toBe(false);
  });

  it("detects Web Audio support in a scope", () => {
    expect(audioAnalysisSupported({ AudioContext: class {} })).toBe(true);
    expect(audioAnalysisSupported({ webkitAudioContext: class {} })).toBe(true);
    expect(audioAnalysisSupported({})).toBe(false);
    expect(audioAnalysisSupported(null)).toBe(false);
  });

  it("transitions start, pause, resume, stop and discard", () => {
    expect(nextRecorderState("inactive", "start")).toBe("recording");
    expect(nextRecorderState("recording", "start")).toBeNull();
    expect(nextRecorderState("recording", "pause")).toBe("paused");
    expect(nextRecorderState("paused", "pause")).toBeNull();
    expect(nextRecorderState("paused", "resume")).toBe("recording");
    expect(nextRecorderState("recording", "resume")).toBeNull();
    expect(nextRecorderState("recording", "stop")).toBe("inactive");
    expect(nextRecorderState("paused", "stop")).toBe("inactive");
    expect(nextRecorderState("paused", "discard")).toBe("inactive");
    expect(nextRecorderState("inactive", "stop")).toBeNull();
    expect(nextRecorderState("inactive", "discard")).toBeNull();
  });

  it("falls back without pause support", () => {
    expect(
      nextRecorderState("recording", "pause", { pauseSupported: false }),
    ).toBeNull();
    expect(
      nextRecorderState("paused", "resume", { pauseSupported: false }),
    ).toBeNull();
    expect(
      nextRecorderState("recording", "stop", { pauseSupported: false }),
    ).toBe("inactive");
  });

  it("guards stop while paused under the minimum duration", () => {
    // Mirrors the composer: short tap → pause at 0.2s → stop still blocked.
    const clock = new RecordingClock(0);
    clock.pause(200);
    expect(nextRecorderState("recording", "stop")).toBe("inactive");
    expect(clock.canStop(10_000)).toBe(false);
    clock.resume(10_000);
    expect(clock.canStop(10_500)).toBe(true);
  });
});

describe("composer recording flow", () => {
  it("freezes and resumes elapsed/countdown without counting paused time", () => {
    const clock = new RecordingClock(0);
    // Tick at 3.2s, pause for 10s, then resume for 1.2s.
    clock.pause(3_200);
    expect(formatElapsedMs(clock.elapsed(13_200))).toBe("0:03");
    expect(formatRemainingMs(clock.remaining(13_200))).toBe("0:57");
    clock.resume(13_200);
    const finalMs = clock.elapsed(14_400);
    expect(finalMs).toBe(4_400);
    expect(formatElapsedMs(finalMs)).toBe("0:04");
    expect(formatRemainingMs(clock.remaining(14_400))).toBe("0:56");
  });

  it("collects smoothed waveform samples and auto-stops at the 60s limit", () => {
    const clock = new RecordingClock(0);
    let meter = 0;
    let samples: number[] = [];
    const buffer = createAnalyserBuffer(4);
    const analyser = {
      fftSize: 4,
      getFloatTimeDomainData(target: Float32Array) {
        target.set([0.1, -0.1, 0.1, -0.1]);
      },
    };
    let stoppedAt: number | null = null;
    for (let tick = 1; tick <= 1_000; tick += 1) {
      const now = tick * 80;
      const target = readAnalyserTarget(analyser, buffer);
      meter = smoothMeter(meter, target);
      samples = appendWaveformBar(samples, meter);
      if (clock.reachedMax(now)) {
        stoppedAt = now;
        break;
      }
    }
    expect(stoppedAt).toBe(60_000);
    expect(clock.elapsed(stoppedAt!)).toBe(MAX_RECORDING_MS);
    expect(clock.canStop(stoppedAt!)).toBe(true);
    expect(clock.remaining(stoppedAt!)).toBe(0);
    expect(samples).toHaveLength(MAX_WAVEFORM_SAMPLES);
    const peaks = serializeWaveformPeaks(samples, WAVEFORM_BARS);
    expect(peaks).toHaveLength(WAVEFORM_BARS);
    expect(peaks.every((peak) => Number.isInteger(peak) && peak >= 0 && peak <= 100)).toBe(
      true,
    );
    expect(Math.max(...peaks)).toBeGreaterThan(0);
  });

  it("keeps a short tap out of the attachment until the minimum is reached", () => {
    const clock = new RecordingClock(1_000);
    expect(clock.canStop(1_300)).toBe(false);
    expect(formatElapsedMs(clock.elapsed(1_300))).toBe("0:00");
    expect(clock.canStop(1_600)).toBe(true);
    expect(formatElapsedMs(clock.elapsed(1_600))).toBe("0:00");
    expect(formatMinSeconds()).toBe("0.6");
  });
});
