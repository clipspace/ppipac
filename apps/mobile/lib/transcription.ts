/**
 * Mobile voice-note transcription: eligibility, view state, error copy and
 * the polling bounds. Pure helpers so the bubble and tests agree on every
 * state without a renderer.
 */

import { isApiError } from "@ppipac/client-core";

import { messageTranscript, messageTranscriptionStatus } from "./beta";
import type { TranslationKey } from "./i18n/locales";
import { classifyFailure } from "./offline";
import type {
  BetaMessage,
  MessageTranscription,
  TranscriptionStatus,
} from "./types";

/** How often the bubble asks GET /transcript while a note is pending. */
export const TRANSCRIPTION_POLL_INTERVAL_MS = 1750;
/** Polling is bounded; WebSocket updates still arrive after this stops. */
export const TRANSCRIPTION_POLL_TIMEOUT_MS = 60_000;

export type TranscriptionErrorKind =
  | "offline"
  | "locked"
  | "auth"
  | "notAudio"
  | "unsupported"
  | "tooLarge"
  | "rateLimited"
  | "timeout"
  | "failed"
  | "generic";

export type TranscriptionViewState =
  | "hidden"
  | "idle"
  | "pending"
  | "failed"
  | "unavailable"
  | "ready";

export interface TranscriptionView {
  state: TranscriptionViewState;
  transcript: string | null;
  /** Friendly reason when the view is failed or unavailable. */
  errorKind: TranscriptionErrorKind | null;
  /** Whether the inline Transcribe/Retry action may be shown. */
  canStart: boolean;
}

export interface TranscriptionLocalState {
  requesting?: boolean;
  errorKind?: TranscriptionErrorKind | null;
  pollTimedOut?: boolean;
}

function isServerMessageId(id: string): boolean {
  return (
    Boolean(id) &&
    !id.startsWith("local:") &&
    !id.startsWith("notification:")
  );
}

function isServerMediaId(id: string | undefined | null): boolean {
  return (
    typeof id === "string" &&
    id.trim().length > 0 &&
    !id.startsWith("notification-media:") &&
    !id.startsWith("local-media:")
  );
}

/**
 * Whether a bubble may offer transcription: a saved server audio note, not an
 * optimistic/outbox/seed row and not a deleted/unsupported attachment.
 */
export function canTranscribeMessage(
  message: BetaMessage | null | undefined,
): boolean {
  if (!message || !message.media) return false;
  if (message.deleted) return false;
  if (message.kind !== "voice" && message.kind !== "audio") return false;
  if (message.media.kind !== "audio") return false;
  if (message.status === "pending" || message.status === "failed") return false;
  if (!isServerMessageId(message.id)) return false;
  if (message.raw_metadata?.notification_seed === true) return false;
  if (message.raw_metadata?.notification_media_placeholder === true) return false;
  if (!isServerMediaId(message.media.id)) return false;
  return true;
}

/**
 * Derive the inline bubble state from the cached message plus local request
 * state. Transcript text always wins, so a late WS update never gets stuck
 * behind a stale local error.
 */
export function transcriptionView(
  message: BetaMessage | null | undefined,
  local: TranscriptionLocalState = {},
): TranscriptionView {
  if (!message || !message.media) {
    return { state: "hidden", transcript: null, errorKind: null, canStart: false };
  }
  const eligible = canTranscribeMessage(message);
  const transcript = messageTranscript(message);
  if (transcript) {
    return { state: "ready", transcript, errorKind: null, canStart: false };
  }
  if (!eligible) {
    return { state: "hidden", transcript: null, errorKind: null, canStart: false };
  }
  const serverStatus = messageTranscriptionStatus(message);
  if (serverStatus === "unavailable") {
    return {
      state: "unavailable",
      transcript: null,
      errorKind: local.errorKind ?? null,
      canStart: false,
    };
  }
  if (local.errorKind) {
    if (
      local.errorKind === "unsupported" ||
      local.errorKind === "notAudio"
    ) {
      return {
        state: "unavailable",
        transcript: null,
        errorKind: local.errorKind,
        canStart: false,
      };
    }
    return {
      state: "failed",
      transcript: null,
      errorKind: local.errorKind,
      canStart: true,
    };
  }
  if (local.pollTimedOut && serverStatus === "pending") {
    return {
      state: "failed",
      transcript: null,
      errorKind: "timeout",
      canStart: true,
    };
  }
  if (local.requesting || serverStatus === "pending" || serverStatus === "ready") {
    return {
      state: "pending",
      transcript: null,
      errorKind: null,
      canStart: false,
    };
  }
  if (serverStatus === "failed") {
    return {
      state: "failed",
      transcript: null,
      errorKind: "failed",
      canStart: true,
    };
  }
  return { state: "idle", transcript: null, errorKind: null, canStart: true };
}

