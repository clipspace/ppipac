import { getContentType } from "baileys";

import { MediaUploadError } from "../errors.js";
import { normalizeContent } from "./normalize.js";

/**
 * Why one media archive attempt failed.
 *
 * Every reason is logged and counted: a media message that never reaches the
 * disk is a visibly empty bubble in the app, so it must never disappear
 * silently into a `catch`.
 */
export type MediaFailureReason =
  /** The stanza carries no `mediaKey`, so nothing can be decrypted. */
  | "no_media_key"
  /** `url` and `directPath` are both empty; only the phone can supply one. */
  | "no_media_url"
  /** The media host answered with an error (expired or purged media). */
  | "fetch_failed"
  /** Downloaded fine, but the ppipac server refused the upload. */
  | "upload_failed"
  /** Bytes arrived but did not decrypt (MAC mismatch, wrong HKDF info). */
  | "unreadable"
  /** The stanza is not a media message at all. */
  | "not_media"
  | "unknown";

export interface MediaFailure {
  reason: MediaFailureReason;
  /** HTTP status from the media host, when the failure came from a fetch. */
  status: number | null;
  /** Whether asking the phone for a fresh URL can plausibly fix this. */
  retriable: boolean;
  detail: string;
}

/**
 * Statuses WhatsApp returns when a signed media URL is no longer usable.
 * Baileys only retries 404/410 by itself; expired links are also served as
 * 403, which used to be a hard failure here.
 */
const STALE_URL_STATUSES: readonly number[] = [403, 404, 410];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Status of a Boom error, or of a plain HTTP error carrying `status`/`statusCode`. */
export function mediaFailureStatus(error: unknown): number | null {
  if (!isRecord(error)) return null;
  for (const key of ["status", "statusCode"] as const) {
    const value = error[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  if (isRecord(error["output"])) {
    const value = error["output"]["statusCode"];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (isRecord(error) && typeof error["message"] === "string") {
    return error["message"];
  }
  return String(error);
}

/**
 * Map a thrown download error onto a reason. Baileys raises untyped Booms, so
 * the message text is the only stable discriminator.
 */
export function classifyMediaFailure(error: unknown): MediaFailure {
  if (error instanceof MediaUploadError) {
    // The file downloaded and decrypted; only the archive step failed. The
    // real status is the only thing that tells "too large" from "vault locked".
    return {
      reason: "upload_failed",
      status: error.status,
      retriable: error.status === 423 || error.status >= 500,
      detail: error.reason,
    };
  }
  const status = mediaFailureStatus(error);
  const message = errorMessage(error);
  const make = (
    reason: MediaFailureReason,
    retriable: boolean,
  ): MediaFailure => ({ reason, status, retriable, detail: message });

  if (status !== null && status >= 400) {
    return make("fetch_failed", STALE_URL_STATUSES.includes(status));
  }
  if (/No valid media URL or directPath/i.test(message)) {
    // No URL at all, but the stanza's mediaKey still lets the phone re-encrypt
    // and re-upload the file, so this is not final.
    return make("no_media_url", true);
  }
  if (/Failed to fetch stream|Failed to fetch/i.test(message)) {
    return make("fetch_failed", true);
  }
  if (/not a media message|No message present/i.test(message)) {
    return make("not_media", false);
  }
  if (/mediaKey|Cannot derive/i.test(message)) {
    return make("no_media_key", false);
  }
  if (/mac|decrypt|Bad MAC|invalid/i.test(message)) {
    return make("unreadable", false);
  }
  return make("unknown", false);
}

/** Whether a failure is worth one fresh-URL request to the phone. */
export function isRetriableMediaFailure(failure: MediaFailure): boolean {
  if (failure.reason === "no_media_url") return true;
  if (failure.reason === "upload_failed") return failure.retriable;
  return failure.reason === "fetch_failed" && failure.status === 403;
}

/**
 * A download failure with its classified reason attached, so the message
 * handler can log and count the exact cause instead of re-parsing a Boom.
 */
export class MediaFailureError extends Error {
  constructor(readonly failure: MediaFailure) {
    super(failure.detail);
    this.name = "MediaFailureError";
  }
}

export interface MediaSourceInfo {
  /** Baileys content type, for example `imageMessage`. */
  contentType: string | null;
  mediaKey: Uint8Array | null;
  hasUrl: boolean;
  hasDirectPath: boolean;
}

/**
 * What the stanza itself can offer a download. `hasUrl`/`hasDirectPath` false
 * with a present `mediaKey` is the common history-sync case: the bytes are
 * still on the phone, the link is not in the message.
 */
export function mediaSource(content: unknown): MediaSourceInfo {
  const normalized = normalizeContent(content);
  const contentType = normalized === undefined ? undefined : getContentType(normalized);
  const empty: MediaSourceInfo = {
    contentType: contentType ?? null,
    mediaKey: null,
    hasUrl: false,
    hasDirectPath: false,
  };
  if (normalized === undefined || contentType === undefined) return empty;
  const inner = normalized[contentType];
  if (!isRecord(inner)) return empty;

  const rawKey = inner["mediaKey"];
  const mediaKey =
    rawKey instanceof Uint8Array
      ? rawKey
      : rawKey instanceof ArrayBuffer
        ? new Uint8Array(rawKey)
        : null;
  const url = inner["url"];
  const directPath = inner["directPath"];
  return {
    contentType,
    mediaKey,
    hasUrl: typeof url === "string" && url.length > 0,
    hasDirectPath: typeof directPath === "string" && directPath.length > 0,
  };
}

/** Human-readable one-liner for the log and the aggregate counter. */
export function describeMediaFailure(failure: MediaFailure): string {
  return failure.status === null
    ? failure.reason
    : `${failure.reason}(${failure.status})`;
}
