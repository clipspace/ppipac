/**
 * Pure recording helpers shared by the composer's live waveform, the voice
 * upload fields, and the voice-note bubble.
 *
 * Metering comes from `expo-audio` as dBFS (about -160 for silence, 0 for full
 * scale on both iOS and Android). The UI wants 0..1 levels, a smoothed meter,
 * a rolling bar history, a whole-clip waveform serialized as 0..100 integers,
 * and a pause-aware clock. Nothing here touches React or native modules, so
 * the tricky parts are unit-testable.
 */

/** Longest voice note the composer records before auto-stopping. */
export const RECORDING_MAX_MS = 60_000;
/** Shortest take that is allowed to be staged instead of discarded. */
export const RECORDING_MIN_MS = 700;
/** Remaining time at which the recorder gives a haptic warning. */
export const RECORDING_WARN_MS = 5_000;
/** Polling/sampling cadence for metering and the on-screen clock (~10 Hz). */
export const RECORDING_SAMPLE_INTERVAL_MS = 100;
/** Number of bars in the live recording waveform. */
export const RECORDING_BARS = 32;
/** Server waveform field cap: peaks normalized to 0..100 integers. */
export const RECORDING_MAX_PEAKS = 64;
/** 60 s at 100 ms plus a little slack before the ring starts dropping old ones. */
export const RECORDING_MAX_SAMPLES = 700;

/** Metering floor: quiet room / silence maps to 0. */
export const METER_FLOOR_DBFS = -55;
/** Metering ceiling: full scale maps to 1. */
export const METER_CEIL_DBFS = 0;
/** Fast attack so speech appears immediately. */
export const METER_ATTACK = 0.6;
/** Slow decay so the waveform breathes out instead of flickering. */
export const METER_DECAY = 0.15;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Convert dBFS metering to a 0..1 level; missing/invalid input is silence. */
export function dbfsToLevel(
  dbfs: number | null | undefined,
  floorDb: number = METER_FLOOR_DBFS,
  ceilingDb: number = METER_CEIL_DBFS,
): number {
  if (dbfs === null || dbfs === undefined) return 0;
  if (typeof dbfs !== "number" || !Number.isFinite(dbfs)) return 0;
  const span = ceilingDb - floorDb;
  if (!(span > 0)) return 0;
  return clamp01((dbfs - floorDb) / span);
}

/**
 * One-pole smoothing with a fast attack and a slow decay. `previous` and
 * `next` are 0..1 levels; the result stays in range.
 */
export function smoothMeterLevel(
  previous: number,
  next: number,
  attack: number = METER_ATTACK,
  decay: number = METER_DECAY,
): number {
  const from = clamp01(previous);
  const to = clamp01(next);
  const factor = clamp01(to >= from ? attack : decay);
  return clamp01(from + (to - from) * factor);
}

/** Append one level sample to the clip history, keeping the ring bounded. */
export function appendMeterSample(
  samples: readonly number[],
  level: number,
  maxSamples: number = RECORDING_MAX_SAMPLES,
): number[] {
  const limit = Math.max(1, Math.floor(maxSamples));
  const next = [...samples, clamp01(level)];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** The newest bars shown in the live recording indicator. */
export function latestMeterBars(
  samples: readonly number[],
  count: number = RECORDING_BARS,
): number[] {
  const limit = Math.max(1, Math.floor(count));
  return samples.slice(-limit).map(clamp01);
}

/**
 * Max-pool `values` down to at most `maxPeaks` buckets. Values keep their
 * scale (0..1 or 0..100); peaks stay visible instead of averaging away.
 */
export function downsamplePeaks(
  values: readonly number[],
  maxPeaks: number,
): number[] {
  const limit = Math.max(1, Math.floor(maxPeaks));
  if (values.length <= limit) return values.map((value) => value);
  const out: number[] = [];
  for (let index = 0; index < limit; index += 1) {
    const start = Math.floor((index * values.length) / limit);
    const end = Math.max(
      start + 1,
      Math.floor(((index + 1) * values.length) / limit),
    );
    let peak = 0;
    for (let at = start; at < Math.min(end, values.length); at += 1) {
      const value = values[at] ?? 0;
      if (Number.isFinite(value) && value > peak) peak = value;
    }
    out.push(peak);
  }
  return out;
}

/**
 * Turn normalized 0..1 recording samples into server peaks (0..100 integers,
 * max 64) for the multipart `waveform` field.
 */
export function serializeRecordingWaveform(
  samples: readonly number[],
  maxPeaks: number = RECORDING_MAX_PEAKS,
): number[] {
  if (samples.length === 0) return [];
  return downsamplePeaks(
    samples.map((sample) => clamp01(sample)),
    maxPeaks,
  ).map((peak) => clamp(Math.round(peak * 100), 0, 100));
}

/**
 * Validate already-normalized 0..100 peaks (server or upload input), clamping
 * out-of-range values and optionally max-pooling down to `maxPeaks`.
 */
export function normalizeWaveformPeaks(
  peaks: unknown,
  maxPeaks?: number,
): number[] {
  if (!Array.isArray(peaks)) return [];
  const cleaned: number[] = [];
  for (const value of peaks) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    cleaned.push(clamp(Math.round(value), 0, 100));
  }
  if (cleaned.length === 0) return [];
  if (maxPeaks === undefined) return cleaned;
  return downsamplePeaks(cleaned, maxPeaks).map((value) =>
    clamp(Math.round(value), 0, 100),
  );
}

