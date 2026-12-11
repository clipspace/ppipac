/**
 * Progress maths for the in-app updater, kept pure so it can be tested without
 * Expo's filesystem or UI.
 */

export interface DownloadProgress {
  /** 0..1, or 0 while the server has not sent a Content-Length. */
  fraction: number;
  percent: number;
  /** True once a real total is known and the bar can be determinate. */
  measurable: boolean;
  written: number;
  total: number;
}

export function downloadProgress(written: number, total: number): DownloadProgress {
  const safeWritten = Number.isFinite(written) ? Math.max(0, written) : 0;
  const measurable = Number.isFinite(total) && total > 0;
  const fraction = measurable ? Math.min(1, safeWritten / total) : 0;
  return {
    fraction,
    percent: Math.round(fraction * 100),
    measurable,
    written: safeWritten,
    total: measurable ? total : 0,
  };
}

/** `116 MB` or `850 kB`; enough precision for a progress line. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}

export function progressLine(progress: DownloadProgress): string {
  if (!progress.measurable) return "Downloading…";
  return `${progress.percent}% · ${formatBytes(progress.written)} of ${formatBytes(progress.total)}`;
}

/**
 * `15.4 / 48.0 MB`, the quiet line under the big percentage. One decimal on
 * both sides keeps the number from jumping as it grows, and it matches how the
 * store-style updaters print it.
 */
export function bytesPair(progress: DownloadProgress): string {
  if (!progress.measurable) return formatBytes(progress.written);
  const mb = (bytes: number) => (Math.max(0, bytes) / (1024 * 1024)).toFixed(1);
  return `${mb(progress.written)} / ${mb(progress.total)} MB`;
}
