import type { MetaConfig } from "./config.js";
import { parseCredentials } from "./credentials.js";
import {
  BadRequestError,
  UnsupportedCapabilityError,
} from "./errors.js";
import type {
  DeleteRequest,
  EditRequest,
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
  assertAllowedOrigin,
  isRecord,
  optionalBoolean,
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
  let muted: boolean;
  if (mode === "all") {
    if (
      rawMuted !== undefined &&
      rawMuted !== null &&
      typeof rawMuted !== "boolean"
    ) {
      throw new BadRequestError("muted must be a boolean");
    }
    muted = false;
  } else if (mode === "none") {
    if (
      rawMuted !== undefined &&
      rawMuted !== null &&
      typeof rawMuted !== "boolean"
    ) {
      throw new BadRequestError("muted must be a boolean");
    }
    muted = true;
  } else if (mode === "mentions") {
    if (
      rawMuted !== undefined &&
      rawMuted !== null &&
      typeof rawMuted !== "boolean"
    ) {
      throw new BadRequestError("muted must be a boolean");
    }
    muted = typeof rawMuted === "boolean" ? rawMuted : true;
  } else {
    muted = requireBoolean(record, "muted");
  }
  const rawSeconds = record["seconds"];
  let seconds: number | undefined;
  if (rawSeconds !== undefined && rawSeconds !== null) {
    if (
      typeof rawSeconds !== "number" ||
      !Number.isFinite(rawSeconds) ||
      rawSeconds <= 0
    ) {
      throw new BadRequestError("seconds must be a positive number");
    }
    seconds = Math.round(rawSeconds);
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
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: requireString(record, "message_remote_id", 256),
    emoji,
    remove,
  };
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
  return {
    remote_id: requireString(record, "remote_id", 256),
    message_remote_id: optionalString(record, "message_remote_id", 256),
    option_ids: optionIds,
    ...(optionTexts === null ? {} : { option_texts: optionTexts }),
    poll_id: pollId,
    ...(typeof pollTimestampMs === "number"
      ? { poll_timestamp_ms: pollTimestampMs }
      : {}),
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

/** Kept for route typings that need to read an optional JSON body. */
export function optionalBodyRecord(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  return requireRecord(body);
}


