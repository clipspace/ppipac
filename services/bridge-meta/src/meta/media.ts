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
  const contentType =
    response.headers.get("content-type")?.split(";")[0]?.trim() ||
    attachment.mime_type ||
    defaultMimeType(kind);

  return {
    buffer,
    contentType,
    kind,
    fileName: attachment.file_name,
  };
}
