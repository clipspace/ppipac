import { parseCredentials, parseStartCredentials } from "./cookies.js";
import { BadRequestError } from "./errors.js";
import type {
  DirectChatRequest,
  DirectorySearchRequest,
  MediaKind,
  MessageKind,
  ReadRequest,
  SendMediaInput,
  SendRequest,
  SnapchatCredentials,
  StartAccountRequest,
  TypingRequest,
} from "./types.js";
import type { SnapchatBridgeConfig } from "./config.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function requireUuid(value: unknown, field: string): string {
  if (!isUuid(value)) {
    throw new BadRequestError(`${field} must be a UUID`);
  }
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new BadRequestError("request body must be a JSON object");
  }
  return value;
}

export function requireString(
  record: Record<string, unknown>,
  field: string,
  maxLength = 4096,
): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new BadRequestError(`${field} must be a non-empty string`);
  }
  if (value.length > maxLength) {
    throw new BadRequestError(`${field} is too long`);
  }
  return value;
}

export function optionalString(
  record: Record<string, unknown>,
  field: string,
  maxLength = 4096,
): string | null {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new BadRequestError(`${field} must be a string or null`);
  }
  if (value.length > maxLength) {
    throw new BadRequestError(`${field} is too long`);
  }
  return value.length === 0 ? null : value;
}

export function optionalBoolean(
  record: Record<string, unknown>,
  field: string,
  fallback: boolean,
): boolean {
  const value = record[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") {
    throw new BadRequestError(`${field} must be a boolean`);
  }
  return value;
}

export function requireBoolean(record: Record<string, unknown>, field: string): boolean {
  const value = record[field];
  if (typeof value !== "boolean") {
    throw new BadRequestError(`${field} must be a boolean`);
  }
  return value;
}

