import { BadRequestError, InvalidRequestError } from "./errors.js";
import type {
  DeleteRequest,
  DirectChatRequest,
  DirectorySearchRequest,
  EditRequest,
  LeaveRequest,
  MediaKind,
  MessageKind,
  MuteMode,
  MuteRequest,
  PollCloseRequest,
  PollInput,
  PollInputOption,
  ReactRequest,
  ReadRequest,
  SendMediaInput,
  SendRequest,
  Source,
  StartAccountRequest,
  TypingRequest,
  VoteRequest,
} from "./types.js";
import { isSource } from "./types.js";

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

/** Optional client_id bounded to 200 Unicode code points (matching the server). */
export function optionalClientId(
  record: Record<string, unknown>,
): string | null {
  const value = record["client_id"];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new BadRequestError("client_id must be a string or null");
  }
  const trimmed = value.trim();
  if ([...trimmed].length > 200) {
    throw new BadRequestError("client_id is too long");
  }
  return trimmed === "" ? null : trimmed;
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

/** Validate an absolute http(s) URL and return it without a trailing slash. */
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

/** Accepted send kinds. `media` is an alias resolved from media.kind. */
const SEND_KINDS: readonly string[] = [
  "text",
  "poll",
  "system",
  ...MEDIA_KINDS,
  "media",
];

export function parseStartRequest(body: unknown): StartAccountRequest {
  const record = requireRecord(body);
  const rawSource = record["source"];
  if (!isSource(rawSource)) {
    throw new BadRequestError("source must be telegram, discord, slack, or matrix");
  }
  const source: Source = rawSource;
  const eventUrl = parseHttpUrl(record["event_url"], "event_url");
  const internalBaseUrl = parseHttpUrl(record["internal_base_url"], "internal_base_url");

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

  const credentials = record["credentials"];
  if (!isRecord(credentials)) {
    throw new BadRequestError("credentials must be a JSON object");
  }
  validateCredentialBlob(credentials);

  const accountToken = optionalString(record, "account_token", 4_096);
  if (accountToken !== null && accountToken.length < 8) {
    throw new BadRequestError("account_token is too short");
  }

  const request: StartAccountRequest = {
    source,
    event_url: eventUrl,
    internal_base_url: internalBaseUrl,
    credentials,
  };
  if (userId !== undefined) request.user_id = userId;
  if (accountToken !== null) request.account_token = accountToken;
  return request;
}

/** Bound the plaintext credential blob before adapters touch it. */
function validateCredentialBlob(credentials: Record<string, unknown>): void {
  const keys = Object.keys(credentials);
  if (keys.length > 32) throw new BadRequestError("credentials has too many fields");
  let serialized: string;
  try {
    serialized = JSON.stringify(credentials);
  } catch {
    throw new BadRequestError("credentials is not serializable");
  }
  if (serialized.length > 16_384) throw new BadRequestError("credentials is too large");

  const visit = (value: unknown, depth: number): void => {
    if (depth > 3) throw new BadRequestError("credentials is too deeply nested");
    if (value === null || typeof value === "boolean") return;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new BadRequestError("credentials contains an invalid number");
      return;
    }
    if (typeof value === "string") {
      if (value.length > 4_096) throw new BadRequestError("credentials contains an overlong value");
      return;
    }
    if (Array.isArray(value)) {
      if (value.length > 64) throw new BadRequestError("credentials contains an overlong array");
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (isRecord(value)) {
      const nestedKeys = Object.keys(value);
      if (nestedKeys.length > 32) throw new BadRequestError("credentials contains an overlong object");
      for (const key of nestedKeys) {
        if (key.length > 64) throw new BadRequestError("credentials contains an overlong key");
        visit(value[key], depth + 1);
      }
      return;
    }
    throw new BadRequestError("credentials contains an unsupported value");
  };
  visit(credentials, 0);

  for (const key of keys) {
    if (key.length > 64) throw new BadRequestError("credentials contains an overlong key");
  }
}

