import { randomUUID } from "node:crypto";

import type {
  BridgeEventDataMap,
  BridgeEventType,
  EventEnvelope,
  Source,
} from "./types.js";
import { asArray, asRecord, nowRfc3339 } from "./util.js";
import { isUuid } from "./validation.js";
import { isSource } from "./types.js";

/** Minimal pino-compatible logger surface used by the bridge internals. */
export interface LoggerLike {
  debug(obj: Record<string, unknown>, message?: string): void;
  info(obj: Record<string, unknown>, message?: string): void;
  warn(obj: Record<string, unknown>, message?: string): void;
  error(obj: Record<string, unknown>, message?: string): void;
  child?(bindings: Record<string, unknown>): LoggerLike;
}

export interface EventDispatcherOptions {
  token: string;
  retryAttempts: number;
  concurrency?: number;
  queueLimit?: number;
  retryBaseDelayMs?: number;
  maxRetryDelayMs?: number;
  requestTimeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
  logger: LoggerLike;
}

interface DeliveryTask {
  url: string;
  envelope: EventEnvelope;
  failures: number;
}

const DEFAULT_CONCURRENCY = 1;
const DEFAULT_QUEUE_LIMIT = 1000;
const DEFAULT_RETRY_BASE_MS = 250;
const DEFAULT_MAX_RETRY_MS = 8000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** Statuses worth a retry: the request never reached the handler, or it asked us to come back. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

export function createEventEnvelope<T extends BridgeEventType>(
  params: {
    userId: string;
    accountId: string;
    source: Source;
    type: T;
    data: BridgeEventDataMap[T];
    eventId?: string;
    timestamp?: string;
  },
): EventEnvelope<T> {
  return {
    type: params.type,
    user_id: params.userId,
    account_id: params.accountId,
    source: params.source,
    event_id: params.eventId ?? randomUUID(),
    timestamp: params.timestamp ?? nowRfc3339(),
    data: params.data,
  };
}

/**
 * Bounded, at-least-once event delivery queue.
 *
 * Enqueueing is synchronous so network callbacks never wait on the server.
 * Each event keeps its `event_id` across retries so the server can dedupe.
 * Only routing metadata is logged; never event data or content.
 *
 * Delivery is ordered per account by default (`concurrency: 1`). A receipt or
 * reaction can only be applied after the message event that created its row,
 * and with concurrent requests a reaction can overtake its message and be
 * rejected with HTTP 425. Raise `EVENT_CONCURRENCY` only if that trade-off is
 * acceptable. A `425 Too Early` answer means the target row is not there yet;
 * it is retried like a transient failure.
 */
export class EventDispatcher {
  private readonly token: string;
  private readonly retryAttempts: number;
  private readonly concurrency: number;
  private readonly queueLimit: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly maxBytes: number;
  private readonly fetchImpl: typeof fetch;
  private logger: LoggerLike;

  private readonly pending: DeliveryTask[] = [];
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private active = 0;
  private closed = false;

  constructor(options: EventDispatcherOptions) {
    this.token = options.token;
    this.retryAttempts = options.retryAttempts;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    this.queueLimit = options.queueLimit ?? DEFAULT_QUEUE_LIMIT;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxBytes = options.maxBytes ?? 1_048_576;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger;
  }

  setLogger(logger: LoggerLike): void {
    this.logger = logger;
  }

  get size(): number {
    return this.pending.length + this.active;
  }

