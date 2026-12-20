import type { TranslationKey } from "./i18n/locales";
import type { BetaMessage } from "./types";

/** Terminal states the bridge maps onto a call message. */
export type CallStatus = "missed" | "declined" | "answered";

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

/**
 * Read a call message's metadata defensively. Unknown or missing statuses fall
 * back to the neutral "answered" label rather than dropping the row.
 */
export function callMessageInfo(
  message: Pick<BetaMessage, "raw_metadata"> | null | undefined,
): CallMessageInfo {
  const raw = metadataRecord(message?.raw_metadata);
  const status: CallStatus =
    raw.status === "missed" ||
    raw.status === "declined" ||
    raw.status === "answered"
      ? raw.status
      : "answered";
  return {
    callId: stringValue(raw.call_id),
    status,
    isVideo: raw.is_video === true,
    isGroup: raw.is_group === true,
    callerPhoneNumber: stringValue(raw.caller_phone_number),
  };
}

/** Localized label for a call row or inbox preview. */
export function callMessageLabelKey(info: CallMessageInfo): TranslationKey {
  if (info.status === "missed") {
    return info.isVideo ? "call.videoMissed" : "call.missed";
  }
  if (info.status === "declined") {
    return info.isVideo ? "call.videoDeclined" : "call.declined";
  }
  return info.isVideo ? "call.videoAnswered" : "call.answered";
}
