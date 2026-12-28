import type { MetaConfig } from "./config.js";
import { parseCredentials } from "./credentials.js";
import {
  BadRequestError,
  InvalidRequestError,
  UnsupportedCapabilityError,
} from "./errors.js";
import type {
  DeleteRequest,
  DirectChatRequest,
  EditRequest,
  InstagramCommentRequest,
  InstagramMediaLikeRequest,
  InstagramMediaSaveRequest,
  InstagramMediaSeenRequest,
  LeaveRequest,
  MetaSource,
  MuteMode,
  MuteRequest,
  PollCloseRequest,
  PollInput,
  PollOptionInput,
  PollTotalsInput,
  QuickReply,
  ReactRequest,
  ReadRequest,
  SendMediaInput,
  SendRequest,
  StartRequest,
  TypingRequest,
  VoteRequest,
} from "./types.js";
import {
  normalizeInstagramCommentId,
  normalizeInstagramMediaId,
} from "./instagram-user/browse.js";
import { parseInstagramCommentCursor } from "./instagram-user/comments.js";
import {
  assertAllowedOrigin,
  firstString,
  isRecord,
  optionalBoolean,
  optionalClientId,
  optionalHttpUrl,
  optionalString,
  optionalUuid,
  parseHttpUrl,
  requireBoolean,
  requireRecord,
  requireString,
} from "./validation.js";

const SOURCES: readonly MetaSource[] = ["facebook", "instagram"];
const MEDIA_KINDS = [
  "image",
  "video",
  "audio",
  "voice",
  "document",
  "sticker",
] as const;

export function parseStartRequest(
  body: unknown,
  config: MetaConfig,
): StartRequest {
  const record = requireRecord(body);
  const rawSource = requireString(record, "source", 32);
  if (!SOURCES.includes(rawSource as MetaSource)) {
    throw new BadRequestError("source must be facebook or instagram");
  }
  const source = rawSource as MetaSource;

  const eventUrl = assertAllowedOrigin(
    parseHttpUrl(record["event_url"], "event_url"),
    config.allowedOrigins,
    "event_url",
  );
  const internalBaseUrl = assertAllowedOrigin(
    parseHttpUrl(record["internal_base_url"], "internal_base_url"),
    config.allowedOrigins,
    "internal_base_url",
  );

  return {
    source,
    user_id: optionalUuid(record["user_id"], "user_id"),
    event_url: eventUrl,
    internal_base_url: internalBaseUrl,
    credentials: parseCredentials(record["credentials"], config),
  };
}

export interface LoginBody {
  source: MetaSource;
  credentials: Record<string, unknown>;
  code: string | null;
  password: string | null;
}

/**
 * Body for the two-step sign-in routes. Credentials are relayed from the
 * server's encrypted vault; the bridge only sees them for this request.
 */
export function parseLoginBody(body: unknown, config: MetaConfig): LoginBody {
  const record = requireRecord(body);
  const rawSource = requireString(record, "source", 32);
  if (!SOURCES.includes(rawSource as MetaSource)) {
    throw new BadRequestError("source must be facebook or instagram");
  }
  const credentials = requireRecord(record["credentials"]);
  // Validates the mode, username and (when present) the serialized session.
  parseCredentials(credentials, config);
  return {
    source: rawSource as MetaSource,
    credentials,
    code: optionalString(record, "code", 64),
    password: optionalString(record, "password", 512),
  };
}

export function parseSendRequest(body: unknown): SendRequest {
  const record = requireRecord(body);
  const remoteId = requireString(record, "remote_id", 256);
  const text = optionalString(record, "text", 65_536);
  const media = parseMedia(record["media"]);
  const poll = parsePoll(record["poll"]);
  const threadId = optionalString(record, "thread_id", 256);
  if (threadId !== null) {
    throw new UnsupportedCapabilityError(
      "Meta Messenger/Instagram have no thread model",
    );
  }
  const quickReplies = parseQuickReplies(record["quick_replies"]);
  const template = parseTemplate(record["template"]);
  const clientId = optionalClientId(record);

  if (
    text === null &&
    media === null &&
    poll === null &&
    template === null
  ) {
    throw new BadRequestError(
      "text, media, poll, or template is required",
    );
  }

  return {
    remote_id: remoteId,
    kind: optionalString(record, "kind", 32),
    text,
    media,
    poll,
    reply_to: optionalString(record, "reply_to", 256),
    thread_id: threadId,
    quick_replies: quickReplies,
    template,
    ...(clientId === null ? {} : { client_id: clientId }),
  };
}

