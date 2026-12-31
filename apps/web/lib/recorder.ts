/**
 * Framework-free helpers for voice-note recording in the web composer.
 *
 * The composer owns MediaRecorder and Web Audio nodes; everything that can be
 * reasoned about without a browser lives here so the meter smoothing, live
 * waveform, pause-aware clock, countdown limits and recorder state machine are
 * covered by unit tests.
 */

export const MAX_RECORDING_MS = 60_000;
/** Short enough for a quick tap, long enough to reject an accidental one. */
export const MIN_RECORDING_MS = 600;
/** Live pill slots and the number of peaks sent to the server. */
export const WAVEFORM_BARS = 28;
/** Meter/waveform sampling cadence while recording. */
export const WAVEFORM_SAMPLE_INTERVAL_MS = 80;
export const MAX_WAVEFORM_SAMPLES = Math.ceil(
  MAX_RECORDING_MS / WAVEFORM_SAMPLE_INTERVAL_MS,
);
export const MAX_WAVEFORM_VALUE = 100;
/** Fast attack, slow decay — speech should punch in and fade out gently. */
export const METER_ATTACK = 0.55;
export const METER_DECAY = 0.12;

export interface MeterSmoothing {
  attack?: number;
  decay?: number;
}

export interface AudioLevel {
  rms: number;
  peak: number;
}

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Raw RMS and peak of a time-domain block, both in 0..1. */
export function measureAudioLevel(
  samples: ArrayLike<number>,
): AudioLevel {
  const length = samples.length;
  if (length === 0) return { rms: 0, peak: 0 };
  let sumSquares = 0;
  let peak = 0;
  for (let index = 0; index < length; index += 1) {
    const raw = samples[index] ?? 0;
    const value = Number.isFinite(raw) ? Math.abs(raw) : 0;
    sumSquares += value * value;
    if (value > peak) peak = value;
  }
  return {
    rms: Math.sqrt(sumSquares / length),
    peak: Math.min(1, peak),
  };
}

/**
 * A visually useful 0..1 meter target. Speech sits well below full scale, so
 * the RMS contributes most of the lift and the peak catches consonants.
 */
export function meterTargetFromSamples(samples: ArrayLike<number>): number {
  const { rms, peak } = measureAudioLevel(samples);
  return clampUnit(Math.max(rms * 4.5, peak * 0.8));
}

export function smoothMeter(
  previous: number,
  target: number,
  smoothing: MeterSmoothing = {},
): number {
  const attack = clampUnit(smoothing.attack ?? METER_ATTACK);
  const decay = clampUnit(smoothing.decay ?? METER_DECAY);
  const from = clampUnit(previous);
  const to = clampUnit(target);
  // A zero attack/decay would freeze the meter; treat omitted as default and
  // keep the explicit factor as supplied when it is between 0 and 1.
  const factor = to > from ? attack : decay;
  return clampUnit(from + (to - from) * factor);
}

export interface TimeDomainAnalyser {
  fftSize: number;
  getFloatTimeDomainData(array: Float32Array): void;
}

export function createAnalyserBuffer(fftSize: number): Float32Array {
  const size =
    Number.isFinite(fftSize) && fftSize > 0 ? Math.floor(fftSize) : 1024;
  return new Float32Array(size);
}

/** Read one analyser frame; a missing/broken node reads as silence. */
export function readAnalyserTarget(
  analyser: TimeDomainAnalyser,
  buffer: Float32Array,
): number {
  try {
    analyser.getFloatTimeDomainData(buffer);
  } catch {
    return 0;
  }
  return meterTargetFromSamples(buffer);
}

/** Gentle deterministic breathing for browsers without Web Audio analysis. */
export function fallbackMeterLevel(step: number): number {
  const safeStep = Number.isFinite(step) ? step : 0;
  return 0.24 + 0.16 * (0.5 + 0.5 * Math.sin(safeStep * 0.85));
}

/** Static bars used with reduced motion (and as idle placeholders). */
export function staticWaveformBars(count = WAVEFORM_BARS): number[] {
  const safeCount = Math.max(0, Math.floor(count));
  return Array.from({ length: safeCount }, (_, index) => {
    const wave = 0.5 + 0.5 * Math.sin(index * 0.72 + 0.5);
    return 0.2 + wave * 0.42;
  });
}

/** Append a pill bar, growing to `maxBars` and then rolling window-style. */
export function appendWaveformBar(
  bars: readonly number[],
  level: number,
  maxBars = MAX_WAVEFORM_SAMPLES,
): number[] {
  const limit = Math.max(0, Math.floor(maxBars));
  if (limit === 0) return [];
  const value = clampUnit(level);
  if (bars.length < limit) return [...bars, value];
  return [...bars.slice(bars.length - limit + 1), value];
}

/** The newest bars shown in the live pill. */
export function recentWaveformBars(
  bars: readonly number[],
  count = WAVEFORM_BARS,
): number[] {
  const limit = Math.max(0, Math.floor(count));
  if (limit === 0) return [];
  return bars.slice(-limit).map(clampUnit);
}

/**
 * Resample live 0..1 bars into 0..100 integer peaks for the media row.
 * Keeps the loudest sample in each bucket and always caps at 100.
 */
