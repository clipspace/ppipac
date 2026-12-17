/**
 * The staged-attachment upload state machine, kept pure so it can be tested
 * without a screen.
 *
 * A staged attachment starts `uploading` and settles into exactly one of
 * `done` or `failed`. Progress events after a terminal state are ignored: a
 * late XHR callback must not restart a finished ring.
 */

export type UploadPhase = "uploading" | "done" | "failed";

export interface UploadState {
  phase: UploadPhase;
  /** Fraction of the file the server has, 0..1. */
  progress: number;
  /** Why it failed, when it did. */
  error?: string;
}

/** The state a freshly staged attachment starts in. */
export const UPLOAD_START: UploadState = { phase: "uploading", progress: 0 };

export type UploadEvent =
  | { type: "progress"; percent: number }
  | { type: "done" }
  | { type: "failed"; error?: string };

/** Clamp to 0..1; anything non-finite becomes 0. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * The one transition table:
 *
 *   uploading --progress--> uploading (progress moves)
 *   uploading --done-----> done      (full ring)
 *   uploading --failed---> failed    (ring freezes where it stopped)
 *
 * `done` and `failed` are terminal; later events are no-ops.
 */
export function uploadReducer(
  state: UploadState,
  event: UploadEvent,
): UploadState {
  if (event.type === "progress") {
    if (state.phase !== "uploading") return state;
    return { phase: "uploading", progress: clamp01(event.percent / 100) };
  }
  if (event.type === "done") {
    return { phase: "done", progress: 1 };
  }
  return {
    phase: "failed",
    // Keep the last progress so the ring shows how far the bytes got.
    progress: clamp01(state.progress),
    ...(event.error ? { error: event.error } : {}),
  };
}

/**
 * What the ring paints: real progress while running, a full circle once the
 * upload is done, and the frozen value on failure (the badge says it failed;
 * the ring says where).
 */
export function ringFraction(state: UploadState): number {
  return state.phase === "done" ? 1 : clamp01(state.progress);
}

/** Whether this item still holds an upload slot open. */
export function isUploading(state: UploadState): boolean {
  return state.phase === "uploading";
}

/**
 * Whether a local picker URI can be shown as a thumbnail: only photos have
 * one. A document, an audio clip or a shared file keeps its glyph chip.
 */
export function isPreviewable(type: string | undefined): boolean {
  return Boolean(type && type.toLowerCase().startsWith("image/"));
}