function userIdFromUrl(raw: string): string | undefined {
  try {
    const value = new URL(raw).searchParams.get("user_id");
    return value !== null && isUuid(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function parseSendRequest(body: unknown): SendRequest {
  const record = requireRecord(body);
  const rawKind = requireString(record, "kind", 32);
  if (!SEND_KINDS.includes(rawKind)) {
    throw new BadRequestError(`kind must be one of: ${SEND_KINDS.join(", ")}`);
  }
  const media = parseSendMedia(record["media"]);
  const requestedKind = rawKind === "media" ? null : (rawKind as MessageKind);
  let kind: MessageKind = requestedKind ?? (media?.kind ?? "document");
  if (
    media !== null &&
    (media.voice_note === true || requestedKind === "voice") &&
    (media.kind === undefined || media.kind === "audio")
  ) {
    media.kind = "voice";
  }
  if (media?.kind === "voice" && (kind === "audio" || kind === "document")) {
    kind = "voice";
  }
  const poll = record["poll"] === undefined || record["poll"] === null
    ? null
    : parsePollInput(record["poll"]);
  const text = optionalString(record, "text", 65_536);

  if (kind === "poll" && poll === null) {
    throw new BadRequestError("poll is required when kind is poll");
  }
  if (kind !== "poll" && poll !== null) {
    throw new BadRequestError("poll is only valid when kind is poll");
  }
  if (kind !== "text" && kind !== "poll" && kind !== "system" && media === null) {
    throw new BadRequestError("media is required for media kinds");
  }
  if (kind === "text" && text === null && media === null) {
    throw new BadRequestError("text or media is required");
  }

  const replyTo = optionalString(record, "reply_to", 512) ??
    optionalString(record, "reply_to_remote_id", 512);
  const clientId = optionalClientId(record);

  return {
    remote_id: requireString(record, "remote_id", 512),
    kind,
    text,
    media,
    poll,
    reply_to: replyTo,
    thread_id: optionalString(record, "thread_id", 512),
    view_once: optionalBoolean(record, "view_once", false),
    ephemeral: optionalBoolean(record, "ephemeral", false),
    ...(clientId === null ? {} : { client_id: clientId }),
  };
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
      waveform.some((value) => typeof value !== "number" || !Number.isFinite(value))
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

export function parsePollInput(value: unknown): PollInput {
  const record = requireRecord(value);
  const question = requireString(record, "question", 2_000);
  const rawOptions = record["options"];
  if (!Array.isArray(rawOptions) || rawOptions.length < 2 || rawOptions.length > 10) {
    throw new BadRequestError("poll.options must contain 2-10 options");
  }
  const options: PollInputOption[] = rawOptions.map((option) => {
    if (typeof option === "string") {
      if (option.length === 0 || option.length > 300) {
        throw new BadRequestError("poll options must be 1-300 characters");
      }
      return { text: option };
    }
    if (isRecord(option)) {
      const text = requireString(option, "text", 300);
      const id = optionalString(option, "id", 128);
      return id === null ? { text } : { id, text };
    }
    throw new BadRequestError("poll options must be strings or {id,text} objects");
  });

  const poll: PollInput = {
    question,
    options,
    multiple: optionalBoolean(record, "multiple", false),
    anonymous: optionalBoolean(record, "anonymous", true),
  };
  const id = optionalString(record, "id", 128);
  if (id !== null) poll.id = id;
  const expiresAt = optionalString(record, "expires_at", 64);
  poll.expires_at = expiresAt;
  return poll;
}

export function parseEditRequest(body: unknown): EditRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 512),
    message_remote_id: requireString(record, "message_remote_id", 512),
    text: requireString(record, "text", 65_536),
  };
}

export function parseDeleteRequest(body: unknown): DeleteRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 512),
    message_remote_id: requireString(record, "message_remote_id", 512),
    for_everyone: optionalBoolean(record, "for_everyone", true),
  };
}

export function parseLeaveRequest(body: unknown): LeaveRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 512),
  };
}