function parseMedia(value: unknown): SendMediaInput | null {
  if (value === undefined || value === null) return null;
  const record = requireRecord(value);
  const rawKind = requireString(record, "kind", 32);
  if (!MEDIA_KINDS.includes(rawKind as (typeof MEDIA_KINDS)[number])) {
    throw new BadRequestError(
      `kind must be one of: ${MEDIA_KINDS.join(", ")}`,
    );
  }
  const duration = record["duration_ms"];
  if (
    duration !== undefined &&
    duration !== null &&
    (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0)
  ) {
    throw new BadRequestError("duration_ms must be a non-negative number");
  }
  return {
    id: requireString(record, "id", 256),
    kind: rawKind as SendMediaInput["kind"],
    mime_type: requireString(record, "mime_type", 256),
    file_name: optionalString(record, "file_name", 1_024),
    view_once: optionalBoolean(record, "view_once", false),
    voice_note: optionalBoolean(record, "voice_note", false),
    duration_ms: typeof duration === "number" ? duration : null,
  };
}

function parsePoll(value: unknown): PollInput | null {
  if (value === undefined || value === null) return null;
  const record = requireRecord(value);
  const native = optionalBoolean(record, "native", false);

  const question = requireString(record, "question", 500);
  const rawOptions = record["options"];
  if (!Array.isArray(rawOptions) || rawOptions.length < 2 || rawOptions.length > 10) {
    throw new BadRequestError("options must contain 2 to 10 entries");
  }
  const options: PollOptionInput[] = rawOptions.map((option, index) => {
    if (typeof option === "string") {
      const text = option.trim();
      if (text === "" || text.length > 200) {
        throw new BadRequestError("poll option text must be 1-200 characters");
      }
      return { id: `opt-${index + 1}`, text };
    }
    if (!isRecord(option)) {
      throw new BadRequestError("poll options must be strings or objects");
    }
    return {
      id: optionalString(option, "id", 128) ?? `opt-${index + 1}`,
      text: requireString(option, "text", 200),
    };
  });

  const expiresAt = optionalString(record, "expires_at", 64);
  if (expiresAt !== null && !Number.isFinite(Date.parse(expiresAt))) {
    throw new BadRequestError("expires_at must be an ISO timestamp");
  }

  return {
    id: optionalString(record, "id", 128),
    question,
    options,
    multiple: optionalBoolean(record, "multiple", false),
    anonymous: optionalBoolean(record, "anonymous", false),
    expires_at: expiresAt,
    closed: optionalBoolean(record, "closed", false),
    native,
    totals: parsePollTotals(record["totals"]),
  };
}

function parsePollTotals(value: unknown): PollTotalsInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestError("poll totals must be an array");
  }
  return value.map((item) => {
    if (!isRecord(item)) {
      throw new BadRequestError("poll totals must be objects");
    }
    const count = item["count"];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      throw new BadRequestError("poll total count must be a non-negative integer");
    }
    return {
      option_id: requireString(item, "option_id", 128),
      count,
    };
  });
}

function parseQuickReplies(value: unknown): QuickReply[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestError("quick_replies must be a non-empty array");
  }
  if (value.length > 13) {
    throw new BadRequestError("Meta allows at most 13 quick replies");
  }
  return value.map((item) => {
    const record = requireRecord(item);
    return {
      title: requireString(record, "title", 100),
      payload: requireString(record, "payload", 1_000),
      image_url: optionalHttpUrl(record, "image_url"),
    };
  });
}

function parseTemplate(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    throw new BadRequestError("template must be a JSON object");
  }
  requireString(value, "template_type", 64);
  return value;
}

export function parseEditRequest(body: unknown): EditRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    text: requireString(record, "text", 65_536),
  };
}

export function parseDeleteRequest(body: unknown): DeleteRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    for_everyone: requireBoolean(record, "for_everyone"),
  };
}

export function parseLeaveRequest(body: unknown): LeaveRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
  };
}

export function parseReadRequest(body: unknown): ReadRequest {
  const record = requireRecord(body);
  const rawIds = record["message_remote_ids"];
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new BadRequestError(
      "message_remote_ids must be a non-empty array of strings",
    );
  }
  if (rawIds.length > 1_000) {
    throw new BadRequestError("message_remote_ids is too large");
  }
  const ids = rawIds.map((value) => {
    if (typeof value !== "string" || value.length === 0 || value.length > 256) {
      throw new BadRequestError(
        "message_remote_ids must contain non-empty strings",
      );
    }
    return value;
  });
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_ids: ids,
  };
}

export function parseTypingRequest(body: unknown): TypingRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    is_typing: requireBoolean(record, "is_typing"),
  };
}

const MUTE_MODES: readonly MuteMode[] = ["all", "mentions", "none"];

function parseMuteMode(value: unknown): MuteMode | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !MUTE_MODES.includes(value as MuteMode)) {
    throw new BadRequestError("mode must be all, mentions, or none");
  }
  return value as MuteMode;
}

