/**
 * WhatsApp-like offline outbox: pure state machine.
 *
 * Every outgoing message that cannot leave the phone right now is persisted as
 * one outbox entry with its own idempotency key (`client_id`) and, for media,
 * a local copy in the document directory. The runner uploads each attachment
 * once (recording the server `media_id` before the send), then posts the
 * message with the same `client_id` on every retry, so a timeout after the
 * server accepted the request reconciles instead of duplicating.
 *
 * Deliberately free of React Native / Expo imports so every rule below is
 * testable in Node.
 */

import type { MediaKind, MediaRef } from "@ppipac/contracts";

import { findDuplicateOutgoingSend } from "./send-dedupe";
import { createClientId } from "./message-cache";
import { normalizeWaveformPeaks } from "./recording";
import type {
  BetaMessage,
  BetaMessageCreate,
  UploadAsset,
} from "./types";

export type OutboxStatus =
  | "queued"
  | "uploading"
  | "sending"
  | "sent"
  | "failed"
  | "paused_locked";

/**
 * The message body stored on an outbox entry. Media is not named here: it
 * lives in `entry.media` so each file can be persisted, uploaded and retried
 * independently. Once media is uploaded the send builds `media_ids` from the
 * stored server media ids.
 */
export type OutboxMessageBody = Omit<BetaMessageCreate, "text" | "media_ids"> & {
  text?: string;
  media_ids?: string[];
};

export interface OutboxMedia {
  file_name: string;
  mime: string;
  /** Persisted copy in the document directory (`outbox/<entryId>/<file>`). */
  local_uri: string;
  kind: MediaKind | "voice";
  view_once?: boolean;
  voice_note?: boolean;
  width?: number;
  height?: number;
  duration_ms?: number;
  /** Voice-note peaks 0..100, carried with the local bytes. */
  waveform?: number[];
  /** Server media id once uploaded; retries never upload the same file twice. */
  uploaded_media_id?: string;
  /** Full server MediaRef once uploaded (fills the optimistic bubble later). */
  media_ref?: MediaRef;
  /** Byte count of the local copy, for quota accounting. */
  size_bytes?: number;
  /** Whether the upload target requires JPEG bytes (prepare at enqueue). */
  convert_images_to_jpeg?: boolean;
}

/** A local asset handed to the store at enqueue time. */
export interface OutboxMediaInput {
  /** Local file URI (cache/gallery/camera/voice temp) to persist. */
  asset?: UploadAsset;
  /** Already-uploaded server media id (e.g. "attach existing photo"). */
  uploaded_media_id?: string;
  media_ref?: MediaRef;
  kind: MediaKind | "voice";
  file_name?: string;
  mime?: string;
  view_once?: boolean;
  voice_note?: boolean;
  width?: number;
  height?: number;
  duration_ms?: number;
  waveform?: number[];
  size_bytes?: number;
  convert_images_to_jpeg?: boolean;
}

export interface OutboxEntry {
  id: string;
  /** Idempotency key, generated once and reused for every retry. */
  client_id: string;
  user_id: string;
  chat_id: string;
  body: OutboxMessageBody;
  media: OutboxMedia[];
  created_at: number;
  attempts: number;
  status: OutboxStatus;
  last_error?: string;
  /** Machine code of `last_error`; the UI words the reason from it. */
  last_error_code?: string;
  /** Epoch ms before which this entry must not be retried. */
  next_attempt_at?: number;
  /** Local optimistic cache row id (`local:...`) inserted by the screen. */
  optimistic_id?: string;
}

export interface OutboxEntryInput {
  id?: string;
  client_id?: string;
  user_id: string;
  chat_id: string;
  body: OutboxMessageBody;
  media?: OutboxMedia[];
  created_at?: number;
  optimistic_id?: string;
}

export interface EnqueueOptions {
  now?: number;
  /** Message list used for the duplicate-media check. */
  messages?: readonly BetaMessage[];
  idFactory?: () => string;
}

export type OutboxEnqueueDuplicate = "client_id" | "message";
export type OutboxQuotaReason = "entries" | "bytes";

export interface OutboxEnqueueResult {
  entries: OutboxEntry[];
  entry: OutboxEntry | null;
  duplicate: OutboxEnqueueDuplicate | null;
  duplicateMessage?: BetaMessage | null;
  reason?: OutboxQuotaReason;
}

/* ------------------------------------------------------------------ limits */