  /** Returns false when the bounded queue is full or the dispatcher is closed. */
  enqueue(url: string, envelope: EventEnvelope): boolean {
    if (this.closed) return false;
    const invalid = validateEventEnvelope(envelope, this.maxBytes);
    if (invalid !== null) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          accountId: envelope.account_id,
          reason: invalid,
        },
        "invalid event envelope rejected before delivery",
      );
      return false;
    }
    if (this.size >= this.queueLimit) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          accountId: envelope.account_id,
        },
        "event queue is full; dropping event",
      );
      return false;
    }
    this.pending.push({ url, envelope, failures: 0 });
    this.pump();
    return true;
  }

  close(): void {
    this.closed = true;
    this.pending.length = 0;
    for (const timer of this.retryTimers) clearTimeout(timer);
    this.retryTimers.clear();
  }

  private pump(): void {
    if (this.closed) return;
    while (this.active < this.concurrency && this.pending.length > 0) {
      const task = this.pending.shift();
      if (task === undefined) return;
      this.active += 1;
      void this.deliver(task).finally(() => {
        this.active -= 1;
        this.pump();
      });
    }
  }

  private async deliver(task: DeliveryTask): Promise<void> {
    let response: Response | null = null;
    let error: unknown = null;
    try {
      response = await this.fetchImpl(task.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
          "x-bridge-token": this.token,
        },
        body: JSON.stringify(task.envelope),
        // Never let a redirect carry the bridge token to another origin.
        redirect: "error",
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (caught) {
      error = caught;
    }

    if (response !== null && response.ok) {
      this.logger.debug(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          accountId: task.envelope.account_id,
        },
        "event delivered",
      );
      return;
    }

    const status = response?.status ?? null;
    const rejection =
      response === null || (status !== null && status < 400)
        ? null
        : await readRejectionReason(response);

    const retryable =
      response === null ||
      status === null ||
      RETRYABLE_STATUSES.has(status) ||
      status >= 500;

    if (!retryable) {
      this.logger.warn(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          accountId: task.envelope.account_id,
          status,
          errorCode: rejection?.code ?? null,
          reason: rejection?.message ?? null,
        },
        "event rejected by server; dropping",
      );
      return;
    }

    task.failures += 1;
    if (task.failures > this.retryAttempts) {
      const errorName =
        error === null ? null : error instanceof Error ? error.name : "unknown";
      this.logger.error(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          accountId: task.envelope.account_id,
          status,
          errorCode: rejection?.code ?? null,
          reason: rejection?.message ?? null,
          failures: task.failures,
          error: errorName,
        },
        "event delivery failed permanently",
      );
      return;
    }

    const delay = Math.min(
      this.retryBaseDelayMs * 2 ** (task.failures - 1),
      this.maxRetryDelayMs,
    );
    this.logger.warn(
      {
        eventType: task.envelope.type,
        eventId: task.envelope.event_id,
        accountId: task.envelope.account_id,
        status,
        errorCode: rejection?.code ?? null,
        attempt: task.failures,
        retryInMs: delay,
      },
      "event delivery failed; retrying",
    );

    const timer = setTimeout(() => {
      this.retryTimers.delete(timer);
      if (this.closed) return;
      this.pending.push(task);
      this.pump();
    }, delay);
    timer.unref?.();
    this.retryTimers.add(timer);
  }
}

interface RejectionReason {
  code: string | null;
  message: string | null;
}

/** Read the server's error envelope; never let a broken body mask the status. */
async function readRejectionReason(
  response: Response,
): Promise<RejectionReason | null> {
  try {
    const text = (await response.text()).slice(0, 2_000);
    if (text === "") return null;
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const envelope = parsed as { error?: { code?: unknown; message?: unknown } };
    const code = envelope.error?.code;
    const message = envelope.error?.message;
    return {
      code: typeof code === "string" ? code : null,
      message: typeof message === "string" ? message.slice(0, 300) : null,
    };
  } catch {
    return null;
  }
}


/* ------------------------------------------------------------------------- */
/* Event validation                                                          */
/* ------------------------------------------------------------------------- */

const EVENT_TYPES = new Set<string>([
  "connection",
  "chat",
  "message",
  "message_update",
  "message_delete",
  "reaction",
  "receipt",
  "presence",
  "typing",
  "poll",
  "poll_update",
  "contacts",
  "history",
]);

const MEDIA_KINDS = new Set(["image", "video", "audio", "voice", "document", "sticker"]);
const MAX_TEXT = 65_536;

