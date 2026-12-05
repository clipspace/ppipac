import type { FetchedMedia, ServerClient } from "../server-client.js";
import type { MediaKind, MediaRef } from "../types.js";
import type { ExtractedMediaInfo } from "./normalize.js";

export interface IncomingMediaUpload {
  buffer: Buffer;
  info: ExtractedMediaInfo;
  viewOnce: boolean;
}

/**
 * Convert WhatsApp's base64 waveform bytes into the server's peak list.
 *
 * WhatsApp sends raw amplitude bytes (Baileys generates them on the 0-100
 * scale, "like WhatsApp"); the server contract is `Vec<u32>` normalised to
 * 0-100, so values are clamped rather than rescaled. Returns `null` when there
 * is no waveform: the bridge never fabricates one.
 */
export function waveformPeaks(base64: string | null | undefined): number[] | null {
  if (base64 === null || base64 === undefined || base64.trim() === "") {
    return null;
  }
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) return null;
  return Array.from(bytes, (byte) => (byte > 100 ? 100 : byte));
}

/** Prefer a concrete response content type over the generic fallback. */
export function resolveMimeType(
  fallback: string,
  responseContentType: string | null | undefined,
): string {
  const contentType = responseContentType?.split(";")[0]?.trim();
  if (
    contentType !== undefined &&
    contentType !== "" &&
    contentType !== "application/octet-stream"
  ) {
    return contentType;
  }
  return fallback;
}

export async function uploadIncomingMedia(
  server: ServerClient,
  internalBaseUrl: string,
  userId: string,
  media: IncomingMediaUpload,
): Promise<MediaRef> {
  const peaks = waveformPeaks(media.info.waveform);
  const uploaded = await server.uploadMedia(internalBaseUrl, userId, {
    buffer: media.buffer,
    kind: media.info.kind,
    mimeType: media.info.mimeType,
    fileName: media.info.fileName,
    width: media.info.width,
    height: media.info.height,
    durationMs: media.info.durationMs,
    viewOnce: media.viewOnce,
    ...(media.info.voiceNote !== undefined
      ? { voiceNote: media.info.voiceNote }
      : {}),
    ...(peaks !== null ? { waveform: peaks } : {}),
  });
  // The server's MediaRef has no voice_note column and its legacy upload route
  // drops the waveform, so the bridge re-attaches what it already knows from
  // the wire message. The server ignores unknown media fields, and the mock
  // adapter reports the same shape.
  if (media.info.kind !== "audio") return uploaded;
  const missingWaveform =
    uploaded.waveform === undefined || uploaded.waveform === null;
  return {
    ...uploaded,
    ...(media.info.voiceNote !== undefined
      ? { voice_note: media.info.voiceNote }
      : {}),
    ...(missingWaveform && peaks !== null ? { waveform: peaks } : {}),
  };
}

/** Fetch bytes for an outgoing message and prefer the server's content type. */
export async function fetchOutgoingMedia(
  server: ServerClient,
  internalBaseUrl: string,
  userId: string,
  mediaId: string,
  fallbackMimeType: string,
): Promise<{ buffer: Buffer; mimeType: string; fetched: FetchedMedia }> {
  const fetched = await server.fetchMedia(internalBaseUrl, userId, mediaId);
  return {
    buffer: fetched.buffer,
    mimeType: resolveMimeType(fallbackMimeType, fetched.contentType),
    fetched,
  };
}

export function mediaKindFromMimeType(mimeType: string): MediaKind {
  const normalized = mimeType.toLowerCase();
  if (normalized.startsWith("image/")) return "image";
  if (normalized.startsWith("video/")) return "video";
  if (normalized.startsWith("audio/")) return "audio";
  return "document";
}
