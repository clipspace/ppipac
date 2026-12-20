/**
 * Multipart fields that accompany a media upload. Kept pure so the voice-note
 * and view-once flags are testable without XMLHttpRequest or FormData.
 */
export interface UploadFieldOptions {
  kind?: string;
  viewOnce?: boolean;
  voiceNote?: boolean;
}

export function uploadFormFields(
  options: UploadFieldOptions,
): Array<[name: string, value: string]> {
  const fields: Array<[string, string]> = [];
  if (options.kind) fields.push(["kind", options.kind]);
  if (options.viewOnce) fields.push(["view_once", "true"]);
  if (options.voiceNote) fields.push(["voice_note", "true"]);
  return fields;
}