/**
 * Shared mute body: `chat_id` names the conversation (the server's bridge
 * contract uses `chat_id` for mute even on Meta's otherwise `remote_id`
 * routes). `mode` overrides `muted` when both are present; legacy callers
 * that send only `muted` keep mute/unmute behaviour.
 */
export function parseMuteRequest(body: unknown): MuteRequest {
  const record = requireRecord(body);
  const mode = parseMuteMode(record["mode"]);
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
    if (typeof rawMuted !== "boolean") {
      throw new BadRequestError("muted must be a boolean");
    }
    muted = rawMuted;
  }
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
    chat_id: requireString(record, "chat_id", 256),
    muted,
    ...(seconds === undefined ? {} : { seconds }),
    ...(mode === undefined ? {} : { mode }),
  };
}

export function parseReactRequest(body: unknown): ReactRequest {
  const record = requireRecord(body);
  const remove = optionalBoolean(record, "remove", false);
  const emoji = optionalString(record, "emoji", 64) ?? "";
  if (!remove && emoji === "") {
    throw new BadRequestError("emoji is required unless remove is true");
  }
  const clientId = optionalClientId(record);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    emoji,
    remove,
    ...(clientId === null ? {} : { client_id: clientId }),
  };
}

function parseInstagramMediaId(record: Record<string, unknown>): string {
  const mediaId = requireString(record, "media_id", 256).trim();
  if (normalizeInstagramMediaId(mediaId) === null) {
    throw new BadRequestError(
      "media_id must be an Instagram media pk, id, or shortcode",
    );
  }
  return mediaId;
}

export function parseInstagramMediaLikeRequest(
  body: unknown,
): InstagramMediaLikeRequest {
  const record = requireRecord(body);
  return {
    media_id: parseInstagramMediaId(record),
    liked: optionalBoolean(record, "liked", true),
  };
}

export function parseInstagramMediaSaveRequest(
  body: unknown,
): InstagramMediaSaveRequest {
  const record = requireRecord(body);
  return {
    media_id: parseInstagramMediaId(record),
    saved: optionalBoolean(record, "saved", true),
  };
}

function parseInstagramCommentId(value: string, field: string): string {
  const commentId = normalizeInstagramCommentId(value);
  if (commentId === null) {
    throw new BadRequestError(`${field} must be a numeric Instagram comment id`);
  }
  return commentId;
}

type RawQuery = Record<string, string | string[] | undefined>;

export function parseInstagramCommentsQuery(query: RawQuery): {
  media_id: string;
  cursor: string | null;
} {
  const cursor = firstString(query["cursor"]);
  const hasCursor = cursor !== undefined && cursor.trim() !== "";
  if (hasCursor && parseInstagramCommentCursor(cursor) === null) {
    throw new BadRequestError("cursor is not valid");
  }
  return {
    media_id: parseInstagramMediaId({ media_id: firstString(query["media_id"]) }),
    cursor: hasCursor ? cursor : null,
  };
}

export function parseInstagramCommentRepliesQuery(query: RawQuery): {
  media_id: string;
  comment_id: string;
  cursor: string | null;
} {
  return {
    ...parseInstagramCommentsQuery(query),
    comment_id: parseInstagramCommentId(
      firstString(query["comment_id"]) ?? "",
      "comment_id",
    ),
  };
}

const MAX_COMMENT_CHARACTERS = 2_200;

export function parseInstagramCommentRequest(
  body: unknown,
): InstagramCommentRequest {
  const record = requireRecord(body);
  const rawText = record["text"];
  const text = typeof rawText === "string" ? rawText.trim() : "";
  if (text === "") {
    throw new BadRequestError("text must be a non-empty string");
  }
  if ([...text].length > MAX_COMMENT_CHARACTERS) {
    throw new BadRequestError("text is too long");
  }
  const replyTo = optionalString(record, "reply_to_comment_id", 64);
  return {
    media_id: parseInstagramMediaId(record),
    text,
    reply_to_comment_id:
      replyTo === null
        ? null
        : parseInstagramCommentId(replyTo, "reply_to_comment_id"),
  };
}

const MAX_SEEN_MEDIA = 50;

export function parseInstagramMediaSeenRequest(
  body: unknown,
): InstagramMediaSeenRequest {
  const mediaIds = requireRecord(body)["media_ids"];
  if (
    !Array.isArray(mediaIds) ||
    mediaIds.length === 0 ||
    mediaIds.length > MAX_SEEN_MEDIA
  ) {
    throw new BadRequestError("media_ids must contain 1 to 50 media ids");
  }
  const parsed = mediaIds.map((media_id) => parseInstagramMediaId({ media_id }));
  return { media_ids: [...new Set(parsed)] };
}