export const OUTBOX_BACKOFF_MS = [2_000, 5_000, 15_000, 60_000] as const;
export const OUTBOX_MAX_ENTRIES = 200;
export const OUTBOX_MAX_BYTES = 512 * 1024 * 1024;

/** Backoff after `attempts` consecutive retryable failures (1-based). */
export function retryDelayMs(attempts: number): number {
  const count = Number.isFinite(attempts) ? Math.floor(attempts) : 1;
  if (count <= 0) return OUTBOX_BACKOFF_MS[0];
  const index = Math.min(count - 1, OUTBOX_BACKOFF_MS.length - 1);
  return OUTBOX_BACKOFF_MS[index]!;
}

export function nextAttemptAt(now: number, attempts: number): number {
  return now + retryDelayMs(attempts);
}

/* ------------------------------------------------------------ classification */

export type OutboxFailureClass = "retryable" | "paused" | "permanent";

const RETRYABLE_CODES = new Set([
  "network_error",
  "timeout",
  "bridge_unavailable",
  "bridge_error",
  "bridge_down",
  "bridge_timeout",
  "not_connected",
  "unconfirmed",
  "pending",
  "connection_error",
  "econnreset",
  "econnaborted",
  "econnrefused",
  "aborted",
  "abort",
  "internal_error",
  "internal",
  "server_error",
  "overloaded",
  "temporarily_unavailable",
  "retry_later",
  "rate_limited",
  "too_many_requests",
  "service_unavailable",
  "bad_gateway",
  "gateway_timeout",
]);

const PAUSED_CODES = new Set([
  "unauthorized",
  "locked",
  "session_locked",
  "token_expired",
  "vault_locked",
]);
const PERMANENT_CODES = new Set([
  "bridge_config",
  "unsupported_capability",
  "unsupported",
  "bad_request",
  "invalid_request",
  "validation_error",
  "file_too_large",
  "media_too_large",
  "payload_too_large",
  "media_type_unsupported",
  "forbidden",
  "not_found",
  "account_not_found",
  "conflict",
  "gone",
  "poll_closed",
  "already_voted",
  "media_upload_failed",
  "upload_failed",
  "media_fetch_failed",
  "media_storage_failed",
  "media_missing",
]);

function errorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code.trim().toLowerCase() : "";
}

/**
 * What a failed upload/send means for the queued entry:
 *
 * - `retryable`: no route, timeout, 5xx, bridge down/not connected, rate limit.
 *   Keep the entry queued and back off; it will send when the network returns.
 * - `paused`: vault locked / auth rejected (401/423). Hold the entry until the
 *   vault is unlocked, then resume with the same client id.
 * - `permanent`: 4xx validation, too large, missing local file, unknown local
 *   error. Mark the bubble failed with a reason; manual Try again retries it.
 */
export function classifyOutboxFailure(error: unknown): OutboxFailureClass {
  const status = errorStatus(error);
  const code = errorCode(error);
  if (PAUSED_CODES.has(code)) return "paused";
  if (status === 401 || status === 423) return "paused";
  // Permanent domain codes win over a 5xx status fallback (e.g. 502
  // bridge_config is a configuration problem, not a transient outage).
  if (code && PERMANENT_CODES.has(code)) return "permanent";
  if (code && RETRYABLE_CODES.has(code)) return "retryable";
  const httpMatch = /^http_(\d{3})$/.exec(code);
  if (httpMatch) {
    const httpStatus = Number(httpMatch[1]);
    if (httpStatus === 401 || httpStatus === 423) return "paused";
    if (
      httpStatus >= 500 ||
      httpStatus === 408 ||
      httpStatus === 425 ||
      httpStatus === 429
    ) {
      return "retryable";
    }
    if (httpStatus >= 400) return "permanent";
  }
  if (status === 0) {
    if (
      code === "network_error" ||
      code === "timeout" ||
      code === "aborted" ||
      code === "abort" ||
      code === "econnrefused"
    ) {
      return "retryable";
    }
    return "permanent";
  }
  if (status === null) return "permanent";
  if (status >= 500) return "retryable";
  if (status === 408 || status === 425 || status === 429) return "retryable";
  if (status >= 400 && status < 500) return "permanent";
  return "permanent";
}

export function isOutboxRetryableFailure(error: unknown): boolean {
  return classifyOutboxFailure(error) === "retryable";
}

export function isOutboxPausedFailure(error: unknown): boolean {
  return classifyOutboxFailure(error) === "paused";
}