function bounded(value: unknown, field: string, max: number, allowNull = false): string | null {
  if (value === null && allowNull) return null;
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    return `${field} is invalid`;
  }
  return null;
}

function optionalBounded(value: unknown, field: string, max: number): string | null {
  if (value === null || value === undefined) return null;
  return bounded(value, field, max);
}

function numberField(value: unknown, field: string, allowNull = true): string | null {
  if (value === null && allowNull) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return `${field} must be a number`;
  return null;
}

function booleanField(value: unknown, field: string): string | null {
  return typeof value === "boolean" ? null : `${field} must be a boolean`;
}

function validateMediaRef(value: unknown): string | null {
  const media = asRecord(value);
  if (media === null) return "media must be an object";
  const id = bounded(media["id"], "media.id", 512);
  if (id !== null) return id;
  if (!MEDIA_KINDS.has(String(media["kind"]))) return "media.kind is invalid";
  const mime = bounded(media["mime_type"], "media.mime_type", 256);
  if (mime !== null) return mime;
  const name = optionalBounded(media["file_name"], "media.file_name", 1_024);
  if (name !== null) return name;
  for (const field of ["size_bytes", "width", "height", "duration_ms"]) {
    const invalid = numberField(media[field], `media.${field}`);
    if (invalid !== null) return invalid;
  }
  if (media["thumbnail_available"] !== undefined && typeof media["thumbnail_available"] !== "boolean") {
    return "media.thumbnail_available must be a boolean";
  }
  return null;
}

function validatePoll(value: unknown): string | null {
  const poll = asRecord(value);
  if (poll === null) return "poll must be an object";
  const id = bounded(poll["id"], "poll.id", 512);
  if (id !== null) return id;
  const question = bounded(poll["question"], "poll.question", 2_000);
  if (question !== null) return question;
  const options = asArray(poll["options"]);
  if (options.length < 2 || options.length > 10) return "poll.options must contain 2-10 options";
  for (const option of options) {
    const item = asRecord(option);
    if (item === null) return "poll option must be an object";
    const badId = bounded(item["id"], "poll.option.id", 300);
    if (badId !== null) return badId;
    const badText = bounded(item["text"], "poll.option.text", 1_000);
    if (badText !== null) return badText;
  }
  for (const field of ["multiple", "anonymous", "closed", "native"]) {
    const invalid = booleanField(poll[field], `poll.${field}`);
    if (invalid !== null) return invalid;
  }
  const expiry = optionalBounded(poll["expires_at"], "poll.expires_at", 64);
  if (expiry !== null) return expiry;
  const votes = asArray(poll["votes"]);
  if (votes.length > 10_000) return "poll.votes is too large";
  for (const vote of votes) {
    const item = asRecord(vote);
    if (item === null) return "poll.vote must be an object";
    for (const field of ["option_id", "voter_id"]) {
      const invalid = bounded(item[field], `poll.vote.${field}`, 300);
      if (invalid !== null) return invalid;
    }
    const name = optionalBounded(item["voter_name"], "poll.vote.voter_name", 512);
    if (name !== null) return name;
    const at = bounded(item["at"], "poll.vote.at", 64);
    if (at !== null) return at;
  }
  const totals = asArray(poll["totals"]);
  if (totals.length > 10) return "poll.totals is too large";
  for (const total of totals) {
    const item = asRecord(total);
    if (item === null) return "poll.total must be an object";
    const invalidId = bounded(item["option_id"], "poll.total.option_id", 300);
    if (invalidId !== null) return invalidId;
    const count = item["count"];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      return "poll.total.count must be a non-negative integer";
    }
  }
  return null;
}

function validateChat(value: unknown): string | null {
  const chat = asRecord(value);
  if (chat === null) return "chat must be an object";
  const id = bounded(chat["remote_id"], "chat.remote_id", 512);
  if (id !== null) return id;
  const title = bounded(chat["title"], "chat.title", 1_024);
  if (title !== null) return title;
  if (!["direct", "group", "channel", "thread", "unknown"].includes(String(chat["kind"]))) {
    return "chat.kind is invalid";
  }
  return null;
}

