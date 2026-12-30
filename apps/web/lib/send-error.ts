import type { Message } from "@ppipac/contracts";
import type { TranslationKey } from "@/lib/i18n/locales";

/**
 * Safe copy for a failed send. The server stores `raw_metadata.send_error`
 * with `{ code, message, at }`; provider text is never rendered verbatim,
 * only fixed app-authored sentences mapped from the code/pattern.
 */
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
  code: string | null;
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
const NETWORK_CODES = new Set([
  "timeout",
  "network_error",
  "offline",
  "econnrefused",
]);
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
  "media_storage_failed",
  "media_missing",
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
  if (message !== "" && TOO_LARGE_PATTERN.test(message)) {
    return "message.sendError.tooLarge";
  }
  if (code && UPLOAD_CODES.has(code)) return "message.sendError.upload";
  if (MEDIA_PATTERN.test(message)) return "message.sendError.format";
  if (message !== "" && UPLOAD_PATTERN.test(message)) {
    return "message.sendError.upload";
  }
  if (code === "unsupported_capability") return "message.sendError.unsupported";
  if (code && code.startsWith("http_5")) return "message.sendError.bridgeDown";
  return "message.sendError.generic";
}

/** Parse `raw_metadata.send_error` and choose a safe localized detail key. */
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

/** Key for a failed message's safe detail line, or null when not failed. */
export function sendErrorTranslationKey(
  message: Pick<Message, "raw_metadata" | "status">,
): TranslationKey | null {
  if (message.status !== "failed") return null;
  return parseSendError(message.raw_metadata)?.detailKey ?? "message.sendError.generic";
}