export function parseHttpUrl(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new BadRequestError(`${field} must be an absolute http(s) URL`);
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestError(`${field} must be an absolute http(s) URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BadRequestError(`${field} must use http or https`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new BadRequestError(`${field} must not contain credentials`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

const MEDIA_KINDS: readonly MediaKind[] = [
  "image",
  "video",
  "audio",
  "voice",
  "document",
  "sticker",
];

const SEND_KINDS: readonly string[] = [
  "text",
  "poll",
  "system",
  ...MEDIA_KINDS,
  "media",
];

export function parseStartRequest(
  body: unknown,
  config: SnapchatBridgeConfig,
): StartAccountRequest {
  const record = requireRecord(body);
  const source = record["source"] === undefined ? "snapchat" : record["source"];
  if (source !== "snapchat") {
    throw new BadRequestError("source must be snapchat");
  }
  const rawEventUrl = record["event_url"] ?? config.defaultEventUrl;
  const rawInternalBaseUrl =
    record["internal_base_url"] ?? config.defaultInternalBaseUrl;
  const eventUrl = parseHttpUrl(rawEventUrl, "event_url");
  const internalBaseUrl = parseHttpUrl(rawInternalBaseUrl, "internal_base_url");

  let userId: string | undefined;
  const rawUserId = record["user_id"];
  if (rawUserId !== undefined && rawUserId !== null) {
    if (!isUuid(rawUserId)) {
      throw new BadRequestError("user_id must be a UUID");
    }
    userId = rawUserId;
  }
  if (userId === undefined) {
    userId = userIdFromUrl(eventUrl) ?? userIdFromUrl(internalBaseUrl);
  }

  const credentials = parseStartCredentials(record["credentials"]);
  const accountToken = optionalString(record, "account_token", 4_096);
  if (accountToken !== null && accountToken.length < 8) {
    throw new BadRequestError("account_token is too short");
  }

  const request: StartAccountRequest = {
    source: "snapchat",
    event_url: eventUrl,
    internal_base_url: internalBaseUrl,
    credentials,
  };
  if (userId !== undefined) request.user_id = userId;
  if (accountToken !== null) request.account_token = accountToken;
  return request;
}

function userIdFromUrl(raw: string): string | undefined {
  try {
    const value = new URL(raw).searchParams.get("user_id");
    return value !== null && isUuid(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export interface LoginBody {
  source: "snapchat" | null;
  credentials: Record<string, unknown>;
}

/**
 * Body for the Snapchat login routes. The server relays the stored credential
 * blob and the mobile WebView's harvested cookies; accept credentials nested
 * under `credentials` and/or top-level cookie fields so both the generic server
 * shape and a direct mobile call work.
 */
export function parseLoginBody(body: unknown): LoginBody {
  const record = requireRecord(body);
  const rawSource = record["source"];
  let source: "snapchat" | null = null;
  if (rawSource !== undefined && rawSource !== null) {
    if (rawSource !== "snapchat") {
      throw new BadRequestError("source must be snapchat");
    }
    source = "snapchat";
  }
  const nested = record["credentials"];
  let credentials: Record<string, unknown>;
  if (isRecord(nested)) {
    credentials = { ...nested };
  } else if (nested === undefined || nested === null) {
    credentials = {};
  } else {
    throw new BadRequestError("credentials must be a JSON object");
  }
  // Mobile WebView login handshake fields sent alongside the stored blob must
  // win over stale copies in the vault.
  for (const key of ["cookies", "user_agent", "storage_state"] as const) {
    if (record[key] !== undefined) {
      credentials[key] = record[key];
    }
  }
  return { source, credentials };
}

/** Parse the vaultable cookies from login/verify credentials. */
export function parseLoginVerifyCredentials(
  credentials: Record<string, unknown>,
): SnapchatCredentials {
  return parseCredentials(credentials);
}

export function parseSendRequest(body: unknown): SendRequest {
  const record = requireRecord(body);
  const remoteId = requireString(record, "remote_id", 512);
  const rawKind = requireString(record, "kind", 32);
  if (!SEND_KINDS.includes(rawKind)) {
    throw new BadRequestError(`kind must be one of: ${SEND_KINDS.join(", ")}`);
  }
  const media = parseSendMedia(record["media"]);
  const requestedKind = rawKind === "media" ? null : (rawKind as MessageKind);
  const kind: MessageKind = requestedKind ?? (media?.kind ?? "document");
  const text = optionalString(record, "text", 65_536);
  const replyTo = optionalString(record, "reply_to", 512);
  const threadId = optionalString(record, "thread_id", 512);
  const clientId = optionalString(record, "client_id", 512);
  if (threadId !== null) {
    throw new BadRequestError("Snapchat Web has no thread model");
  }
  if (kind === "text" && text === null && media === null) {
    throw new BadRequestError("text is required for a text message");
  }
  const poll = record["poll"];
  if (kind === "poll" && (poll === undefined || poll === null)) {
    throw new BadRequestError("poll is required for a poll message");
  }

  const request: SendRequest = {
    remote_id: remoteId,
    kind,
    text,
    media,
    reply_to: replyTo,
    view_once: optionalBoolean(record, "view_once", false),
    ephemeral: optionalBoolean(record, "ephemeral", false),
  };
  if (threadId !== null) request.thread_id = threadId;
  if (clientId !== null) request.client_id = clientId;
  return request;
}

function parseSendMedia(value: unknown): SendMediaInput | null {
  if (value === undefined || value === null) return null;
  const record = requireRecord(value);
  const result: SendMediaInput = {
    id: requireString(record, "id", 512),
  };
  const rawKind = record["kind"];
  if (rawKind !== undefined && rawKind !== null) {
    if (typeof rawKind !== "string" || !MEDIA_KINDS.includes(rawKind as MediaKind)) {
      throw new BadRequestError(`media.kind must be one of: ${MEDIA_KINDS.join(", ")}`);
    }
    result.kind = rawKind as MediaKind;
  }
  const mimeType = optionalString(record, "mime_type", 256);
  if (mimeType !== null) result.mime_type = mimeType;
  const fileName = optionalString(record, "file_name", 1_024);
  if (fileName !== null) result.file_name = fileName;
  const duration = record["duration_ms"];
  if (duration !== undefined && duration !== null) {
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) {
      throw new BadRequestError("media.duration_ms must be a non-negative number");
    }
    result.duration_ms = duration;
  }
  const waveform = record["waveform"];
  if (waveform !== undefined && waveform !== null) {
    if (
      !Array.isArray(waveform) ||
      waveform.length > 512 ||
      waveform.some((entry) => typeof entry !== "number" || !Number.isFinite(entry))
    ) {
      throw new BadRequestError("media.waveform must be an array of numbers");
    }
    result.waveform = waveform as number[];
  }
  const voiceNote = record["voice_note"];
  if (voiceNote !== undefined && voiceNote !== null) {
    if (typeof voiceNote !== "boolean") {
      throw new BadRequestError("media.voice_note must be a boolean");
    }
    result.voice_note = voiceNote;
  }
  return result;
}

export function parseReadRequest(body: unknown): ReadRequest {
  const record = body === undefined || body === null ? {} : requireRecord(body);
  const remoteId = requireString(record, "remote_id", 512);
  const rawIds = record["message_remote_ids"];
  let ids: string[] | undefined;
  if (rawIds !== undefined && rawIds !== null) {
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      throw new BadRequestError("message_remote_ids must be a non-empty array");
    }
    if (rawIds.length > 1_000) {
      throw new BadRequestError("message_remote_ids is too large");
    }
    ids = rawIds.map((value) => {
      if (typeof value !== "string" || value.length === 0 || value.length > 512) {
        throw new BadRequestError("message_remote_ids must contain non-empty strings");
      }
      return value;
    });
  }
  const timestamp = optionalString(record, "timestamp", 64);
  const request: ReadRequest = { remote_id: remoteId };
  if (ids !== undefined) request.message_remote_ids = ids;
  request.timestamp = timestamp;
  return request;
}

export function parseTypingRequest(body: unknown): TypingRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 512),
    is_typing: requireBoolean(record, "is_typing"),
  };
}

export function parseDirectorySearchQuery(
  query: Record<string, string | string[] | undefined>,
): DirectorySearchRequest {
  const rawQ = firstString(query["q"]);
  if (rawQ === undefined || rawQ.trim() === "") {
    throw new BadRequestError("q must be a non-empty string");
  }
  if (rawQ.length > 256) throw new BadRequestError("q is too long");
  const rawLimit = firstString(query["limit"]);
  let limit = 20;
  if (rawLimit !== undefined) {
    const parsed = Number.parseInt(rawLimit, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
      throw new BadRequestError("limit must be between 1 and 50");
    }
    limit = parsed;
  }
  return { q: rawQ.trim(), limit };
}

function firstString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export function parseDirectChatRequest(body: unknown): DirectChatRequest {
  const record = requireRecord(body);
  const request: DirectChatRequest = {};
  const remoteId = optionalString(record, "remote_id", 512);
  const userId = optionalString(record, "user_id", 512);
  const username = optionalString(record, "username", 256);
  const phone = optionalString(record, "phone", 64);
  const title = optionalString(record, "title", 512);
  if (remoteId !== null) request.remote_id = remoteId;
  if (userId !== null) request.user_id = userId;
  if (username !== null) request.username = username;
  if (phone !== null) request.phone = phone;
  if (title !== null) request.title = title;
  if (
    request.remote_id === undefined &&
    request.user_id === undefined &&
    request.username === undefined
  ) {
    throw new BadRequestError("remote_id, user_id, or username is required");
  }
  return request;
}
