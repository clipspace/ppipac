import { UnsupportedSourceError, UpstreamError, UnsupportedCapabilityError } from "../errors.js";
import { pollUuid } from "../polls.js";
import type {
  BridgeMessage,
  ChatKind,
  ChatRef,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  DirectorySearchRequest,
  DirectorySearchResult,
  Mention,
  MediaKind,
  MuteRequest,
  MuteResult,
  Poll,
  SendRequest,
  SendResult,
  Source,
} from "../types.js";
import {
  asArray,
  asNumber,
  asRecord,
  asString,
  bool,
  isoFromUnix,
  mediaKindFromMime,
  nowRfc3339,
  num,
  safeFileName,
  str,
  telegramMentionIds,
  withTimeoutSignal,
} from "../util.js";
import { applyVote, normalizePollInput } from "../polls.js";
import { BaseChatSession, boundedLimit, chatRef, makeDirectChatInfo, makeDirectoryContact, type AdapterContext, type ChatAdapter } from "./base.js";
import {
  TelegramUserSession,
  type TelegramUserClientFactory,
} from "./telegram-user.js";


const TELEGRAM_API_BASE = "https://api.telegram.org";

export interface TelegramMediaDescriptor {
  fileId: string;
  kind: MediaKind;
  mimeType: string | null;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export interface NormalizedTelegramMessage {
  chat: ChatRef;
  message: BridgeMessage;
  media: TelegramMediaDescriptor | null;
}

export function telegramChatKind(type: string | null): ChatKind {
  switch (type) {
    case "private":
      return "direct";
    case "group":
    case "supergroup":
      return "group";
    case "channel":
      return "channel";
    default:
      return "unknown";
  }
}

export function telegramChatRef(chat: unknown): ChatRef {
  const record = asRecord(chat) ?? {};
  const remoteId = firstNonNull(str(record, "id"), num(record, "id"));
  const title =
    str(record, "title") ??
    str(record, "username") ??
    [str(record, "first_name"), str(record, "last_name")].filter(Boolean).join(" ") ??
    remoteId ??
    "Telegram";
  return chatRef(remoteId ?? "unknown", title, telegramChatKind(str(record, "type")));
}

function firstNonNull(...values: Array<string | number | null>): string | null {
  for (const value of values) if (value !== null) return String(value);
  return null;
}

function telegramSender(message: unknown): { id: string; name: string } {
  const from = asRecord(asRecord(message)?.["from"]);
  if (from === null) {
    const chat = telegramChatRef(asRecord(message)?.["chat"]);
    return { id: chat.remote_id, name: chat.title };
  }
  const id = firstNonNull(str(from, "id"), num(from, "id")) ?? "unknown";
  const name =
    [str(from, "first_name"), str(from, "last_name")].filter(Boolean).join(" ") ||
    str(from, "username") ||
    "Telegram user";
  return { id, name };
}

function telegramMentions(message: unknown): Mention[] {
  const record = asRecord(message) ?? {};
  const mentions = new Map<string, Mention>();
  for (const key of ["entities", "caption_entities"]) {
    for (const entity of asArray(record[key])) {
      const item = asRecord(entity);
      if (item === null) continue;
      if (str(item, "type") === "text_mention") {
        const user = asRecord(item["user"]);
        const id = firstNonNull(str(user, "id"), num(user, "id"));
        if (id !== null) {
          const name =
            [str(user, "first_name"), str(user, "last_name")].filter(Boolean).join(" ") || null;
          mentions.set(id, { id, name });
        }
      }
    }
  }
  const text = str(record, "text") ?? str(record, "caption") ?? "";
  for (const id of telegramMentionIds(text)) {
    if (!mentions.has(id)) mentions.set(id, { id, name: id.replace(/^@/, "") });
  }
  return [...mentions.values()];
}

export function telegramMediaDescriptor(message: unknown): TelegramMediaDescriptor | null {
  const record = asRecord(message) ?? {};
  const photos = asArray(record["photo"]);
  if (photos.length > 0) {
    const largest = asRecord(photos[photos.length - 1]);
    const fileId = str(largest, "file_id");
    if (fileId !== null) {
      return {
        fileId,
        kind: "image",
        mimeType: "image/jpeg",
        fileName: null,
        width: num(largest, "width"),
        height: num(largest, "height"),
        durationMs: null,
      };
    }
  }
  const sticker = asRecord(record["sticker"]);
  if (sticker !== null) {
    const fileId = str(sticker, "file_id");
    if (fileId !== null) {
      return {
        fileId,
        kind: "sticker",
        mimeType: bool(sticker, "is_video") === true ? "video/webm" : "image/webp",
        fileName: null,
        width: num(sticker, "width"),
        height: num(sticker, "height"),
        durationMs: null,
      };
    }
  }
  for (const [key, fallbackKind] of [
    ["voice", "voice"],
    ["audio", "audio"],
    ["video", "video"],
    ["video_note", "video"],
    ["animation", "video"],
    ["document", "document"],
  ] as const) {
    const item = asRecord(record[key]);
    if (item === null) continue;
    const fileId = str(item, "file_id");
    if (fileId === null) continue;
    const mimeType = str(item, "mime_type");
    const fileName = str(item, "file_name");
    const duration = num(item, "duration");
    return {
      fileId,
      kind: mimeType === null ? fallbackKind : mediaKindFromMime(mimeType, fileName),
      mimeType,
      fileName,
      width: num(item, "width"),
      height: num(item, "height"),
      durationMs: duration === null ? null : Math.round(duration * 1000),
    };
  }
  return null;
}

/** Telegram polls have no stable option ids; index-based ids are used. */
export function normalizeTelegramPoll(raw: unknown): Poll | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const question = str(record, "question");
  const rawOptions = asArray(record["options"]);
  if (question === null || rawOptions.length < 2) return null;
  const options = rawOptions.map((option, index) => {
    const item = asRecord(option);
    return { id: `opt-${index + 1}`, text: str(item, "text") ?? `Option ${index + 1}` };
  });
  const pollId = firstNonNull(str(record, "id"), num(record, "id")) ?? "telegram-poll";
  const closed = bool(record, "is_closed") === true;
  const totals = options.map((option, index) => ({
    option_id: option.id,
    count: num(asRecord(rawOptions[index]), "voter_count") ?? 0,
  }));
  const closeDate = num(record, "close_date");
  return {
    id: pollUuid(pollId),
    question,
    options,
    multiple: bool(record, "allows_multiple_answers") === true,
    anonymous: bool(record, "is_anonymous") !== false,
    expires_at: closeDate === null ? null : isoFromUnix(closeDate),
    closed,
    native: true,
    // Telegram does not disclose individual voters until the poll closes (and
    // never for anonymous polls), so only aggregate counts are known.
    votes: [],
    totals,
  };
}