export function parseReadRequest(body: unknown): ReadRequest {
  const record = requireRecord(body);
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
  if (ids === undefined && timestamp === null) {
    throw new BadRequestError("message_remote_ids or timestamp is required");
  }
  const request: ReadRequest = { remote_id: requireString(record, "remote_id", 512) };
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

export function parseReactRequest(body: unknown): ReactRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 512),
    message_remote_id: requireString(record, "message_remote_id", 512),
    emoji: requireString(record, "emoji", 64),
    remove: optionalBoolean(record, "remove", false),
  };
}

export function parseVoteRequest(body: unknown): VoteRequest {
  const record = requireRecord(body);
  const raw = record["option_ids"];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 10) {
    throw new BadRequestError("option_ids must be a non-empty array");
  }
  const optionIds = raw.map((value) => {
    if (typeof value !== "string" || value.length === 0 || value.length > 300) {
      throw new BadRequestError("option_ids must contain non-empty strings");
    }
    return value;
  });
  return {
    remote_id: requireString(record, "remote_id", 512),
    message_remote_id: requireString(record, "message_remote_id", 512),
    option_ids: optionIds,
    poll_id: optionalString(record, "poll_id", 512),
  };
}

export function parseMuteRequest(body: unknown): MuteRequest {
  const record = requireRecord(body);
  const chatId = requireString(record, "chat_id", 512);
  const rawMode = record["mode"];
  let mode: MuteMode | undefined;
  if (rawMode !== undefined && rawMode !== null) {
    if (rawMode !== "all" && rawMode !== "mentions" && rawMode !== "none") {
      throw new BadRequestError("mode must be one of: all, mentions, none");
    }
    mode = rawMode;
  }
  const rawMuted = record["muted"];
  if (rawMuted !== undefined && typeof rawMuted !== "boolean") {
    throw new BadRequestError("muted must be a boolean");
  }
  let muted: boolean;
  if (mode === "all") {
    muted = false;
  } else if (mode === "none") {
    muted = true;
  } else if (mode === "mentions") {
    muted = typeof rawMuted === "boolean" ? rawMuted : true;
  } else {
    // Legacy bridge shape from the Rust server: {chat_id, muted, seconds?}.
    if (typeof rawMuted !== "boolean") {
      throw new BadRequestError("muted must be a boolean");
    }
    muted = rawMuted;
  }
  const effectiveMode: MuteMode = mode ?? (muted ? "none" : "all");
  const rawSeconds = record["seconds"];
  let seconds: number | undefined;
  if (rawSeconds !== undefined) {
    if (
      typeof rawSeconds !== "number" ||
      !Number.isSafeInteger(rawSeconds) ||
      rawSeconds < 1
    ) {
      throw new BadRequestError("seconds must be a positive integer");
    }
    seconds = rawSeconds;
  }
  if (!muted && seconds !== undefined) {
    throw new BadRequestError("seconds is only valid when muting");
  }
  return {
    chat_id: chatId,
    mode: effectiveMode,
    ...(seconds === undefined ? {} : { seconds }),
  };
}

export function parsePollCloseRequest(body: unknown): PollCloseRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 512),
    message_remote_id: requireString(record, "message_remote_id", 512),
  };
}

/* ------------------------------------------------------------------------- */
/* Directory search and direct chats                                         */
/* ------------------------------------------------------------------------- */

function optionalTrimmedString(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
): string | undefined {
  const value = record[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new InvalidRequestError(`${field} must be a string`);
  }
  if (value.length > maxLength) {
    throw new InvalidRequestError(`${field} is too long`);
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/** Parse `GET /accounts/:accountId/directory/search?q=&limit=`. */
export function parseDirectorySearchQuery(query: unknown): DirectorySearchRequest {
  const record = isRecord(query) ? query : {};
  const rawQ = record["q"];
  let q = "";
  if (rawQ !== undefined && rawQ !== null) {
    if (typeof rawQ !== "string") {
      throw new InvalidRequestError("q must be a string");
    }
    if (rawQ.length > 256) {
      throw new InvalidRequestError("q is too long");
    }
    q = rawQ.trim();
  }
  const rawLimit = record["limit"];
  let limit = 20;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== "") {
    if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit)) {
      throw new InvalidRequestError("limit must be an integer between 1 and 50");
    }
    limit = Number.parseInt(rawLimit, 10);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      throw new InvalidRequestError("limit must be an integer between 1 and 50");
    }
  }
  return { q, limit };
}