function validateMessage(value: unknown): string | null {
  const message = asRecord(value);
  if (message === null) return "message must be an object";
  for (const field of ["remote_id", "sender_remote_id"]) {
    const invalid = bounded(message[field], `message.${field}`, 512);
    if (invalid !== null) return invalid;
  }
  const sender = bounded(message["sender_name"], "message.sender_name", 512);
  if (sender !== null) return sender;
  const text = optionalBounded(message["text"], "message.text", MAX_TEXT);
  if (text !== null) return text;
  const reply = optionalBounded(message["reply_to_remote_id"], "message.reply_to_remote_id", 512);
  if (reply !== null) return reply;
  const thread = optionalBounded(message["thread_id"], "message.thread_id", 512);
  if (thread !== null) return thread;
  const timestamp = bounded(message["timestamp"], "message.timestamp", 64);
  if (timestamp !== null) return timestamp;
  if (!Number.isFinite(Date.parse(String(message["timestamp"])))) {
    return "message.timestamp is invalid";
  }
  if (!["incoming", "outgoing"].includes(String(message["direction"]))) {
    return "message.direction is invalid";
  }
  if (!["text", "poll", "system", ...MEDIA_KINDS].includes(String(message["kind"]))) {
    return "message.kind is invalid";
  }
  if (message["media"] !== null && message["media"] !== undefined) {
    const invalid = validateMediaRef(message["media"]);
    if (invalid !== null) return invalid;
  }
  if (message["poll"] !== null && message["poll"] !== undefined) {
    const invalid = validatePoll(message["poll"]);
    if (invalid !== null) return invalid;
  }
  const mentions = asArray(message["mentions"]);
  if (mentions.length > 100) return "message.mentions is too large";
  for (const mention of mentions) {
    const item = asRecord(mention);
    if (item === null) return "mention must be an object";
    const invalid = bounded(item["id"], "mention.id", 512);
    if (invalid !== null) return invalid;
    const name = optionalBounded(item["name"], "mention.name", 512);
    if (name !== null) return name;
  }
  const duration = numberField(message["voice_duration_ms"], "message.voice_duration_ms");
  if (duration !== null) return duration;
  const waveform = message["waveform"];
  if (waveform !== null && waveform !== undefined) {
    if (!Array.isArray(waveform) || waveform.length > 512) return "message.waveform is invalid";
    if (waveform.some((sample) => typeof sample !== "number" || !Number.isFinite(sample))) {
      return "message.waveform is invalid";
    }
  }
  for (const field of ["view_once", "ephemeral", "historical"]) {
    if (message[field] !== undefined && typeof message[field] !== "boolean") {
      return `message.${field} must be a boolean`;
    }
  }
  return null;
}