/** Short, stable code for the optimistic row's `send_error` metadata. */
export function outboxErrorCode(error: unknown): string {
  const code = errorCode(error);
  if (code) return code;
  const status = errorStatus(error);
  if (status !== null && status >= 100) return `http_${status}`;
  return "outbox_failed";
}

export function outboxErrorText(error: unknown): string {
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return message.trim();
    }
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.trim().length > 0) return code.trim();
  }
  if (typeof error === "string" && error.trim().length > 0) return error.trim();
  return "Send failed";
}

/** `send_error` metadata shape `lib/send-error.ts` already understands. */
export function outboxSendErrorMetadata(
  error: unknown,
  now: number,
): Record<string, unknown> {
  return {
    send_error: {
      code: outboxErrorCode(error),
      message: outboxErrorText(error),
      at: new Date(now).toISOString(),
    },
  };
}

/* --------------------------------------------------- local media markers */

export const OUTBOX_LOCAL_MEDIA_PREFIX = "local-media:";

/** Metadata kept on the optimistic bubble until its local file is queued. */
export interface OutboxLocalMediaMarker {
  uri: string;
  name: string;
  mime: string;
  kind: MediaKind;
  voiceNote?: boolean;
  viewOnce?: boolean;
  width?: number;
  height?: number;
  durationMs?: number;
  waveform?: number[];
  size?: number;
}

