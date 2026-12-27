import type { TranslationKey } from "./i18n/locales";
import type { BetaMessage } from "./types";

/**
 * Call states the bridges map onto a call message. WhatsApp uses the terminal
 * `missed`/`declined`/`answered` states; Instagram emits `started`/`ended`
 * for its video-call log events (alongside the shared states).
 */
export type CallStatus =
  | "started"
  | "ended"
  | "missed"
  | "declined"
  | "answered";

const CALL_STATUSES: ReadonlySet<string> = new Set<CallStatus>([
  "started",
  "ended",
  "missed",
  "declined",
  "answered",
]);

/** What a `kind: "call"` message carries in `raw_metadata`. */
export interface CallMessageInfo {
  callId: string | null;
  status: CallStatus;
  isVideo: boolean;
  isGroup: boolean;
  callerPhoneNumber: string | null;
}

function metadataRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

function stringValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function booleanValue(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "true" || normalized === "1";
  }
  return false;
}

function callStatus(value: unknown): CallStatus {
  if (typeof value !== "string") return "answered";
  const normalized = value.trim().toLowerCase();
  return CALL_STATUSES.has(normalized) ? (normalized as CallStatus) : "answered";
}

/**
 * Read a call message's metadata defensively. Unknown or missing statuses fall
 * back to the neutral "answered" label ("Call" / "Video call") rather than
 * dropping the row or crashing on a provider event we have never seen.
 */
export function callMessageInfo(
  message: Pick<BetaMessage, "raw_metadata"> | null | undefined,
): CallMessageInfo {
  const raw = metadataRecord(message?.raw_metadata);
  return {
    callId: stringValue(raw.call_id),
    status: callStatus(raw.status),
    isVideo: booleanValue(raw.is_video),
    isGroup: booleanValue(raw.is_group),
    callerPhoneNumber: stringValue(raw.caller_phone_number),
  };
}

/** Missed and declined calls are the ones the timeline tints as unanswered. */
export function isCallUnanswered(info: CallMessageInfo): boolean {
  return info.status === "missed" || info.status === "declined";
}

/** Localized label for a call row or inbox preview. */
export function callMessageLabelKey(info: CallMessageInfo): TranslationKey {
  if (info.status === "missed") {
    return info.isVideo ? "call.videoMissed" : "call.missed";
  }
  if (info.status === "declined") {
    return info.isVideo ? "call.videoDeclined" : "call.declined";
  }
  if (info.status === "started") {
    return info.isVideo ? "call.videoStarted" : "call.started";
  }
  if (info.status === "ended") {
    return info.isVideo ? "call.videoEnded" : "call.ended";
  }
  return info.isVideo ? "call.videoAnswered" : "call.answered";
}
