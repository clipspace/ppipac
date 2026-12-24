import { BadRequestError } from "../errors.js";
import type { MediaKind } from "../types.js";
import type { IncomingAttachment } from "./normalize.js";

export interface DownloadedAttachment {
  buffer: Buffer;
  contentType: string;
  kind: MediaKind;
  fileName: string | null;
}

export interface DownloadOptions {
  timeoutMs: number;
  maxBytes: number;
  /** Hostname suffixes Meta is allowed to serve attachments from. */
  allowedHosts: readonly string[];
  fetchImpl?: typeof fetch;
}

function hostIsAllowed(
  hostname: string,
  allowedHosts: readonly string[],
): boolean {
  const host = hostname.toLowerCase();
  return allowedHosts.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

export function mediaKindForAttachment(type: string): MediaKind {
  switch (type) {
    case "image":
    case "story_mention":
    case "sticker":
      return "image";
    case "video":
    case "reel":
    case "ig_reel":
      return "video";
    case "audio":
    case "voice":
      // Server media kinds are upload kinds; voice notes are audio with the
      // voice_note flag.
      return "audio";
    default:
      return "document";
  }
}

function defaultMimeType(kind: MediaKind): string {
  switch (kind) {
    case "image":
      return "image/jpeg";
    case "video":
      return "video/mp4";
    case "audio":
    case "voice":
      return "audio/mpeg";
    case "sticker":
      return "image/webp";
    case "document":
      return "application/octet-stream";
  }
}

/** Audio MIME types the ppipac server accepts for an audio upload kind. */
const SERVER_AUDIO_MIME_TYPES = new Set([
  "audio/mpeg",
  "audio/ogg",
  "audio/opus",
  "audio/wav",
  "audio/webm",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
]);

/**
 * Detect the real container from the first bytes. Meta/Instagram CDNs lie
 * about `Content-Type` on voice notes (often `video/mp4` or
 * `application/octet-stream`), and the server derives the media kind from the
 * declared MIME, rejecting `kind=audio` with a mismatching MIME.
 */
export function sniffAudioMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString("ascii") === "OggS") {
    return "audio/ogg";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return "audio/wav";
  }
  if (
    buffer.length >= 3 &&
    buffer.subarray(0, 3).toString("ascii") === "ID3"
  ) {
    return "audio/mpeg";
  }
  // MPEG audio frame sync (MP3 / ADTS AAC): 11 set bits at the start.
  if (
    buffer.length >= 2 &&
    buffer[0] === 0xff &&
    ((buffer[1] ?? 0) & 0xe0) === 0xe0
  ) {
    return "audio/mpeg";
  }
  // ISO BMFF container (m4a / mp4); for an audio upload kind this is audio/mp4.
  if (
    buffer.length >= 8 &&
    buffer.subarray(4, 8).toString("ascii").toLowerCase() === "ftyp"
  ) {
    return "audio/mp4";
  }
  // EBML magic shared by WebM audio and video; the upload kind disambiguates.
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return "audio/webm";
  }
  return null;
}

/**
 * Download an incoming Meta attachment immediately. Meta CDN URLs expire, and
 * disappearing/view-once media must be archived before it is removed.
 */
export async function downloadIncomingAttachment(
  attachment: IncomingAttachment,
  options: DownloadOptions,
): Promise<DownloadedAttachment> {
  let url: URL;
  try {
    url = new URL(attachment.url);
  } catch {
    throw new BadRequestError("invalid Meta attachment URL");
  }
  if (url.protocol !== "https:") {
    throw new BadRequestError("Meta attachment URL must use https");
  }
  if (!hostIsAllowed(url.hostname, options.allowedHosts)) {
    throw new BadRequestError("Meta attachment host is not allowed");
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch {
    throw new BadRequestError("failed to download Meta attachment");
  }
  if (!response.ok) {
    throw new BadRequestError("Meta attachment download was rejected");
  }

  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > options.maxBytes) {
    throw new BadRequestError("Meta attachment is too large");
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new BadRequestError("failed to read Meta attachment");
  }
  if (buffer.byteLength > options.maxBytes) {
    throw new BadRequestError("Meta attachment is too large");
  }

  const kind = mediaKindForAttachment(attachment.type);
  const declaredHeader = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  const declaredAttachment =
    attachment.mime_type?.split(";")[0]?.trim().toLowerCase() || undefined;
  let contentType =
    declaredHeader || declaredAttachment || defaultMimeType(kind);

  if (kind === "audio") {
    const sniffed = sniffAudioMimeType(buffer);
    if (sniffed !== null) {
      contentType = sniffed;
    } else if (!SERVER_AUDIO_MIME_TYPES.has(contentType)) {
      // Never forward a non-audio CDN header for an audio upload: the server
      // derives the media kind from the MIME and rejects a kind mismatch.
      contentType = defaultMimeType("audio");
    }
  }

  return {
    buffer,
    contentType,
    kind,
    fileName: attachment.file_name,
  };
}