function mimeForUri(uri: string): { mime: string; kind: MediaKind } {
  const lower = uri.toLowerCase().split(/[?#]/)[0] ?? "";
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  switch (ext) {
    case "png":
      return { mime: "image/png", kind: "image" };
    case "gif":
      return { mime: "image/gif", kind: "image" };
    case "webp":
      return { mime: "image/webp", kind: "image" };
    case "heic":
    case "heif":
      return { mime: "image/heic", kind: "image" };
    case "jpg":
    case "jpeg":
      return { mime: "image/jpeg", kind: "image" };
    case "mp4":
    case "m4v":
      return { mime: "video/mp4", kind: "video" };
    case "mov":
      return { mime: "video/quicktime", kind: "video" };
    case "m4a":
      return { mime: "audio/mp4", kind: "audio" };
    case "mp3":
      return { mime: "audio/mpeg", kind: "audio" };
    case "wav":
      return { mime: "audio/wav", kind: "audio" };
    case "ogg":
      return { mime: "audio/ogg", kind: "audio" };
    case "pdf":
      return { mime: "application/pdf", kind: "document" };
    default:
      return { mime: "application/octet-stream", kind: "document" };
  }
}

function fileNameFromUri(uri: string, fallback: string): string {
  const clean = uri.split(/[?#]/)[0] ?? uri;
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  if (!base || base.includes(":")) return fallback;
  try {
    return decodeURIComponent(base) || fallback;
  } catch {
    return base || fallback;
  }
}

/** Encode the local asset details for a failed-bubble retry after a queue error. */
export function encodeOutboxLocalMediaMarker(
  media: OutboxLocalMediaMarker,
): string {
  const clean: OutboxLocalMediaMarker = {
    uri: media.uri,
    name: media.name,
    mime: media.mime,
    kind: media.kind,
    ...(media.voiceNote ? { voiceNote: true } : {}),
    ...(media.viewOnce ? { viewOnce: true } : {}),
    ...(typeof media.width === "number" ? { width: media.width } : {}),
    ...(typeof media.height === "number" ? { height: media.height } : {}),
    ...(typeof media.durationMs === "number"
      ? { durationMs: media.durationMs }
      : {}),
    ...(normalizeWaveformPeaks(media.waveform).length > 0
      ? { waveform: normalizeWaveformPeaks(media.waveform) }
      : {}),
    ...(typeof media.size === "number" ? { size: media.size } : {}),
  };
  return `${OUTBOX_LOCAL_MEDIA_PREFIX}${JSON.stringify(clean)}`;
}

export function isOutboxLocalMediaMarker(
  value: string | null | undefined,
): boolean {
  return typeof value === "string" && value.startsWith(OUTBOX_LOCAL_MEDIA_PREFIX);
}

/** Decode a local-media marker, also accepting the legacy `local-media:<uri>`. */
export function decodeOutboxLocalMediaMarker(
  value: string | null | undefined,
  fallback: Partial<OutboxLocalMediaMarker> = {},
): OutboxLocalMediaMarker | null {
  if (!isOutboxLocalMediaMarker(value)) return null;
  const rest = value!.slice(OUTBOX_LOCAL_MEDIA_PREFIX.length);
  if (rest.startsWith("{")) {
    try {
      const parsed = JSON.parse(rest) as Partial<OutboxLocalMediaMarker>;
      if (typeof parsed.uri === "string" && parsed.uri.length > 0) {
        const inferred = mimeForUri(parsed.uri);
        return {
          uri: parsed.uri,
          name:
            typeof parsed.name === "string" && parsed.name
              ? parsed.name
              : fileNameFromUri(parsed.uri, "attachment"),
          mime:
            typeof parsed.mime === "string" && parsed.mime
              ? parsed.mime
              : inferred.mime,
          kind:
            parsed.kind === "image" ||
            parsed.kind === "video" ||
            parsed.kind === "audio" ||
            parsed.kind === "document" ||
            parsed.kind === "sticker"
              ? parsed.kind
              : (fallback.kind ?? inferred.kind),
          ...(parsed.voiceNote ? { voiceNote: true } : {}),
          ...(parsed.viewOnce ? { viewOnce: true } : {}),
          ...(typeof parsed.width === "number" ? { width: parsed.width } : {}),
          ...(typeof parsed.height === "number" ? { height: parsed.height } : {}),
          ...(typeof parsed.durationMs === "number"
            ? { durationMs: parsed.durationMs }
            : {}),
          ...(normalizeWaveformPeaks(parsed.waveform ?? fallback.waveform).length > 0
            ? { waveform: normalizeWaveformPeaks(parsed.waveform ?? fallback.waveform) }
            : {}),
          ...(typeof parsed.size === "number" ? { size: parsed.size } : {}),
        };
      }
    } catch {
      // Fall through to the legacy URI-only form.
    }
  }
  const uri = rest.trim();
  if (!uri) return null;
  const inferred = mimeForUri(uri);
  return {
    uri,
    name:
      fallback.name ?? fileNameFromUri(uri, inferred.kind === "image" ? "photo.jpg" : "attachment"),
    mime: fallback.mime ?? inferred.mime,
    kind: fallback.kind ?? inferred.kind,
    ...(fallback.voiceNote ? { voiceNote: true } : {}),
    ...(fallback.viewOnce ? { viewOnce: true } : {}),
    ...(typeof fallback.width === "number" ? { width: fallback.width } : {}),
    ...(typeof fallback.height === "number" ? { height: fallback.height } : {}),
    ...(typeof fallback.durationMs === "number"
      ? { durationMs: fallback.durationMs }
      : {}),
    ...(normalizeWaveformPeaks(fallback.waveform).length > 0
      ? { waveform: normalizeWaveformPeaks(fallback.waveform) }
      : {}),
    ...(typeof fallback.size === "number" ? { size: fallback.size } : {}),
  };
}

/* ------------------------------------------------------ server send errors */

export interface ServerSendError {
  code: string;
  message: string;
}

/**
 * A 201 row still `pending` at the server is accepted once it carries a bridge
 * / remote id: the message left the app and the server has a concrete remote
 * receipt to promote later. Only a pending row with no remote id (or an
 * explicit `dispatch_uncertain` flag) is uncertain and worth keeping queued so
 * a retry with the same `client_id` reconciles or reclaims it instead of
 * dropping the entry while the bubble is still unconfirmed.
 */
export function isOutboxUncertainPending(
  message: Pick<BetaMessage, "status" | "remote_id"> &
    Partial<Pick<BetaMessage, "raw_metadata">>,
): boolean {
  if (message.status !== "pending") return false;
  if (hasDispatchUncertain(message.raw_metadata)) return true;
  return !hasRemoteId(message.remote_id);
}

function hasRemoteId(remoteId: string | null | undefined): boolean {
  return typeof remoteId === "string" && remoteId.trim().length > 0;
}

function hasDispatchUncertain(rawMetadata: unknown): boolean {
  if (!rawMetadata || typeof rawMetadata !== "object" || Array.isArray(rawMetadata)) {
    return false;
  }
  const record = rawMetadata as Record<string, unknown>;
  if (record.dispatch_uncertain === true) return true;
  const sendError = record.send_error;
  return Boolean(
    sendError &&
      typeof sendError === "object" &&
      !Array.isArray(sendError) &&
      (sendError as Record<string, unknown>).dispatch_uncertain === true,
  );
}

/** Parse `raw_metadata.send_error` from a 201 returned row. */
export function parseServerSendError(
  message: Pick<BetaMessage, "raw_metadata">,
): ServerSendError | null {
  const raw = message.raw_metadata;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rawError = (raw as Record<string, unknown>).send_error;
  if (!rawError || typeof rawError !== "object" || Array.isArray(rawError)) {
    return null;
  }
  const record = rawError as Record<string, unknown>;
  const code =
    typeof record.code === "string" && record.code.trim()
      ? record.code.trim().toLowerCase()
      : "send_failed";
  const text =
    typeof record.message === "string" && record.message.trim()
      ? record.message.trim()
      : code;
  return { code, message: text };
}

/* ----------------------------------------------------------------- ordering */

/** Stable creation order: oldest first, insertion order breaks equal stamps. */
export function orderOutboxEntries(entries: readonly OutboxEntry[]): OutboxEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort(
      (left, right) =>
        left.entry.created_at - right.entry.created_at ||
        left.index - right.index,
    )
    .map(({ entry }) => entry);
}

/**
 * Pick the next entry to send.
 *
 * Global order is creation order. Each chat is FIFO: if the oldest queued
 * entry for a chat is waiting out its retry backoff, newer entries for the same
 * chat wait behind it, while other chats keep moving. `ignoreBackoff` is for
 * explicit triggers (connectivity returned, app foreground, manual retry).
 *
 * `skipFailed` is what the runner uses: a permanently failed entry waits for
 * the person, possibly forever, so the rest of its chat goes on without it.
 */
export function selectNextOutboxEntry(
  entries: readonly OutboxEntry[],
  now: number = Date.now(),
  options: { ignoreBackoff?: boolean; skipFailed?: boolean } = {},
): OutboxEntry | null {
  const seenChats = new Set<string>();
  for (const entry of orderOutboxEntries(entries)) {
    if (entry.status === "sent") continue;
    if (options.skipFailed && entry.status === "failed") continue;
    // Strict per-chat FIFO: the oldest remaining entry of a chat is its head,
    // even when paused/sending/retrying; nothing newer in that chat may
    // overtake it. Other chats still proceed independently.
    if (seenChats.has(entry.chat_id)) continue;
    seenChats.add(entry.chat_id);
    if (entry.status !== "queued") continue;
    if (
      !options.ignoreBackoff &&
      entry.next_attempt_at !== undefined &&
      entry.next_attempt_at > now
    ) {
      continue;
    }
    return entry;
  }
  return null;
}

/**
 * Whether a message sent now would overtake one that is still on its way, for
 * example a photo whose upload is running. Failed entries are passed over just
 * as the runner does; a paused head does not hold back new messages.
 */
export function outboxHoldsChat(
  entries: readonly OutboxEntry[],
  chatId: string,
): boolean {
  const head = orderOutboxEntries(entries).find(
    (entry) =>
      entry.chat_id === chatId &&
      entry.status !== "sent" &&
      entry.status !== "failed",
  );
  return (
    head?.status === "queued" ||
    head?.status === "uploading" ||
    head?.status === "sending"
  );
}

/**
 * Epoch ms of the earliest queued retry, or null when nothing is waiting.
 * Only each chat's FIFO head matters: a backed-off head blocks its newer
 * entries, so waking for them would spin without sending anything.
 */
export function nextOutboxWakeAt(
  entries: readonly OutboxEntry[],
  now: number = Date.now(),
  options: { skipFailed?: boolean } = {},
): number | null {
  const seenChats = new Set<string>();
  let earliest: number | null = null;
  for (const entry of orderOutboxEntries(entries)) {
    if (entry.status === "sent") continue;
    if (options.skipFailed && entry.status === "failed") continue;
    if (seenChats.has(entry.chat_id)) continue;
    seenChats.add(entry.chat_id);
    // A paused/sending head blocks its chat until the user acts or the
    // current attempt settles; it never schedules a retry timer for later rows.
    if (entry.status !== "queued") continue;
    const at = entry.next_attempt_at;
    if (at === undefined) return now;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest;
}

/* --------------------------------------------------------------- enqueue */

function cloneBody(body: OutboxMessageBody): OutboxMessageBody {
  const { media_ids: _mediaIds, ...rest } = body;
  const cloned: OutboxMessageBody = { ...rest };
  if (rest.mentions) cloned.mentions = [...rest.mentions];
  if (rest.poll) {
    cloned.poll = {
      ...rest.poll,
      options: [...rest.poll.options],
    };
  }
  return cloned;
}

function cloneMedia(media: OutboxMedia): OutboxMedia {
  return {
    ...media,
    ...(media.media_ref ? { media_ref: { ...media.media_ref } } : {}),
  };
}

export function activeOutboxEntries(
  entries: readonly OutboxEntry[],
): OutboxEntry[] {
  return entries.filter((entry) => entry.status !== "sent");
}

export function outboxMediaBytes(media: readonly OutboxMedia[]): number {
  let total = 0;
  for (const item of media) {
    if (typeof item.size_bytes === "number" && Number.isFinite(item.size_bytes) && item.size_bytes > 0) {
      total += item.size_bytes;
    }
  }
  return total;
}

export function checkOutboxQuota(
  entries: readonly OutboxEntry[],
  additionalCount: number,
  additionalBytes: number,
): { ok: true } | { ok: false; reason: OutboxQuotaReason } {
  const active = activeOutboxEntries(entries);
  if (active.length + additionalCount > OUTBOX_MAX_ENTRIES) {
    return { ok: false, reason: "entries" };
  }
  let bytes = 0;
  for (const entry of active) bytes += outboxMediaBytes(entry.media);
  if (bytes + additionalBytes > OUTBOX_MAX_BYTES) {
    return { ok: false, reason: "bytes" };
  }
  return { ok: true };
}

export function outboxSignatureForDedupe(
  body: OutboxMessageBody,
  media: readonly OutboxMedia[],
): Pick<BetaMessageCreate, "client_id" | "text" | "media_ids"> {
  const mediaIds = media
    .map((item) => item.uploaded_media_id ?? item.media_ref?.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  return {
    client_id: body.client_id,
    text: body.text,
    media_ids: mediaIds.length > 0 ? mediaIds : body.media_ids,
  };
}

/**
 * Add an entry to the outbox, deduping by `client_id` and (against the chat's
 * existing message rows) by already-represented media/content.
 */
export function enqueueOutboxEntry(
  entries: readonly OutboxEntry[],
  input: OutboxEntryInput,
  options: EnqueueOptions = {},
): OutboxEnqueueResult {
  const now = options.now ?? Date.now();
  const clientId =
    (input.client_id ?? "").trim() ||
    (input.body.client_id ?? "").trim() ||
    createClientId();
  const existing = entries.find(
    (entry) => entry.client_id.trim() === clientId,
  );
  if (existing) {
    return {
      entries: entries as OutboxEntry[],
      entry: existing,
      duplicate: "client_id",
    };
  }
  const media = (input.media ?? []).map(cloneMedia);
  const body = cloneBody({ ...input.body, client_id: clientId });
  if (!body.client_id) body.client_id = clientId;
  if (options.messages && options.messages.length > 0) {
    const match = findDuplicateOutgoingSend(
      options.messages,
      outboxSignatureForDedupe(body, media),
    );
    if (match) {
      return {
        entries: entries as OutboxEntry[],
        entry: null,
        duplicate: "message",
        duplicateMessage: match.message,
      };
    }
  }
  const quota = checkOutboxQuota(entries, 1, outboxMediaBytes(media));
  if (!quota.ok) {
    return {
      entries: entries as OutboxEntry[],
      entry: null,
      duplicate: null,
      reason: quota.reason,
    };
  }
  const entry: OutboxEntry = {
    id: input.id && input.id.trim() ? input.id.trim() : (options.idFactory ?? createClientId)(),
    client_id: clientId,
    user_id: input.user_id,
    chat_id: input.chat_id,
    body,
    media,
    created_at: input.created_at ?? now,
    attempts: 0,
    status: "queued",
    ...(input.optimistic_id ? { optimistic_id: input.optimistic_id } : {}),
  };
  return {
    entries: [...entries, entry],
    entry,
    duplicate: null,
  };
}

/* ---------------------------------------------------------- transitions */

function patchEntry(
  entries: readonly OutboxEntry[],
  id: string,
  patch: (entry: OutboxEntry) => OutboxEntry,
): OutboxEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.id !== id) return entry;
    const updated = patch(entry);
    if (updated !== entry) changed = true;
    return updated;
  });
  return changed ? next : (entries as OutboxEntry[]);
}

export function markOutboxUploading(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) =>
    entry.status === "uploading"
      ? entry
      : { ...entry, status: "uploading", next_attempt_at: undefined },
  );
}