/** Parse `POST /accounts/:accountId/chats/direct`. */
export function parseDirectChatRequest(body: unknown): DirectChatRequest {
  if (!isRecord(body)) {
    throw new InvalidRequestError("request body must be a JSON object");
  }
  const record = body;
  const remoteId = optionalTrimmedString(record, "remote_id", 512);
  const userId = optionalTrimmedString(record, "user_id", 512);
  const username = optionalTrimmedString(record, "username", 256);
  const phone = optionalTrimmedString(record, "phone", 64);
  const title = optionalTrimmedString(record, "title", 512);
  if (
    remoteId === undefined &&
    userId === undefined &&
    username === undefined &&
    phone === undefined
  ) {
    throw new InvalidRequestError(
      "one of remote_id, user_id, username, or phone is required",
    );
  }
  if (
    phone !== undefined &&
    (remoteId !== undefined || userId !== undefined || username !== undefined)
  ) {
    throw new InvalidRequestError(
      "phone cannot be combined with remote_id, user_id, or username",
    );
  }
  const request: DirectChatRequest = {};
  if (remoteId !== undefined) request.remote_id = remoteId;
  if (userId !== undefined) request.user_id = userId;
  if (username !== undefined) request.username = username;
  if (phone !== undefined) request.phone = phone;
  if (title !== undefined) request.title = title;
  return request;
}

/* ------------------------------------------------------------------------- */
/* Interactive login                                                         */
/* ------------------------------------------------------------------------- */

export interface ParsedLoginRequest {
  /** The server always sends this; omitting it falls back to heuristics. */
  source: Source | null;
  credentials: Record<string, unknown>;
  code?: string;
  password?: string;
  /** Captcha token solved in the app's browser; forwarded once, never stored. */
  captcha?: string;
}

function parseLoginSource(record: Record<string, unknown>): Source | null {
  const raw = record["source"];
  if (raw === undefined || raw === null) return null;
  if (!isSource(raw)) {
    throw new BadRequestError("source must be telegram, discord, slack, or matrix");
  }
  return raw;
}

function parseLoginCredentials(record: Record<string, unknown>): Record<string, unknown> {
  const credentials = record["credentials"];
  if (!isRecord(credentials)) {
    throw new BadRequestError("credentials must be a JSON object");
  }
  validateCredentialBlob(credentials);
  return credentials;
}

export function parseLoginStartRequest(body: unknown): ParsedLoginRequest {
  const record = requireRecord(body);
  return {
    source: parseLoginSource(record),
    credentials: parseLoginCredentials(record),
  };
}

export function parseLoginVerifyRequest(body: unknown): ParsedLoginRequest {
  const record = requireRecord(body);
  const request: ParsedLoginRequest = {
    source: parseLoginSource(record),
    credentials: parseLoginCredentials(record),
  };
  const code = optionalString(record, "code", 64);
  if (code !== null) request.code = code;
  const password = optionalString(record, "password", 1_024);
  if (password !== null) request.password = password;
  // hCaptcha tokens are long; Discord accepts them only as a header.
  const captcha = optionalString(record, "captcha", 16_384);
  if (captcha !== null) request.captcha = captcha;
  return request;
}

/**
 * Starting a QR sign-in only needs the source: the bridge mints the code and
 * the person's phone confirms it. An absent body is allowed so a running
 * account can restart the handshake without any payload.
 */
export function parseLoginQrStartRequest(body: unknown): { source: Source | null } {
  if (body === undefined || body === null) return { source: null };
  return { source: parseLoginSource(requireRecord(body)) };
}