export function parseVoteRequest(body: unknown): VoteRequest {
  const record = requireRecord(body);
  const rawOptionIds = record["option_ids"];
  if (!Array.isArray(rawOptionIds) || rawOptionIds.length === 0) {
    throw new BadRequestError("option_ids must be a non-empty array");
  }
  if (rawOptionIds.length > 100) {
    throw new BadRequestError("option_ids is too large");
  }
  const optionIds = rawOptionIds.map((value) => {
    if (typeof value !== "string" || value.length === 0 || value.length > 128) {
      throw new BadRequestError("option_ids must contain non-empty strings");
    }
    return value;
  });
  const optionTexts = optionalStringArray(record["option_texts"], "option_texts", 100, 200);
  const pollId = optionalString(record, "poll_id", 256);
  const pollTimestampMs = record["poll_timestamp_ms"];
  if (
    pollTimestampMs !== undefined &&
    pollTimestampMs !== null &&
    (typeof pollTimestampMs !== "number" ||
      !Number.isFinite(pollTimestampMs) ||
      pollTimestampMs < 0)
  ) {
    throw new BadRequestError("poll_timestamp_ms must be a non-negative number");
  }
  const clientId = optionalClientId(record);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: optionalString(record, "message_remote_id", 256),
    option_ids: optionIds,
    ...(optionTexts === null ? {} : { option_texts: optionTexts }),
    poll_id: pollId,
    ...(typeof pollTimestampMs === "number"
      ? { poll_timestamp_ms: pollTimestampMs }
      : {}),
    ...(clientId === null ? {} : { client_id: clientId }),
  };
}

function optionalStringArray(
  value: unknown,
  field: string,
  maxItems: number,
  maxLength: number,
): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new BadRequestError(`${field} must be an array`);
  }
  return value.map((item) => {
    if (typeof item !== "string" || item.length === 0 || item.length > maxLength) {
      throw new BadRequestError(`${field} must contain non-empty strings`);
    }
    return item;
  });
}

export function parsePollCloseRequest(body: unknown): PollCloseRequest {
  const record = requireRecord(body);
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: optionalString(record, "message_remote_id", 256),
  };
}

/* ------------------------------------------------------------------------- */
/* Directory search and direct chat parsing                                  */
/* ------------------------------------------------------------------------- */

export const DIRECTORY_DEFAULT_LIMIT = 20;
export const DIRECTORY_MAX_LIMIT = 50;
const DIRECTORY_QUERY_MAX_LENGTH = 256;

function firstQueryString(value: unknown): string | undefined | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const first = value[0];
    return typeof first === "string" ? first : null;
  }
  if (value === undefined) return undefined;
  return null;
}

export function parseDirectorySearchQuery(
  raw: unknown,
): { query: string; limit: number } {
  const record =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const rawQuery = firstQueryString(record["q"]);
  if (rawQuery === null) {
    throw new InvalidRequestError("q must be a string");
  }
  const query = (rawQuery ?? "").trim();
  if (query.length > DIRECTORY_QUERY_MAX_LENGTH) {
    throw new InvalidRequestError("q is too long");
  }
  const rawLimit = firstQueryString(record["limit"]);
  if (rawLimit === null) {
    throw new InvalidRequestError("limit must be an integer between 1 and 50");
  }
  let limit = DIRECTORY_DEFAULT_LIMIT;
  if (rawLimit !== undefined && rawLimit.trim() !== "") {
    if (!/^\d+$/.test(rawLimit.trim())) {
      throw new InvalidRequestError("limit must be an integer between 1 and 50");
    }
    const parsed = Number(rawLimit.trim());
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < 1 ||
      parsed > DIRECTORY_MAX_LIMIT
    ) {
      throw new InvalidRequestError("limit must be an integer between 1 and 50");
    }
    limit = parsed;
  }
  return { query, limit };
}

export function parseDirectChatRequest(body: unknown): DirectChatRequest {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new InvalidRequestError("request body must be a JSON object");
  }
  const record = body as Record<string, unknown>;
  const readOptional = (field: string, maxLength: number): string | undefined => {
    const value = record[field];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") {
      throw new InvalidRequestError(`${field} must be a string or null`);
    }
    if (value.length > maxLength) {
      throw new InvalidRequestError(`${field} is too long`);
    }
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  };
  const remoteId = readOptional("remote_id", 512);
  const userId = readOptional("user_id", 512);
  const username = readOptional("username", 256);
  const phone = readOptional("phone", 64);
  const title = readOptional("title", 512);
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
  return {
    ...(remoteId === undefined ? {} : { remote_id: remoteId }),
    ...(userId === undefined ? {} : { user_id: userId }),
    ...(username === undefined ? {} : { username }),
    ...(phone === undefined ? {} : { phone }),
    ...(title === undefined ? {} : { title }),
  };
}

/** Kept for route typings that need to read an optional JSON body. */
export function optionalBodyRecord(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  return requireRecord(body);
}