export function markOutboxSending(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) =>
    entry.status === "sending"
      ? entry
      : { ...entry, status: "sending", next_attempt_at: undefined },
  );
}

export function markOutboxSent(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) =>
    entry.status === "sent"
      ? entry
      : {
          ...entry,
          status: "sent",
          attempts: 0,
          last_error: undefined,
          last_error_code: undefined,
          next_attempt_at: undefined,
        },
  );
}

export function markOutboxRetryable(
  entries: readonly OutboxEntry[],
  id: string,
  error: unknown,
  now: number = Date.now(),
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) => {
    const attempts = entry.attempts + 1;
    return {
      ...entry,
      status: "queued",
      attempts,
      last_error: outboxErrorText(error),
      last_error_code: outboxErrorCode(error),
      next_attempt_at: nextAttemptAt(now, attempts),
    };
  });
}

export function markOutboxFailed(
  entries: readonly OutboxEntry[],
  id: string,
  error: unknown,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) => ({
    ...entry,
    status: "failed",
    last_error: outboxErrorText(error),
    last_error_code: outboxErrorCode(error),
    next_attempt_at: undefined,
  }));
}

export function markOutboxPaused(
  entries: readonly OutboxEntry[],
  id: string,
  error?: unknown,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) => ({
    ...entry,
    status: "paused_locked",
    attempts: entry.attempts + 1,
    ...(error !== undefined
      ? {
          last_error: outboxErrorText(error),
          last_error_code: outboxErrorCode(error),
        }
      : {}),
    next_attempt_at: undefined,
  }));
}

