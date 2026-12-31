import { normalizeWaveformPeaks } from "./recording";

/**
 * Multipart fields that accompany a media upload. Kept pure so the voice-note
 * and view-once flags are testable without XMLHttpRequest or FormData.
 */
export interface UploadFieldOptions {
  kind?: string;
  viewOnce?: boolean;
  voiceNote?: boolean;
  width?: number;
  height?: number;
  /** Milliseconds; sent as `duration_ms`. */
  durationMs?: number;
  /** Voice-note peaks normalized 0..100; sent as JSON `waveform`. */
  waveform?: readonly number[] | null;
}

export function uploadFormFields(
  options: UploadFieldOptions,
): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  if (options.kind) fields.push(["kind", options.kind]);
  if (options.viewOnce) fields.push(["view_once", "true"]);
  if (options.voiceNote) fields.push(["voice_note", "true"]);
  if (options.width !== undefined && Number.isFinite(options.width)) {
    fields.push(["width", String(Math.max(0, Math.round(options.width)))]);
  }
  if (options.height !== undefined && Number.isFinite(options.height)) {
    fields.push(["height", String(Math.max(0, Math.round(options.height)))]);
  }
  if (options.durationMs !== undefined && Number.isFinite(options.durationMs)) {
    fields.push([
      "duration_ms",
      String(Math.max(0, Math.round(options.durationMs))),
    ]);
  }
  if (options.waveform) {
    const waveform = normalizeWaveformPeaks(options.waveform, 64);
    if (waveform.length > 0) {
      fields.push(["waveform", JSON.stringify(waveform)]);
    }
  }
  return fields;
}
