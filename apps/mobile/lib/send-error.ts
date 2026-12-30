/**
 * Copy for a failed send. The server stores `raw_metadata.send_error` with
 * `{ code, message, at }`; the message can come from a bridge or provider and
 * must never be rendered verbatim. Only fixed, app-authored sentences mapped
 * from the code (and a few broad patterns that classify a known failure
 * without quoting it) reach the UI.
 */

import { translateCurrent, type TranslationKey } from "./i18n/locales";
import { orderOutboxEntries, type OutboxEntry } from "./outbox";
import type { BetaMessage } from "./types";

export type SendErrorDetailKey =
  | "message.sendError.format"
  | "message.sendError.upload"
  | "message.sendError.tooLarge"
  | "message.sendError.unsupported"
  | "message.sendError.bridgeDown"
  | "message.sendError.rateLimited"
  | "message.sendError.session"
  | "message.sendError.network"
  | "message.sendError.unconfirmed"
  | "message.sendError.pending"
  | "message.sendError.generic"
  | "offline.outboxMediaMissing";

export interface SendErrorInfo {
  /** Normalized lowercase code, when the server supplied one. */
  code: string | null;
  /** Server timestamp of the failure, when present. */
  at: string | null;
  detailKey: SendErrorDetailKey;
}

const MEDIA_PATTERN =
  /(jpeg|jpg|png|webp|gif|heic|mp4|quicktime|webm|mpeg|photo upload|video upload|media type|voice note|sticker|attachment|image\/|video\/|audio\/)/i;
const UPLOAD_PATTERN = /(upload|transfer|fetch media|download media|empty file)/i;
const TOO_LARGE_PATTERN = /(too large|entity.{0,12}large|exceeds|size limit|payload)/i;
/**
 * Provider/bridge errors for an account whose session is gone. The bridge
 * wraps these as e.g. `404 not_found: Meta account session is not active`;
 * classify them as a reconnect problem without quoting the provider text.
 */
const SESSION_PATTERN =
  /(session[^.\n]{0,40}(not active|inactive|expired|revoked|invalid|closed|disconnected)|account[^.\n]{0,30}(session[^.\n]{0,20}(not active|inactive|expired)|not active|inactive|disconnected)|meta account session|(not|isn'?t) (connected|logged[ -]?in|active)|logged out|disconnected|bridge (is )?disconnected|session not found)/i;

const RATE_LIMIT_CODES = new Set([
  "rate_limited",
  "rate_limit",
  "too_many_requests",
  "throttled",
  "http_429",
]);
const BRIDGE_DOWN_CODES = new Set([
  "bridge_unavailable",
  "bridge_config",
  "http_502",
  "http_503",
  "http_504",
]);
const NETWORK_CODES = new Set(["timeout", "network_error", "offline", "econnrefused"]);
const SESSION_CODES = new Set([
  "unauthorized",
  "forbidden",
  "not_connected",
  "session_expired",
  "session_inactive",
  "session_not_active",
  "not_logged_in",
  "logged_out",
  "disconnected",
  "bridge_disconnected",
  "auth_expired",
  "http_401",
  "http_403",
]);
const TOO_LARGE_CODES = new Set([
  "file_too_large",
  "media_too_large",
  "payload_too_large",
  "http_413",
]);
const UPLOAD_CODES = new Set([
  "media_upload_failed",
  "upload_failed",
  "media_fetch_failed",
  "media_download_failed",
  "download_failed",
]);

function classifySendError(
  code: string | null,
  rawMessage: string | null,
): SendErrorDetailKey {
  const message = rawMessage ?? "";
  if (code === "pending") return "message.sendError.pending";
  if (code === "unconfirmed") return "message.sendError.unconfirmed";
  if (code === "outbox_media_missing") return "offline.outboxMediaMissing";
  if (code && RATE_LIMIT_CODES.has(code)) return "message.sendError.rateLimited";
  if (code && BRIDGE_DOWN_CODES.has(code)) return "message.sendError.bridgeDown";
  if (code && NETWORK_CODES.has(code)) return "message.sendError.network";
  if (code && SESSION_CODES.has(code)) return "message.sendError.session";
  if (code && TOO_LARGE_CODES.has(code)) return "message.sendError.tooLarge";
  if (message !== "" && SESSION_PATTERN.test(message)) {
    return "message.sendError.session";
  }
  if (tooLargePattern(message)) return "message.sendError.tooLarge";
  if (code && UPLOAD_CODES.has(code)) return "message.sendError.upload";
  if (MEDIA_PATTERN.test(message)) return "message.sendError.format";
  if (uploadPattern(message)) return "message.sendError.upload";
  if (code === "unsupported_capability") return "message.sendError.unsupported";
  if (code && code.startsWith("http_5")) return "message.sendError.bridgeDown";
  return "message.sendError.generic";
}

function tooLargePattern(message: string): boolean {
  return message !== "" && TOO_LARGE_PATTERN.test(message);
}

function uploadPattern(message: string): boolean {
  return message !== "" && UPLOAD_PATTERN.test(message);
}

/** Parse `raw_metadata.send_error` and pick a safe localized detail key. */
export function parseSendError(rawMetadata: unknown): SendErrorInfo | null {
  if (!rawMetadata || typeof rawMetadata !== "object" || Array.isArray(rawMetadata)) {
    return null;
  }
  const rawError = (rawMetadata as Record<string, unknown>).send_error;
  if (!rawError || typeof rawError !== "object" || Array.isArray(rawError)) {
    return null;
  }
  const record = rawError as Record<string, unknown>;
  const code =
    typeof record.code === "string" && record.code.trim() !== ""
      ? record.code.trim().toLowerCase()
      : null;
  const message =
    typeof record.message === "string" && record.message.trim() !== ""
      ? record.message
      : null;
  const at =
    typeof record.at === "string" && record.at.trim() !== ""
      ? record.at
      : null;
  return { code, at, detailKey: classifySendError(code, message) };
}

/**
 * Concise localized detail line for a failed message bubble, or null when the
 * message is not failed. A failed bubble with no recorded `send_error` still
 * gets the generic explanation instead of pretending the server said more.
 */
export function sendErrorDetail(
  message: Pick<BetaMessage, "raw_metadata" | "status">,
): string | null {
  if (message.status !== "failed") return null;
  const info = parseSendError(message.raw_metadata);
  return translateCurrent(info?.detailKey ?? "message.sendError.generic");
}

/**
 * Why the oldest waiting message did not get through on its last attempt, so
 * the queue banner can say what "Send now" ran into and in which chat.
 */
export function outboxWaitReason(
  entries: readonly OutboxEntry[],
): { chatId: string; detailKey: SendErrorDetailKey } | null {
  const entry = orderOutboxEntries(entries).find(
    (item) =>
      item.attempts > 0 &&
      item.last_error !== undefined &&
      // A pending-acceptance probe is normal in-flight retry accounting; it
      // must never surface "Waiting for delivery confirmation." in the UI.
      item.last_error_code !== "pending" &&
      (item.status === "queued" ||
        item.status === "uploading" ||
        item.status === "sending"),
  );
  if (!entry) return null;
  return {
    chatId: entry.chat_id,
    detailKey: classifySendError(
      entry.last_error_code ?? null,
      entry.last_error ?? null,
    ),
  };
}

/** Exposed for callers that only have a persisted failure row. */
export function sendErrorTranslationKey(
  message: Pick<BetaMessage, "raw_metadata" | "status">,
): TranslationKey | null {
  if (message.status !== "failed") return null;
  return parseSendError(message.raw_metadata)?.detailKey ?? "message.sendError.generic";
}
