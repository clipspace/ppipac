/**
 * What the update ring shows, decided in one place.
 *
 * The updater used to map phase → ring props inline with nested ternaries, and
 * the mapping had holes: the ring was never told it was `indeterminate`, a
 * resume reset the fraction to zero before the real offset arrived, and an
 * unclamped `written` could print `41.0 / 40.0 MB`. Those are all decided here,
 * purely and testably, so the screen cannot drift from the maths and a value
 * that reaches the worklet is always finite and inside 0..1.
 */
import { bytesPair, downloadProgress, formatBytes } from "./update-progress";
import { pausedLine } from "./update-resume";

/** Every phase the update screen knows about, including the JS-bundle ones. */
export type RingPhase =
  | "prompt"
  | "downloading"
  | "paused"
  | "done"
  | "error"
  | "permission"
  | "ready";

/**
 * `indeterminate` means "bytes are arriving but nobody knows the total", so the
 * arc must spin instead of pretending 0 %. It is never used for a paused or
 * finished download: those have a real, frozen fraction.
 */
export type RingMode = "determinate" | "indeterminate";

export interface RingState {
  mode: RingMode;
  /** 0..1, always finite and clamped; 0 while `indeterminate`. */
  value: number;
  /** The loud line inside the ring (`46%`), or `null` when there is no honest number. */
  big: string | null;
  /** The quiet line under it (`18.0 / 40.0 MB · paused`). */
  small: string;
  /** True once a real total is known, i.e. `value` means something. */
  measurable: boolean;
}

/** `46%`, or `null` when the total is unknown. */
function percentLabel(measurable: boolean, fraction: number): string | null {
  return measurable ? `${Math.round(fraction * 100)}%` : null;
}

/**
 * The ring for one phase.
 *
 * `written` is clamped to `total` when the total is known: a resumed download
 * reports the whole file (`offset + appended`), and a pause can race the last
 * byte, so `written > total` is a real event and must not push the value past 1
 * or print more megabytes than the build has.
 */
export function ringState(
  phase: RingPhase,
  written: number,
  total: number,
): RingState {
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
  const safeWritten = Number.isFinite(written) ? Math.max(0, written) : 0;
  const progress = downloadProgress(
    safeTotal > 0 ? Math.min(safeWritten, safeTotal) : safeWritten,
    safeTotal,
  );
  const measurable = progress.measurable;
  const percent = percentLabel(measurable, progress.fraction);

  switch (phase) {
    case "ready":
    case "done":
      return {
        mode: "determinate",
        value: 1,
        big: "100%",
        small: "Download complete",
        measurable: true,
      };
    case "permission":
      return {
        mode: "determinate",
        value: 1,
        big: "100%",
        small: "Downloaded · permission needed",
        measurable: true,
      };
    case "prompt":
      // The version number is the caller's loud line; nothing has been measured.
      return {
        mode: "determinate",
        value: 0,
        big: null,
        small: "Ready to download",
        measurable,
      };
    case "error":
      // Frozen where it stopped, so a failed attempt does not look like 0 %.
      return {
        mode: "determinate",
        value: progress.fraction,
        big: percent,
        small: "Stopped",
        measurable,
      };
    case "paused":
      // A pause keeps the real fraction; only the caption changes.
      return {
        mode: "determinate",
        value: progress.fraction,
        big: percent,
        small: pausedLine(progress),
        measurable,
      };
    case "downloading":
    default:
      if (!measurable) {
        // Bytes without a Content-Length: the only honest thing is a spinner.
        return {
          mode: "indeterminate",
          value: 0,
          big: null,
          small:
            progress.written > 0
              ? formatBytes(progress.written)
              : "Starting…",
          measurable: false,
        };
      }
      return {
        mode: "determinate",
        value: progress.fraction,
        big: percent,
        small: bytesPair(progress),
        measurable: true,
      };
  }
}