/** Pause every live entry when the vault locks or the session is locked. */
export function pauseOutboxEntries(
  entries: readonly OutboxEntry[],
): OutboxEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (
      entry.status !== "queued" &&
      entry.status !== "uploading" &&
      entry.status !== "sending"
    ) {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      status: "paused_locked" as const,
      next_attempt_at: undefined,
    };
  });
  return changed ? next : (entries as OutboxEntry[]);
}

export function resumePausedOutboxEntries(
  entries: readonly OutboxEntry[],
): OutboxEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.status !== "paused_locked") return entry;
    changed = true;
    return {
      ...entry,
      status: "queued" as const,
      next_attempt_at: undefined,
    };
  });
  return changed ? next : (entries as OutboxEntry[]);
}

/** Manual Try again on a permanently failed outbox entry. */
export function requeueFailedOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) => {
    if (entry.status !== "failed" && entry.status !== "paused_locked") {
      return entry;
    }
    return {
      ...entry,
      status: "queued",
      attempts: 0,
      last_error: undefined,
      last_error_code: undefined,
      next_attempt_at: undefined,
    };
  });
}

export function updateOutboxMedia(
  entries: readonly OutboxEntry[],
  id: string,
  index: number,
  patch: Partial<OutboxMedia>,
): OutboxEntry[] {
  return patchEntry(entries, id, (entry) => {
    const current = entry.media[index];
    if (!current) return entry;
    const media = entry.media.map((item, at) =>
      at === index ? { ...item, ...patch } : item,
    );
    return { ...entry, media };
  });
}