/** Stable compact signature for a waveform, useful for cache keys/dedupe. */
export function waveformSignature(peaks: readonly number[]): string {
  return peaks.map((peak) => clamp(Math.round(peak), 0, 100)).join("-");
}

/**
 * Turn real server peaks into 0..1 bar heights. Returns null when the media
 * has no usable waveform so callers can keep the deterministic fallback.
 */
export function waveformPeaksToBars(
  peaks: readonly number[] | null | undefined,
  count: number,
): number[] | null {
  if (!Array.isArray(peaks) || peaks.length === 0) return null;
  const normalized = normalizeWaveformPeaks(peaks);
  if (normalized.length === 0) return null;
  const bars = downsamplePeaks(
    normalized.map((peak) => peak / 100),
    Math.max(1, Math.floor(count)),
  );
  return bars.map((height) => Math.max(0.08, clamp01(height)));
}

/**
 * Pause-aware recorder clock. `startedAt` is null while paused/stopped;
 * `elapsedMs` is the completed recorded time before the current segment.
 * Time spent paused is never counted.
 */
export interface RecordingClock {
  elapsedMs: number;
  startedAt: number | null;
}

export function createRecordingClock(now: number): RecordingClock {
  return { elapsedMs: 0, startedAt: now };
}

/** Total recorded time, excluding pauses, capped at `maxMs`. */
export function elapsedRecordingMs(
  clock: RecordingClock,
  now: number,
  maxMs: number = RECORDING_MAX_MS,
): number {
  const base = Number.isFinite(clock.elapsedMs)
    ? Math.max(0, clock.elapsedMs)
    : 0;
  const active =
    clock.startedAt === null ? 0 : Math.max(0, now - clock.startedAt);
  return Math.min(Math.max(0, maxMs), base + active);
}

export function pauseRecordingClock(
  clock: RecordingClock,
  now: number,
  maxMs: number = RECORDING_MAX_MS,
): RecordingClock {
  if (clock.startedAt === null) return clock;
  return { elapsedMs: elapsedRecordingMs(clock, now, maxMs), startedAt: null };
}

export function resumeRecordingClock(
  clock: RecordingClock,
  now: number,
  maxMs: number = RECORDING_MAX_MS,
): RecordingClock {
  if (clock.startedAt !== null) return clock;
  return {
    elapsedMs: Math.min(Math.max(0, maxMs), Math.max(0, clock.elapsedMs)),
    startedAt: now,
  };
}

export function recordingRemainingMs(
  elapsedMs: number,
  maxMs: number = RECORDING_MAX_MS,
): number {
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return Math.max(0, maxMs - elapsed);
}

export function recordingProgress(
  elapsedMs: number,
  maxMs: number = RECORDING_MAX_MS,
): number {
  if (!(maxMs > 0)) return 0;
  return clamp01((Number.isFinite(elapsedMs) ? elapsedMs : 0) / maxMs);
}

export function isRecordingLongEnough(
  elapsedMs: number,
  minMs: number = RECORDING_MIN_MS,
): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= minMs;
}

/** Warn once in the last ~5 seconds (not at/after the hard stop). */
export function shouldWarnRecordingLimit(
  elapsedMs: number,
  maxMs: number = RECORDING_MAX_MS,
  warnMs: number = RECORDING_WARN_MS,
): boolean {
  const remaining = recordingRemainingMs(elapsedMs, maxMs);
  return remaining > 0 && remaining <= warnMs;
}

export function shouldAutoStopRecording(
  elapsedMs: number,
  maxMs: number = RECORDING_MAX_MS,
): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= maxMs;
}

/** `m:ss` for the elapsed clock, flooring partial seconds like a timer. */
export function formatRecordingElapsed(ms: number): string {
  const totalSeconds = Math.floor(
    (Number.isFinite(ms) ? Math.max(0, ms) : 0) / 1000,
  );
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** `m:ss` remaining, rounding partial seconds up so `0:00` waits for the end. */
export function formatRecordingRemaining(
  elapsedMs: number,
  maxMs: number = RECORDING_MAX_MS,
): string {
  const totalSeconds = Math.ceil(
    recordingRemainingMs(elapsedMs, maxMs) / 1000,
  );
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export interface RecordingCountdown {
  elapsed: string;
  remaining: string;
  remainingMs: number;
  progress: number;
}

export function recordingCountdown(
  elapsedMs: number,
  maxMs: number = RECORDING_MAX_MS,
): RecordingCountdown {
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return {
    elapsed: formatRecordingElapsed(elapsed),
    remaining: formatRecordingRemaining(elapsed, maxMs),
    remainingMs: recordingRemainingMs(elapsed, maxMs),
    progress: recordingProgress(elapsed, maxMs),
  };
}

/** Convert a tap on the playback waveform into a seek position in seconds. */
export function seekSecondsFromTap(
  locationX: number,
  width: number,
  durationSeconds: number,
): number {
  if (
    !Number.isFinite(locationX) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    return 0;
  }
  const ratio = clamp01(locationX / width);
  return Math.min(durationSeconds, ratio * durationSeconds);
}