/** Pure normalization used by tests and the adapter (media handled separately). */
export function normalizeTelegramMessage(message: unknown): NormalizedTelegramMessage | null {
  const record = asRecord(message);
  if (record === null) return null;
  const chat = telegramChatRef(record["chat"]);
  const sender = telegramSender(record);
  const media = telegramMediaDescriptor(record);
  const poll = normalizeTelegramPoll(record["poll"]);
  const text = str(record, "text") ?? str(record, "caption");
  const kind: BridgeMessage["kind"] = poll !== null ? "poll" : media?.kind ?? "text";
  const replyTo = firstNonNull(str(record, "reply_to_message", "message_id"), num(record, "reply_to_message", "message_id"));
  const threadId = firstNonNull(str(record, "message_thread_id"), num(record, "message_thread_id"));
  const remoteId = firstNonNull(str(record, "message_id"), num(record, "message_id"));
  if (remoteId === null) return null;

  return {
    chat,
    media,
    message: {
      remote_id: remoteId,
      sender_remote_id: sender.id,
      sender_name: sender.name,
      timestamp: isoFromUnix(num(record, "date")),
      direction: "incoming",
      kind,
      text: text ?? (poll === null ? null : poll.question),
      media: null,
      reply_to_remote_id: replyTo,
      thread_id: threadId,
      mentions: telegramMentions(record),
      poll,
      status: null,
      historical: false,
      voice_duration_ms: media?.durationMs ?? null,
      waveform: null,
      view_once: bool(record, "has_media_spoiler") === true,
      ephemeral: false,
      expires_at: null,
    },
  };
}