/**
 * Reset entries left in `uploading`/`sending` by a killed app back to
 * `queued`, so boot resumes them. Failed/sent/paused entries are untouched.
 */
export function resetStaleOutboxEntries(
  entries: readonly OutboxEntry[],
): OutboxEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.status !== "uploading" && entry.status !== "sending") {
      return entry;
    }
    changed = true;
    return {
      ...entry,
      status: "queued" as const,
      next_attempt_at: undefined,
    };
  });
  return changed ? next : (entries as OutboxEntry[]);
}

export function removeOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry[] {
  if (!entries.some((entry) => entry.id === id)) {
    return entries as OutboxEntry[];
  }
  return entries.filter((entry) => entry.id !== id);
}

export function findOutboxEntryById(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry | null {
  return entries.find((entry) => entry.id === id) ?? null;
}

export function findOutboxEntryByClientId(
  entries: readonly OutboxEntry[],
  clientId: string | null | undefined,
): OutboxEntry | null {
  const trimmed = typeof clientId === "string" ? clientId.trim() : "";
  if (!trimmed) return null;
  return entries.find((entry) => entry.client_id.trim() === trimmed) ?? null;
}

/* ------------------------------------------------------------- summaries */

export interface OutboxCounts {
  total: number;
  queued: number;
  uploading: number;
  sending: number;
  /** queued + uploading + sending: messages still waiting to leave. */
  pending: number;
  paused: number;
  failed: number;
  sent: number;
}

export function outboxCounts(
  entries: readonly OutboxEntry[],
): OutboxCounts {
  const counts: OutboxCounts = {
    total: entries.length,
    queued: 0,
    uploading: 0,
    sending: 0,
    pending: 0,
    paused: 0,
    failed: 0,
    sent: 0,
  };
  for (const entry of entries) {
    switch (entry.status) {
      case "queued":
        counts.queued += 1;
        break;
      case "uploading":
        counts.uploading += 1;
        break;
      case "sending":
        counts.sending += 1;
        break;
      case "paused_locked":
        counts.paused += 1;
        break;
      case "failed":
        counts.failed += 1;
        break;
      case "sent":
        counts.sent += 1;
        break;
      default:
        break;
    }
  }
  counts.pending = counts.queued + counts.uploading + counts.sending;
  return counts;
}

/**
 * How long an in-flight send can wait without progress before the online
 * banner mentions it. Normal sends land in a second or two; 12 s leaves room
 * for an upload/network hiccup without flashing a queue line.
 */
export const OUTBOX_STALLED_AFTER_MS = 12_000;

/** Approximate time of the last attempt/progress for a waiting entry. */
function outboxLastProgressAt(entry: OutboxEntry): number {
  if (entry.attempts > 0 && entry.next_attempt_at !== undefined) {
    return Math.max(
      entry.created_at,
      entry.next_attempt_at - retryDelayMs(entry.attempts),
    );
  }
  return entry.created_at;
}

export interface OutboxAttention {
  /** Active entries still queued/uploading/sending. */
  pending: number;
  /** Active entries waiting past the stall threshold without progress. */
  stalled: number;
  /** Permanently failed entries waiting for the person. */
  failed: number;
  /** stalled + failed: what the online banner surfaces. */
  total: number;
}

/**
 * What the top banner should mention while online. A send merely on its way
 * (fresh queued/uploading/sending) is quiet; only a stalled send or a refused
 * one needs a line. Offline and vault-locked entries are handled separately by
 * the banner from `outboxCounts`.
 */
export function outboxAttention(
  entries: readonly OutboxEntry[],
  now: number = Date.now(),
  stalledAfterMs: number = OUTBOX_STALLED_AFTER_MS,
): OutboxAttention {
  let pending = 0;
  let stalled = 0;
  let failed = 0;
  for (const entry of entries) {
    if (entry.status === "failed") {
      failed += 1;
      continue;
    }
    if (
      entry.status !== "queued" &&
      entry.status !== "uploading" &&
      entry.status !== "sending"
    ) {
      continue;
    }
    pending += 1;
    // An upload/send in flight is active progress; only a queued entry waiting
    // now for a retry past the threshold reads as stalled.
    if (
      entry.status === "queued" &&
      now - outboxLastProgressAt(entry) >= stalledAfterMs
    ) {
      stalled += 1;
    }
  }
  return { pending, stalled, failed, total: stalled + failed };
}

/**
 * Epoch ms of the next queued entry crossing the stall threshold, or null
 * when nothing is waiting fresh enough to need a later banner re-render.
 */
export function outboxNextAttentionAt(
  entries: readonly OutboxEntry[],
  now: number = Date.now(),
  stalledAfterMs: number = OUTBOX_STALLED_AFTER_MS,
): number | null {
  let next: number | null = null;
  for (const entry of entries) {
    if (entry.status !== "queued") continue;
    const at = outboxLastProgressAt(entry) + stalledAfterMs;
    if (at <= now) continue;
    if (next === null || at < next) next = at;
  }
  return next;
}

/**
 * How many messages the online banner should mention. Kept as a convenience
 * around `outboxAttention`: normal fresh sends return 0; stalled sends and
 * failed entries count once they need attention.
 */
export function outboxRetrying(
  entries: readonly OutboxEntry[],
  now: number = Date.now(),
  stalledAfterMs: number = OUTBOX_STALLED_AFTER_MS,
): number {
  return outboxAttention(entries, now, stalledAfterMs).total;
}

/** Build the send body from an entry once uploads have produced media ids. */
export function outboxSendBody(entry: OutboxEntry): BetaMessageCreate {
  const mediaIds = entry.media
    .map((item) => item.uploaded_media_id ?? item.media_ref?.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  const {
    client_id: _ignored,
    private_reply_snapshot: _localSnapshot,
    ...rest
  } = entry.body;
  const body: Record<string, unknown> = {
    ...rest,
    client_id: entry.client_id,
  };
  if (mediaIds.length > 0) body.media_ids = mediaIds;
  for (const key of Object.keys(body)) {
    if (body[key] === undefined) delete body[key];
  }
  return body as unknown as BetaMessageCreate;
}
