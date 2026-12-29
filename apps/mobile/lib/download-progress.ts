/**
 * Pure progress mapping for media downloads.
 *
 * `downloadMedia` reports a 0..1 fraction when the transfer exposes a total
 * (`Content-Length` / `totalBytesExpectedToWrite`); before the first byte or
 * when the total is unknown it reports nothing/zero. The bubble turns that
 * into a clamped determinate bar with a percent label, or an indeterminate
 * slim bar while the total is unavailable.
 */

export interface DownloadProgressView {
  /** 0..1 fraction for `ProgressBar`. */
  value: number;
  /** 0..100 rounded percent for the label and accessibility value. */
  percent: number;
  /** True while no trustworthy fraction is available yet. */
  indeterminate: boolean;
}

/** Clamp any incoming fraction to a finite 0..1 value. */
export function clampDownloadProgress(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Map a download fraction to the bar/percent/indeterminate state. */
export function mapDownloadProgress(
  fraction: number | null | undefined,
): DownloadProgressView {
  const finite = typeof fraction === "number" && Number.isFinite(fraction);
  if (!finite) return { value: 0, percent: 0, indeterminate: true };
  const value = clampDownloadProgress(fraction);
  if (value <= 0) return { value: 0, percent: 0, indeterminate: true };
  if (value >= 1) return { value: 1, percent: 100, indeterminate: false };
  return {
    value,
    percent: Math.round(value * 100),
    indeterminate: false,
  };
}

/**
 * Stable key for throttling re-renders: progress callbacks can fire many times
 * per second, but the UI only changes when the rounded percent or the
 * indeterminate state changes.
 */
export function progressEmissionKey(
  fraction: number | null | undefined,
): string {
  const view = mapDownloadProgress(fraction);
  return view.indeterminate ? "indeterminate" : String(view.percent);
}

/** Whether a progress callback should update component state. */
export function shouldEmitDownloadProgress(
  previousKey: string | null | undefined,
  fraction: number | null | undefined,
): boolean {
  return progressEmissionKey(fraction) !== (previousKey ?? null);
}