function validateEventData(type: string, data: unknown): string | null {
  const record = asRecord(data);
  if (record === null) return "data must be an object";
  switch (type) {
    case "message": {
      const chat = validateChat(record["chat"]);
      return chat ?? validateMessage(record["message"]);
    }
    case "poll":
    case "poll_update": {
      const chatId = bounded(record["chat_remote_id"], "chat_remote_id", 512);
      if (chatId !== null) return chatId;
      const messageId = bounded(record["message_remote_id"], "message_remote_id", 512);
      if (messageId !== null) return messageId;
      return validatePoll(record["poll"]);
    }
    case "message_update": {
      const chatId = bounded(record["chat_remote_id"], "chat_remote_id", 512);
      if (chatId !== null) return chatId;
      const messageId = bounded(record["message_remote_id"], "message_remote_id", 512);
      if (messageId !== null) return messageId;
      const text = optionalBounded(record["text"], "text", MAX_TEXT);
      if (text !== null) return text;
      const edited = bounded(record["edited_at"], "edited_at", 64);
      if (edited !== null) return edited;
      if (record["poll"] !== null && record["poll"] !== undefined) return validatePoll(record["poll"]);
      return null;
    }
    case "message_delete": {
      for (const field of ["chat_remote_id", "message_remote_id"]) {
        const invalid = bounded(record[field], field, 512);
        if (invalid !== null) return invalid;
      }
      return bounded(record["deleted_at"], "deleted_at", 64);
    }
    case "reaction": {
      for (const field of ["chat_remote_id", "message_remote_id", "sender_remote_id"]) {
        const invalid = bounded(record[field], field, 512);
        if (invalid !== null) return invalid;
      }
      return bounded(record["emoji"], "emoji", 64) ?? booleanField(record["remove"], "remove");
    }
    case "receipt": {
      const chatId = bounded(record["chat_remote_id"], "chat_remote_id", 512);
      if (chatId !== null) return chatId;
      const ids = asArray(record["message_remote_ids"]);
      if (ids.length > 1_000) return "message_remote_ids is too large";
      for (const id of ids) {
        const invalid = bounded(id, "message_remote_ids[]", 512);
        if (invalid !== null) return invalid;
      }
      if (!["sent", "delivered", "read"].includes(String(record["status"]))) {
        return "receipt.status is invalid";
      }
      return bounded(record["timestamp"], "timestamp", 64);
    }
    case "presence": {
      const sender = bounded(record["sender_remote_id"], "sender_remote_id", 512);
      if (sender !== null) return sender;
      if (!["online", "offline", "away", "dnd"].includes(String(record["status"]))) {
        return "presence.status is invalid";
      }
      return bounded(record["timestamp"], "timestamp", 64);
    }
    case "typing": {
      for (const field of ["chat_remote_id", "sender_remote_id"]) {
        const invalid = bounded(record[field], field, 512);
        if (invalid !== null) return invalid;
      }
      return booleanField(record["is_typing"], "is_typing");
    }
    case "connection": {
      if (!["disconnected", "connecting", "connected", "error"].includes(String(record["state"]))) {
        return "connection.state is invalid";
      }
      return optionalBounded(record["last_error"], "last_error", 1_024);
    }
    case "chat": {
      const id = bounded(record["remote_id"], "remote_id", 512);
      if (id !== null) return id;
      return bounded(record["title"], "title", 1_024);
    }
    case "contacts": {
      const contacts = asArray(record["contacts"]);
      if (contacts.length > 10_000) return "contacts is too large";
      return null;
    }
    case "history": {
      if (asArray(record["messages"]).length > 1_000) return "history.messages is too large";
      if (asArray(record["chats"]).length > 5_000) return "history.chats is too large";
      if (asArray(record["contacts"]).length > 10_000) return "history.contacts is too large";
      return null;
    }
    default:
      return "unknown event type";
  }
}

/** Returns a short reason when an envelope must not be delivered. */
export function validateEventEnvelope(
  envelope: EventEnvelope,
  maxBytes = 1_048_576,
): string | null {
  if (!EVENT_TYPES.has(envelope.type)) return "unknown event type";
  if (!isUuid(envelope.user_id)) return "user_id must be a UUID";
  if (!isUuid(envelope.account_id)) return "account_id must be a UUID";
  if (!isUuid(envelope.event_id)) return "event_id must be a UUID";
  if (!isSource(envelope.source)) return "source is invalid";
  const timestamp = Date.parse(envelope.timestamp);
  if (!Number.isFinite(timestamp)) return "timestamp is invalid";
  if (timestamp > Date.now() + 10 * 60_000) return "timestamp is too far in the future";
  const dataError = validateEventData(envelope.type, envelope.data);
  if (dataError !== null) return dataError;
  try {
    const bytes = Buffer.byteLength(JSON.stringify(envelope), "utf8");
    if (bytes > maxBytes) return "envelope is too large";
  } catch {
    return "envelope is not serializable";
  }
  return null;
}