export function serializeWaveformPeaks(
  bars: readonly number[],
  count = WAVEFORM_BARS,
): number[] {
  const target = Math.floor(count);
  if (!Number.isFinite(target) || target <= 0 || bars.length === 0) return [];
  const clean = Array.from(bars, (value) => clampUnit(value));
  const peaks: number[] = [];
  for (let index = 0; index < target; index += 1) {
    const start = Math.floor((index * clean.length) / target);
    const end = Math.max(
      start + 1,
      Math.ceil(((index + 1) * clean.length) / target),
    );
    let loudest = clean[Math.min(start, clean.length - 1)] ?? 0;
    for (
      let cursor = start + 1;
      cursor < Math.min(end, clean.length);
      cursor += 1
    ) {
      loudest = Math.max(loudest, clean[cursor] ?? 0);
    }
    peaks.push(
      Math.min(MAX_WAVEFORM_VALUE, Math.max(0, Math.round(loudest * 100))),
    );
  }
  return peaks;
}

/** Defensively clean peaks received from storage or the composer. */
export function sanitizeWaveformPeaks(
  peaks: readonly number[] | null | undefined,
  maxCount = 64,
): number[] {
  if (!Array.isArray(peaks)) return [];
  const limit = Math.max(0, Math.floor(maxCount));
  const result: number[] = [];
  for (const raw of peaks) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    result.push(
      Math.min(MAX_WAVEFORM_VALUE, Math.max(0, Math.round(raw))),
    );
    if (result.length >= limit) break;
  }
  return result;
}

export function formatRecorderClock(
  ms: number,
  rounding: "floor" | "ceil" = "floor",
): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds =
    rounding === "ceil"
      ? Math.ceil(safe / 1000)
      : Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatElapsedMs(ms: number): string {
  return formatRecorderClock(ms, "floor");
}

export function formatRemainingMs(ms: number): string {
  return formatRecorderClock(ms, "ceil");
}

export function formatMinSeconds(ms = MIN_RECORDING_MS): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const fixed = (safe / 1000).toFixed(1);
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
}

/**
 * Elapsed recording time that excludes paused segments and never exceeds the
 * maximum take length.
 */
export class RecordingClock {
  readonly maxMs: number;
  private accumulatedMs = 0;
  private runningSince: number | null;

  constructor(startedAt: number, maxMs = MAX_RECORDING_MS) {
    this.maxMs = Number.isFinite(maxMs) && maxMs > 0 ? maxMs : MAX_RECORDING_MS;
    this.runningSince = startedAt;
  }

  get paused(): boolean {
    return this.runningSince === null;
  }

  elapsed(now: number): number {
    const running =
      this.runningSince === null
        ? 0
        : Math.max(0, (Number.isFinite(now) ? now : this.runningSince) - this.runningSince);
    const raw = this.accumulatedMs + running;
    return Math.min(this.maxMs, Math.max(0, raw));
  }

  remaining(now: number): number {
    return Math.max(0, this.maxMs - this.elapsed(now));
  }

  pause(now: number): void {
    if (this.runningSince === null) return;
    this.accumulatedMs += Math.max(0, now - this.runningSince);
    this.runningSince = null;
  }

  resume(now: number): void {
    if (this.runningSince !== null) return;
    this.runningSince = now;
  }

  reachedMax(now: number): boolean {
    return this.elapsed(now) >= this.maxMs;
  }

  canStop(now: number, minMs = MIN_RECORDING_MS): boolean {
    return this.elapsed(now) >= Math.max(0, minMs);
  }
}

export type RecorderState = "inactive" | "recording" | "paused";
export type RecorderAction = "start" | "pause" | "resume" | "stop" | "discard";

export interface RecorderTransitionOptions {
  /** Old Safari/webviews expose MediaRecorder without pause()/resume(). */
  pauseSupported?: boolean;
}

/** Feature-detect whether a MediaRecorder can pause and resume. */
export function supportsRecorderPause(recorder: unknown): boolean {
  if (!recorder || typeof recorder !== "object") return false;
  const candidate = recorder as {
    pause?: unknown;
    resume?: unknown;
  };
  return (
    typeof candidate.pause === "function" &&
    typeof candidate.resume === "function"
  );
}

/** Feature-detect Web Audio time-domain analysis. */
export interface AudioAnalysisScope {
  AudioContext?: unknown;
  webkitAudioContext?: unknown;
}

export function audioAnalysisSupported(
  scope?: AudioAnalysisScope | null,
): boolean {
  const target =
    scope ??
    (typeof globalThis === "undefined"
      ? null
      : (globalThis as unknown as AudioAnalysisScope));
  if (!target) return false;
  return (
    typeof target.AudioContext === "function" ||
    typeof target.webkitAudioContext === "function"
  );
}

/**
 * Pure state machine for the recording controls. Returns the next state, or
 * null when the action is not valid (for example pausing twice, pausing when
 * the browser lacks pause support, or starting while already recording).
 */
export function nextRecorderState(
  state: RecorderState,
  action: RecorderAction,
  options: RecorderTransitionOptions = {},
): RecorderState | null {
  const pauseSupported = options.pauseSupported !== false;
  switch (action) {
    case "start":
      return state === "inactive" ? "recording" : null;
    case "pause":
      return state === "recording" && pauseSupported ? "paused" : null;
    case "resume":
      return state === "paused" && pauseSupported ? "recording" : null;
    case "stop":
    case "discard":
      return state === "inactive" ? null : "inactive";
    default:
      return null;
  }
}