interface PollCacheEntry {
  chatRemoteId: string;
  messageRemoteId: string;
  poll: Poll;
}

class TelegramApi {
  private readonly token: string;
  private readonly apiBase: string;

  constructor(token: string, apiBase: string) {
    this.token = token;
    this.apiBase = apiBase.replace(/\/+$/, "");
  }

  async call<T>(
    method: string,
    payload: Record<string, unknown> | FormData,
    signal?: AbortSignal,
  ): Promise<T> {
    const isForm = payload instanceof FormData;
    let response: Response;
    try {
      response = await fetch(`${this.apiBase}/bot${this.token}/${method}`, {
        method: "POST",
        headers: isForm ? {} : { "content-type": "application/json" },
        body: isForm ? payload : JSON.stringify(payload),
        signal: signal ?? AbortSignal.timeout(30_000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new UpstreamError("telegram", null);
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const ok = asRecord(body)?.["ok"] === true;
    if (!response.ok || !ok) {
      const errorCode = asRecord(body)?.["error_code"];
      throw new UpstreamError(
        "telegram",
        response.status,
        typeof errorCode === "number" ? String(errorCode) : null,
      );
    }
    return asRecord(body)?.["result"] as T;
  }

  async download(fileId: string, signal?: AbortSignal): Promise<{ url: string }> {
    const file = await this.call<unknown>("getFile", { file_id: fileId }, signal);
    const path = str(file, "file_path");
    if (path === null) throw new UpstreamError("telegram", 200, "missing_file_path");
    return { url: `${this.apiBase}/file/bot${this.token}/${path}` };
  }
}

const ALLOWED_UPDATES = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "message_reaction",
  "message_reaction_count",
  "poll",
  "poll_answer",
  "my_chat_member",
  "chat_member",
];

export interface TelegramAdapterOptions {
  /** Tests inject a fake MTProto client; production uses gramjs. */
  userClientFactory?: TelegramUserClientFactory;
}

export class TelegramAdapter implements ChatAdapter {
  readonly source: Source = "telegram";

  constructor(private readonly options: TelegramAdapterOptions = {}) {}

  createSession(context: AdapterContext): BaseChatSession {
    const mode = asString(context.credentials["mode"])?.trim().toLowerCase();
    if (mode === "user") {
      return new TelegramUserSession(context, {
        ...(this.options.userClientFactory !== undefined
          ? { clientFactory: this.options.userClientFactory }
          : {}),
      });
    }
    return new TelegramSession(context);
  }
}

export class TelegramSession extends BaseChatSession {
  private readonly api: TelegramApi;
  private readonly pollCache = new Map<string, PollCacheEntry>();
  /** Direct chats observed from updates; the Bot API cannot enumerate users. */
  private readonly recentDirectChats = new Map<string, { title: string; username: string | null }>();
  private abort: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private offset = 0;
  private botId: string | null = null;

  constructor(context: AdapterContext) {
    super(context);
    const token = asString(context.credentials["bot_token"])?.trim() ?? "";
    if (token === "") {
      throw new Error("telegram credentials require bot_token");
    }
    const apiBase =
      asString(context.credentials["api_base"])?.trim() ||
      asString(context.credentials["api_url"])?.trim() ||
      TELEGRAM_API_BASE;
    this.api = new TelegramApi(token, apiBase);
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.setConnecting();
    try {
      const me = await this.api.call<unknown>("getMe", {});
      this.botId = firstNonNull(str(me, "id"), num(me, "id"));
      const name = str(me, "username") ?? str(me, "first_name");
      this.setConnected(this.botId, name);
      this.context.logger.info(
        { accountId: this.context.accountId, source: "telegram" },
        "telegram bot connected",
      );
    } catch (error) {
      this.setError("telegram authentication failed");
      throw error;
    }

    this.abort = new AbortController();
    this.loop = this.pollLoop(this.abort.signal);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.abort?.abort();
    this.abort = null;
    const loop = this.loop;
    this.loop = null;
    if (loop !== null) await loop.catch(() => undefined);
    if (this.state !== "error") this.setDisconnected();
  }

  override async logout(): Promise<void> {
    await this.api.call("logOut", {}).catch(() => undefined);
    await this.stop();
  }

  private async pollLoop(signal: AbortSignal): Promise<void> {
    let backoff = 1_000;
    while (!this.stopped && !signal.aborted) {
      try {
        const updates = await this.api.call<unknown[]>(
          "getUpdates",
          {
            offset: this.offset,
            timeout: this.context.config.telegramPollTimeoutSec,
            allowed_updates: ALLOWED_UPDATES,
          },
          withTimeoutSignal(
            signal,
            (this.context.config.telegramPollTimeoutSec + 15) * 1000,
          ),
        );
        backoff = 1_000;
        for (const update of asArray(updates)) {
          const updateId = num(update, "update_id");
          if (updateId !== null && updateId >= this.offset) this.offset = updateId + 1;
          await this.handleUpdate(update);
        }
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "telegram",
            error: error instanceof Error ? error.name : "unknown",
          },
          "telegram polling failed; retrying",
        );
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, backoff);
          timer.unref?.();
          signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  private async handleUpdate(update: unknown): Promise<void> {
    const record = asRecord(update);
    if (record === null) return;

    const message = record["message"] ?? record["channel_post"];
    if (message !== undefined) {
      await this.handleMessage(message);
      return;
    }
    const edited = record["edited_message"] ?? record["edited_channel_post"];
    if (edited !== undefined) {
      this.handleEditedMessage(edited);
      return;
    }
    if (record["message_reaction"] !== undefined) {
      this.handleReaction(record["message_reaction"]);
      return;
    }
    if (record["poll_answer"] !== undefined) {
      this.handlePollAnswer(record["poll_answer"]);
      return;
    }
  }

  private async handleMessage(rawMessage: unknown): Promise<void> {
    const normalized = normalizeTelegramMessage(rawMessage);
    if (normalized === null) return;
    const { chat, message, media } = normalized;
    if (chat.kind === "direct") {
      const username = str(rawMessage, "chat", "username");
      this.recentDirectChats.set(chat.remote_id, { title: chat.title, username });
      if (this.recentDirectChats.size > 200) {
        const oldest = this.recentDirectChats.keys().next().value;
        if (oldest !== undefined) this.recentDirectChats.delete(oldest);
      }
    }

    if (media !== null) {
      const file = await this.api.download(media.fileId).catch(() => null);
      if (file !== null) {
        const uploaded = await this.ingestRemoteMedia(file.url, {
          kind: media.kind,
          mimeType: media.mimeType,
          fileName: safeFileName(media.fileName, `${media.fileId}.bin`),
          width: media.width,
          height: media.height,
          durationMs: media.durationMs,
        });
        if (uploaded !== null) message.media = uploaded;
      }
    }

    if (message.poll !== null) {
      this.pollCache.set(message.poll.id, {
        chatRemoteId: chat.remote_id,
        messageRemoteId: message.remote_id,
        poll: message.poll,
      });
    }

    this.context.emit("message", {
      chat,
      message,
      raw_metadata: { update_kind: "telegram" },
    });
  }

  private handleEditedMessage(rawMessage: unknown): void {
    const normalized = normalizeTelegramMessage(rawMessage);
    if (normalized === null) return;
    this.context.emit("message_update", {
      chat_remote_id: normalized.chat.remote_id,
      message_remote_id: normalized.message.remote_id,
      text: normalized.message.text,
      edited_at: normalized.message.timestamp,
      thread_id: normalized.message.thread_id,
      poll: normalized.message.poll,
    });
  }

  private handleReaction(raw: unknown): void {
    const record = asRecord(raw);
    if (record === null) return;
    const chatId = firstNonNull(str(record, "chat", "id"), num(record, "chat", "id"));
    const messageId = firstNonNull(str(record, "message_id"), num(record, "message_id"));
    const user = asRecord(record["user"]);
    const userId = firstNonNull(str(user, "id"), num(user, "id"));
    if (chatId === null || messageId === null || userId === null) return;
    const userName =
      [str(user, "first_name"), str(user, "last_name")].filter(Boolean).join(" ") ||
      str(user, "username") ||
      null;
    const oldSet = reactionEmojis(record["old_reaction"]);
    const newSet = reactionEmojis(record["new_reaction"]);
    const at = isoFromUnix(num(record, "date"));
    for (const emoji of newSet) {
      if (oldSet.has(emoji)) continue;
      this.context.emit("reaction", {
        chat_remote_id: chatId,
        message_remote_id: messageId,
        emoji,
        sender_remote_id: userId,
        sender_name: userName,
        timestamp: at,
        remove: false,
        from_me: this.botId !== null && userId === this.botId,
      });
    }
    for (const emoji of oldSet) {
      if (newSet.has(emoji)) continue;
      this.context.emit("reaction", {
        chat_remote_id: chatId,
        message_remote_id: messageId,
        emoji,
        sender_remote_id: userId,
        sender_name: userName,
        timestamp: at,
        remove: true,
        from_me: this.botId !== null && userId === this.botId,
      });
    }
  }

  private handlePollAnswer(raw: unknown): void {
    const record = asRecord(raw);
    if (record === null) return;
    const pollId = firstNonNull(str(record, "poll_id"), num(record, "poll_id"));
    if (pollId === null) return;
    const cached = this.pollCache.get(pollId);
    if (cached === undefined) return;
    const user = asRecord(record["user"]);
    const voterId = firstNonNull(str(user, "id"), num(user, "id")) ?? "unknown";
    const voterName =
      [str(user, "first_name"), str(user, "last_name")].filter(Boolean).join(" ") ||
      str(user, "username") ||
      null;
    const indexes = asArray(record["option_ids"])
      .map((value) => (typeof value === "number" ? value : null))
      .filter((value): value is number => value !== null);
    const optionIds = indexes
      .map((index) => cached.poll.options[index]?.id)
      .filter((id): id is string => id !== undefined);
    const poll = applyVote(cached.poll, voterId, optionIds, voterName);
    cached.poll = poll;
    this.context.emit("poll_update", {
      chat_remote_id: cached.chatRemoteId,
      message_remote_id: cached.messageRemoteId,
      poll,
    });
  }

  override async send(request: SendRequest): Promise<SendResult> {
    const chatId = request.remote_id;
    if (request.kind === "poll" && request.poll != null) {
      const input = normalizePollInput(request.poll, `poll-${request.remote_id}`);
      const result = await this.api.call<unknown>("sendPoll", {
        chat_id: chatId,
        question: input.question,
        options: input.options.map((option) => ({ text: option.text })),
        is_anonymous: input.anonymous,
        allows_multiple_answers: input.multiple,
        ...telegramOpenPeriod(input.expires_at),
        ...this.replyParams(request.reply_to),
        ...this.threadParams(request.thread_id),
      });
      const messageId = firstNonNull(str(result, "message_id"), num(result, "message_id"));
      const poll = normalizeTelegramPoll(asRecord(result)?.["poll"]);
      if (messageId !== null && poll !== null) {
        this.pollCache.set(poll.id, {
          chatRemoteId: chatId,
          messageRemoteId: messageId,
          poll,
        });
        this.context.emit("poll", {
          chat_remote_id: chatId,
          message_remote_id: messageId,
          poll,
          thread_id: request.thread_id ?? null,
        });
      }
      return { remote_message_id: messageId ?? "unknown", timestamp: nowRfc3339() };
    }

    if (request.media !== null && request.media !== undefined) {
      const fetched = await this.fetchOutgoingMedia(request.media.id);
      const kind = request.media.kind ?? request.kind;
      const method = telegramSendMethod(kind);
      const field = telegramSendField(kind);
      const form = new FormData();
      form.append("chat_id", chatId);
      if (request.text !== null && request.text !== undefined) {
        form.append("caption", request.text);
      }
      if (request.reply_to !== null && request.reply_to !== undefined) {
        const replyId = Number.parseInt(request.reply_to, 10);
        if (Number.isInteger(replyId)) {
          form.append(
            "reply_parameters",
            JSON.stringify({ message_id: replyId, allow_sending_without_reply: true }),
          );
        }
      }
      if (request.thread_id !== null && request.thread_id !== undefined) {
        const thread = Number.parseInt(request.thread_id, 10);
        if (Number.isInteger(thread)) form.append("message_thread_id", String(thread));
      }
      form.append(
        field,
        new Blob([new Uint8Array(fetched.buffer)], {
          type: request.media.mime_type ?? fetched.contentType,
        }),
        safeFileName(request.media.file_name, "file"),
      );
      const result = await this.api.call<unknown>(method, form);
      const messageId = firstNonNull(str(result, "message_id"), num(result, "message_id"));
      return { remote_message_id: messageId ?? "unknown", timestamp: nowRfc3339() };
    }

    const result = await this.api.call<unknown>("sendMessage", {
      chat_id: chatId,
      text: request.text ?? "",
      ...this.replyParams(request.reply_to),
      ...this.threadParams(request.thread_id),
    });
    const messageId = firstNonNull(str(result, "message_id"), num(result, "message_id"));
    return { remote_message_id: messageId ?? "unknown", timestamp: nowRfc3339() };
  }

  override async edit(request: { remote_id: string; message_remote_id: string; text: string }): Promise<void> {
    const messageId = Number.parseInt(request.message_remote_id, 10);
    if (!Number.isInteger(messageId)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    try {
      await this.api.call("editMessageText", {
        chat_id: request.remote_id,
        message_id: messageId,
        text: request.text,
      });
    } catch {
      await this.api.call("editMessageCaption", {
        chat_id: request.remote_id,
        message_id: messageId,
        caption: request.text,
      });
    }
  }

  override async delete(request: {
    remote_id: string;
    message_remote_id: string;
    for_everyone?: boolean;
  }): Promise<void> {
    const messageId = Number.parseInt(request.message_remote_id, 10);
    if (!Number.isInteger(messageId)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    await this.api.call("deleteMessage", {
      chat_id: request.remote_id,
      message_id: messageId,
    });
  }

  override async read(): Promise<void> {
    // Telegram Bot API has no read-receipt endpoint.
    this.unsupported("read receipts");
  }

  override async typing(request: { remote_id: string; is_typing: boolean }): Promise<void> {
    if (!request.is_typing) return;
    await this.api.call("sendChatAction", {
      chat_id: request.remote_id,
      action: "typing",
    });
  }

  override async react(request: {
    remote_id: string;
    message_remote_id: string;
    emoji: string;
    remove?: boolean;
  }): Promise<void> {
    const messageId = Number.parseInt(request.message_remote_id, 10);
    if (!Number.isInteger(messageId)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    await this.api.call("setMessageReaction", {
      chat_id: request.remote_id,
      message_id: messageId,
      reaction: request.remove === true ? [] : [{ type: "emoji", emoji: request.emoji }],
    });
  }

  override async vote(): Promise<void> {
    // Bot API deliberately has no "vote in poll" method.
    throw new UnsupportedCapabilityError(
      "telegram bots cannot vote in native polls; only humans can",
    );
  }

  override async closePoll(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    const messageId = Number.parseInt(request.message_remote_id, 10);
    if (!Number.isInteger(messageId)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    const result = await this.api.call<unknown>("stopPoll", {
      chat_id: request.remote_id,
      message_id: messageId,
    });
    const poll = normalizeTelegramPoll(result);
    if (poll !== null) {
      const cached = this.pollCache.get(poll.id);
      if (cached !== undefined) {
        cached.poll = { ...poll, votes: cached.poll.votes, totals: poll.totals };
        this.context.emit("poll_update", {
          chat_remote_id: cached.chatRemoteId,
          message_remote_id: cached.messageRemoteId,
          poll: cached.poll,
        });
      }
    }
  }

  override async mute(_request: MuteRequest): Promise<MuteResult> {
    // The Bot API has no notify-settings method; the server keeps local state.
    return { applied: false, reason: "unsupported_bot_api" };
  }

  override async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResult> {
    const limit = boundedLimit(request.limit);
    const needle = request.q.trim().toLowerCase();
    const entries = [...this.recentDirectChats.entries()].reverse();
    const contacts: DirectoryContact[] = [];
    for (const [chatId, info] of entries) {
      if (contacts.length >= limit) break;
      if (
        needle !== "" &&
        !info.title.toLowerCase().includes(needle) &&
        !(info.username ?? "").toLowerCase().includes(needle) &&
        !chatId.toLowerCase().includes(needle)
      ) {
        continue;
      }
      contacts.push(
        makeDirectoryContact({
          remote_id: chatId,
          user_id: chatId,
          title: info.title,
          username: info.username,
          existing_chat: true,
        }),
      );
    }
    return { contacts };
  }

  override async resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult> {
    // The Bot API cannot resolve usernames, phone numbers, or arbitrary users
    // and cannot create a private chat. Only chats already observed in updates
    // are usable as direct targets.
    const knownIds = [
      request.user_id,
      request.remote_id,
    ].filter((value): value is string => value !== undefined);
    for (const chatId of knownIds) {
      const known = this.recentDirectChats.get(chatId);
      if (known !== undefined) {
        return {
          chat: makeDirectChatInfo({
            remote_id: chatId,
            title: known.title,
            username: known.username ?? request.username,
          }),
          created: false,
        };
      }
    }
    if (request.username !== undefined) {
      const lowered = request.username.trim().replace(/^@/, "").toLowerCase();
      for (const [chatId, info] of this.recentDirectChats) {
        if (
          (info.username ?? "").toLowerCase() === lowered ||
          info.title.toLowerCase() === lowered
        ) {
          return {
            chat: makeDirectChatInfo({
              remote_id: chatId,
              title: info.title,
              username: info.username,
            }),
            created: false,
          };
        }
      }
    }
    throw new UnsupportedSourceError(
      "telegram bots cannot resolve or start a new direct chat",
    );
  }

  private replyParams(replyTo: string | null | undefined): Record<string, unknown> {
    if (replyTo === null || replyTo === undefined) return {};
    const id = Number.parseInt(replyTo, 10);
    if (!Number.isInteger(id)) return {};
    return {
      reply_parameters: { message_id: id, allow_sending_without_reply: true },
    };
  }

  private threadParams(threadId: string | null | undefined): Record<string, unknown> {
    if (threadId === null || threadId === undefined) return {};
    const id = Number.parseInt(threadId, 10);
    return Number.isInteger(id) ? { message_thread_id: id } : {};
  }
}

function reactionEmojis(raw: unknown): Set<string> {
  const result = new Set<string>();
  for (const item of asArray(raw)) {
    const record = asRecord(item);
    if (record === null) continue;
    const emoji = str(record, "emoji");
    if (emoji !== null) result.add(emoji);
  }
  return result;
}

/**
 * Telegram Bot API only supports auto-close after 5-600 seconds. Longer or
 * shorter requested expiries are omitted rather than silently misrepresented;
 * the poll can still be closed with the poll/close route.
 */
function telegramOpenPeriod(expiresAt: string | null): Record<string, number> {
  if (expiresAt === null) return {};
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return {};
  const seconds = Math.floor((parsed - Date.now()) / 1000);
  if (seconds < 5 || seconds > 600) return {};
  return { open_period: seconds };
}

function telegramSendMethod(kind: string): string {
  switch (kind) {
    case "image":
      return "sendPhoto";
    case "video":
      return "sendVideo";
    case "audio":
      return "sendAudio";
    case "voice":
      return "sendVoice";
    case "sticker":
      return "sendSticker";
    default:
      return "sendDocument";
  }
}

function telegramSendField(kind: string): string {
  switch (kind) {
    case "image":
      return "photo";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "voice":
      return "voice";
    case "sticker":
      return "sticker";
    default:
      return "document";
  }
}