/** Friendly, localized reason for a failed/unavailable transcription. */
export function transcriptionErrorMessageKey(
  kind: TranscriptionErrorKind | null,
): TranslationKey {
  switch (kind) {
    case "offline":
      return "offline.transcribe";
    case "locked":
      return "voice.transcriptionLocked";
    case "auth":
      return "err.sessionEnded";
    case "notAudio":
      return "voice.transcriptionNotAudio";
    case "unsupported":
      return "voice.transcriptionUnsupported";
    case "tooLarge":
      return "voice.transcriptionTooLarge";
    case "rateLimited":
      return "voice.transcriptionRateLimited";
    case "timeout":
      return "voice.transcriptionTimeout";
    case "failed":
    case "generic":
    case null:
      return "voice.transcriptionFailed";
  }
}

function kindFromErrorCode(code: string): TranscriptionErrorKind | null {
  const value = code.trim().toLowerCase();
  if (!value) return null;
  if (value.includes("lock") || value === "vault_locked") return "locked";
  if (
    value.includes("not_audio") ||
    value.includes("not-audio") ||
    value.includes("audio_required") ||
    value.includes("unsupported_media")
  ) {
    return "notAudio";
  }
  if (
    value.includes("unsupported") ||
    value.includes("not_implemented") ||
    value.includes("transcription_unavailable")
  ) {
    return "unsupported";
  }
  if (value.includes("rate_limit") || value.includes("too_many")) {
    return "rateLimited";
  }
  if (value.includes("too_large") || value.includes("too_long")) {
    return "tooLarge";
  }
  if (value.includes("transcription_failed") || value.includes("transcribe_failed")) {
    return "failed";
  }
  return null;
}

/** Map HTTP/network errors from the transcribe endpoints to friendly states. */
export function transcriptionErrorKind(error: unknown): TranscriptionErrorKind {
  if (isApiError(error)) {
    if (error.status === 423) return "locked";
    if (error.status === 401) return "auth";
    if (error.status === 403) return "auth";
    if (error.status === 404 || error.status === 405 || error.status === 501) {
      return "unsupported";
    }
    if (error.status === 413) return "tooLarge";
    if (error.status === 429) return "rateLimited";
    const byCode = kindFromErrorCode(error.code);
    if (byCode) return byCode;
    if (error.status === 400 || error.status === 422) {
      if (/audio|media/i.test(error.message ?? "")) return "notAudio";
      return "failed";
    }
  }
  if (classifyFailure(error) === "network") return "offline";
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  const byCode = kindFromErrorCode(code);
  if (byCode) return byCode;
  return "generic";
}

/** Friendly kind for a server-side `status:"failed"` result. */
export function transcriptionResultErrorKind(
  result: MessageTranscription,
): TranscriptionErrorKind {
  return (result.error ? kindFromErrorCode(result.error) : null) ?? "failed";
}

/** Whether a status should be polled at all. */
export function transcriptionStatusPolls(status: TranscriptionStatus): boolean {
  return status === "pending" || status === "ready";
}

/**
 * Poll decision kept pure so the interval and timeout are testable:
 * stop on unmount/background, transcript arrival, terminal status or timeout.
 */
export function shouldPollTranscription(input: {
  status: TranscriptionStatus;
  hasTranscript: boolean;
  active: boolean;
  elapsedMs: number;
  intervalMs?: number;
  timeoutMs?: number;
}): boolean {
  const timeoutMs = input.timeoutMs ?? TRANSCRIPTION_POLL_TIMEOUT_MS;
  if (!input.active || input.hasTranscript) return false;
  if (!transcriptionStatusPolls(input.status)) return false;
  return input.elapsedMs < timeoutMs;
}

/** Apply a server/local transcription result to a cached message. */
export function applyTranscriptionToMessage(
  message: BetaMessage,
  result: MessageTranscription,
): BetaMessage {
  const text = result.text?.trim() || null;
  const existingTranscript =
    message.media?.transcription?.trim() ||
    message.transcript?.trim() ||
    null;
  const transcript =
    result.status === "ready"
      ? text ?? existingTranscript
      : result.text !== null
        ? text
        : existingTranscript;
  const media = message.media
    ? ({
        ...message.media,
        ...(result.status === "ready"
          ? { transcription: text ?? existingTranscript }
          : text
            ? { transcription: text }
            : {}),
        transcription_status: result.status,
        ...(result.language
          ? { transcription_language: result.language }
          : {}),
      } as BetaMessage["media"])
    : message.media;
  return {
    ...message,
    ...(media !== undefined ? { media } : {}),
    transcript,
    ...(result.language ? { transcript_language: result.language } : {}),
  };
}
