//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Telegram MTProto user session (Beeper-style: the bridge signs in as the
 * person's own account, not as a bot).
 *
 * gramjs (`telegram`) is the only network client here; everything above the
 * `TelegramUserClient` seam is plain objects so unit tests can run a fake
 * MTProto client with no sockets. Credentials are never logged.
 */
import { Api, TelegramClient, password as gramPassword } from "telegram";
import { EditedMessage } from "telegram/events/EditedMessage.js";
import { Raw } from "telegram/events/index.js";
import { NewMessage } from "telegram/events/index.js";
import { StringSession } from "telegram/sessions/index.js";

import {
  BadRequestError,
  BridgeError,
  InvalidRequestError,
  NotFoundError,
  UnsupportedError,
  UpstreamError,
  UnsupportedCapabilityError,
  rethrowIfRateLimited,
} from "../errors.js";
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
  MediaRef,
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
  safeFileName,
  str,
  telegramMentionIds,
} from "../util.js";
import { BaseChatSession, boundedLimit, chatRef, makeDirectChatInfo, makeDirectoryContact, type AdapterContext, type ChatAdapter } from "./base.js";

/** How many dialogs and historical messages are replayed right after login. */
const DIALOG_LIMIT = 100;
const HISTORY_DIALOG_LIMIT = 25;
const HISTORY_MESSAGE_LIMIT = 5;

/* ------------------------------------------------------------------------- */
/* Credentials                                                               */
/* ------------------------------------------------------------------------- */

export interface TelegramUserCredentials {
  phone: string;
  apiId: number;
  apiHash: string;
  /** MTProto `StringSession`; absent until the interactive login completes. */
  session: string | null;
}

function requiredString(
  credentials: Record<string, unknown>,
  field: string,
): string {
  const value = asString(credentials[field])?.trim() ?? "";
  if (value === "") {
    throw new BadRequestError(`telegram user credentials require ${field}`);
  }
  return value;
}

export function parseTelegramUserCredentials(
  credentials: Record<string, unknown>,
): TelegramUserCredentials {
  const phone = requiredString(credentials, "phone");
  const apiHash = requiredString(credentials, "api_hash");
  const rawApiId = credentials["api_id"];
  const apiId =
    typeof rawApiId === "number"
      ? rawApiId
      : Number.parseInt(asString(rawApiId)?.trim() ?? "", 10);
  if (!Number.isSafeInteger(apiId) || apiId <= 0) {
    throw new BadRequestError("telegram user credentials require a numeric api_id");
  }
  const session = asString(credentials["session"])?.trim();
  return {
    phone,
    apiId,
    apiHash,
    session: session === undefined || session === "" ? null : session,
  };
}

/** Avoid putting the full phone number in status text or logs. */
export function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "your phone";
  return `${trimmed.slice(0, 3)}…${trimmed.slice(-2)}`;
}

/* ------------------------------------------------------------------------- */
/* Client seam                                                               */
/* ------------------------------------------------------------------------- */

export interface TelegramUserDialog {
  id: string;
  title: string;
  kind: ChatKind;
  unreadCount: number;
  lastMessage: unknown | null;
  lastMessageAt: string | null;
  /** Known profile fields for direct peers; optional for test doubles. */
  username?: string;
  phone?: string;
  bot?: boolean;
}

/** One human user returned by a Telegram directory lookup. */
export interface TelegramUserLookup {
  id: string;
  title: string;
  username?: string;
  phone?: string;
  bot?: boolean;
}

export interface TelegramUserHandlers {
  newMessage(raw: unknown): void;
  editedMessage(raw: unknown): void;
  deletedMessages(chatId: string | null, messageIds: string[]): void;
  readReceipt(chatId: string, maxId: number): void;
  typing(chatId: string, senderId: string, isTyping: boolean): void;
  reaction(
    chatId: string,
    messageId: string,
    emoji: string,
    remove: boolean,
    fromMe: boolean,
  ): void;
}

export interface TelegramUserOutgoingMedia {
  buffer: Buffer;
  kind: MediaKind;
  mimeType: string;
  fileName: string | null;
}

export interface TelegramUserDownloadedMedia {
  buffer: Buffer;
  kind: MediaKind;
  mimeType: string;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export interface TelegramUserClient {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  logOut(): Promise<void>;
  getMe(): Promise<{ id: string; displayName: string | null }>;
  getDialogs(limit: number): Promise<TelegramUserDialog[]>;
  getHistory(chatId: string, limit: number): Promise<unknown[]>;
  addHandlers(handlers: TelegramUserHandlers): void;
  saveSession(): string;

  /* Interactive login (shared with the manager's login flow). */
  sendCode(phone: string): Promise<{ phoneCodeHash: string }>;
  signIn(phone: string, phoneCodeHash: string, code: string): Promise<void>;
  checkPassword(password: string): Promise<void>;

  /* Directory search and direct-chat lookup (MTProto user sessions). */
  searchDirectory?(query: string, limit: number): Promise<TelegramUserLookup[]>;
  resolveDirectoryUser?(input: {
    id?: string;
    username?: string;
    phone?: string;
  }): Promise<TelegramUserLookup | null>;

  /* Actions. */
  sendText(
    chatId: string,
    text: string,
    replyTo: string | null,
  ): Promise<{ id: string; timestamp: string }>;
  sendMedia(
    chatId: string,
    media: TelegramUserOutgoingMedia,
    caption: string | null,
    replyTo: string | null,
  ): Promise<{ id: string; timestamp: string }>;
  editText(chatId: string, messageId: string, text: string): Promise<void>;
  deleteMessages(chatId: string, messageIds: string[]): Promise<void>;
  markRead(chatId: string, messageIds: string[]): Promise<void>;
  setTyping(chatId: string, isTyping: boolean): Promise<void>;
  setMute(chatId: string, muted: boolean, seconds?: number): Promise<void>;
  setReaction(
    chatId: string,
    messageId: string,
    emoji: string,
    remove: boolean,
  ): Promise<void>;
  vote(chatId: string, messageId: string, optionIndexes: number[]): Promise<void>;
  downloadMedia(raw: unknown): Promise<TelegramUserDownloadedMedia | null>;
}

export interface TelegramUserClientOptions {
  apiId: number;
  apiHash: string;
  session?: string;
}

export type TelegramUserClientFactory = (
  options: TelegramUserClientOptions,
) => TelegramUserClient;

/* ------------------------------------------------------------------------- */
/* Small helpers                                                             */
/* ------------------------------------------------------------------------- */

/** big-integer / number / string / TL peer -> stable string id. */
export function idString(value: unknown): string | null {
  if (typeof value === "string") return value.length === 0 ? null : value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "object" && value !== null) {
    const text = String(value);
    return text.length === 0 || text === "[object Object]" ? null : text;
  }
  return null;
}

/** Marked chat id for a TL peer: users stay positive, chats negative. */
export function peerChatId(peer: unknown): string | null {
  const record = asRecord(peer);
  if (record === null) return idString(peer);
  const channelId = idString(record["channelId"]);
  if (channelId !== null) return `-100${channelId}`;
  const chatId = idString(record["chatId"]);
  if (chatId !== null) return `-${chatId}`;
  const userId = idString(record["userId"]);
  if (userId !== null) return userId;
  return idString(peer);
}

function entityTitle(entity: unknown): string | null {
  const record = asRecord(entity);
  if (record === null) return null;
  const title = str(record, "title");
  if (title !== null && title.trim() !== "") return title;
  const name = [str(record, "firstName"), str(record, "lastName")]
    .filter((part): part is string => part !== null && part.trim() !== "")
    .join(" ");
  if (name !== "") return name;
  return str(record, "username");
}

function senderName(raw: unknown, fallback: string | null = null): string {
  return entityTitle(asRecord(raw)?.["sender"]) ?? fallback ?? "Telegram user";
}

function chatKindOf(raw: unknown): ChatKind {
  if (bool(raw, "isPrivate") === true) return "direct";
  if (bool(raw, "isGroup") === true) return "group";
  if (bool(raw, "isChannel") === true) return "channel";
  return "unknown";
}

function documentDurationMs(document: Record<string, unknown> | null): number | null {
  for (const item of asArray(document?.["attributes"])) {
    const attribute = asRecord(item);
    const seconds = asNumber(attribute?.["duration"]);
    if (seconds !== null) return Math.round(seconds * 1000);
  }
  return null;
}

function documentFileName(document: Record<string, unknown> | null): string | null {
  for (const item of asArray(document?.["attributes"])) {
    const attribute = asRecord(item);
    const name = str(attribute, "fileName");
    if (name !== null) return name;
  }
  return null;
}

function photoSize(raw: unknown): { width: number | null; height: number | null } {
  const sizes = asArray(asRecord(raw)?.["sizes"]);
  const last = asRecord(sizes[sizes.length - 1]);
  return { width: asNumber(last?.["w"]), height: asNumber(last?.["h"]) };
}

export interface TelegramUserMediaDescriptor {
  kind: MediaKind;
  mimeType: string;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

/** Media kind/mime from a gramjs `CustomMessage` (or a test double). */
export function telegramUserMediaDescriptor(
  raw: unknown,
): TelegramUserMediaDescriptor | null {
  const candidates: Array<[string, MediaKind]> = [
    ["sticker", "sticker"],
    ["voice", "voice"],
    ["videoNote", "video"],
    ["video", "video"],
    ["gif", "video"],
    ["audio", "audio"],
    ["photo", "image"],
    ["document", "document"],
  ];
  for (const [key, kind] of candidates) {
    const value = asRecord(asRecord(raw)?.[key]);
    if (value === null) continue;
    const mime =
      str(value, "mimeType") ?? (kind === "image" ? "image/jpeg" : "application/octet-stream");
    const fileName = documentFileName(value);
    const photo = kind === "image" ? photoSize(value) : { width: null, height: null };
    return {
      // A `MessageMediaDocument` can still be a photo/sticker (webp) or voice
      // note; refine only that fallback, never an explicit getter.
      kind: kind === "document" ? mediaKindFromMime(mime, fileName) : kind,
      mimeType: mime,
      fileName,
      width: photo.width,
      height: photo.height,
      durationMs: documentDurationMs(value),
    };
  }
  return null;
}

function textWithEntities(value: unknown): string | null {
  return str(value, "text", "text") ?? str(value, "text");
}

/** Telegram polls have no stable option ids; the index is the id. */
export function normalizeTelegramUserPoll(raw: unknown): Poll | null {
  const media = asRecord(asRecord(raw)?.["poll"]);
  const poll = asRecord(media?.["poll"]);
  if (poll === null) return null;
  const question = str(poll, "question", "text") ?? str(poll, "question");
  const answers = asArray(poll["answers"]);
  if (question === null || answers.length < 2) return null;
  const options = answers.map((answer, index) => ({
    id: `opt-${index + 1}`,
    text: textWithEntities(answer) ?? `Option ${index + 1}`,
  }));
  const results = asArray(asRecord(media?.["results"])?.["results"]);
  const totals = options.map((option, index) => ({
    option_id: option.id,
    count: asNumber(asRecord(results[index])?.["count"]) ?? asNumber(asRecord(results[index])?.["voters"]) ?? 0,
  }));
  const pollId = idString(poll["id"]) ?? "telegram-user-poll";
  const closeDate = asNumber(poll["closeDate"]);
  return {
    id: pollUuid(pollId),
    question,
    options,
    multiple: bool(poll, "multipleChoice") === true,
    anonymous: bool(poll, "publicVoters") !== true,
    expires_at: closeDate === null ? null : isoFromUnix(closeDate),
    closed: bool(poll, "closed") === true,
    native: true,
    votes: [],
    totals,
  };
}

export interface NormalizedTelegramUserMessage {
  chat: ChatRef;
  message: BridgeMessage;
  media: TelegramUserMediaDescriptor | null;
}

export function normalizeTelegramUserMessage(
  raw: unknown,
  hints: {
    chatId?: string | null;
    chatTitle?: string | null;
    chatKind?: ChatKind;
    historical?: boolean;
  } = {},
): NormalizedTelegramUserMessage | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const remoteId = idString(record["id"]);
  if (remoteId === null) return null;
  const chatId = idString(record["chatId"]) ?? hints.chatId ?? null;
  if (chatId === null) return null;
  const chatEntity = asRecord(record["chat"]);
  const title =
    hints.chatTitle ??
    entityTitle(chatEntity) ??
    entityTitle(record["sender"]) ??
    chatId;
  const kind = hints.chatKind ?? chatKindOf(record);
  const senderId = idString(record["senderId"]) ?? chatId;
  const media = telegramUserMediaDescriptor(record);
  const poll = normalizeTelegramUserPoll(record);
  const text = (str(record, "text") ?? "").trim();
  const timestamp = isoFromUnix(asNumber(record["date"]));
  const ttl = asNumber(record["ttlPeriod"]) ?? 0;
  const expiresAt =
    ttl > 0 && asNumber(record["date"]) !== null
      ? isoFromUnix((asNumber(record["date"]) ?? 0) + ttl)
      : null;
  const mentions: Mention[] = telegramMentionIds(text).map((id) => ({
    id,
    name: id.replace(/^@/, ""),
  }));

  return {
    chat: chatRef(chatId, title, kind),
    media,
    message: {
      remote_id: remoteId,
      sender_remote_id: senderId,
      sender_name: senderName(record, title),
      timestamp,
      direction: bool(record, "out") === true ? "outgoing" : "incoming",
      kind: poll !== null ? "poll" : media?.kind ?? "text",
      text: text === "" ? (poll === null ? null : poll.question) : text,
      media: null,
      reply_to_remote_id: idString(record["replyToMsgId"]),
      thread_id: null,
      mentions,
      poll,
      status: null,
      historical: hints.historical === true,
      voice_duration_ms: media?.durationMs ?? null,
      waveform: null,
      // The user-session API cannot tell spoiler/TTL media apart reliably;
      // report only what Telegram explicitly exposes.
      view_once: false,
      ephemeral: ttl > 0,
      expires_at: expiresAt,
    },
  };
}

/* ------------------------------------------------------------------------- */
/* gramjs implementation                                                     */
/* ------------------------------------------------------------------------- */

/** Telegram's `muteUntil` sentinel for "indefinitely" (max signed int32). */
export const TELEGRAM_MUTE_FOREVER = 2_147_483_647;

/**
 * Build Telegram's notify settings for a chat. Bounded mutes set `muteUntil`
 * to the absolute Unix timestamp in seconds (`now + seconds`), while a missing
 * duration keeps the indefinite sentinel. Unmuting always clears it.
 */
export function telegramMuteSettings(
  muted: boolean,
  seconds?: number,
  nowSeconds: number = Math.floor(Date.now() / 1_000),
): Api.InputPeerNotifySettings {
  let muteUntil = 0;
  if (muted) {
    if (seconds === undefined) {
      muteUntil = TELEGRAM_MUTE_FOREVER;
    } else {
      if (!Number.isSafeInteger(seconds) || seconds <= 0) {
        throw new BadRequestError("seconds must be a positive integer");
      }
      const until = nowSeconds + seconds;
      if (!Number.isSafeInteger(until) || until > TELEGRAM_MUTE_FOREVER) {
        throw new BadRequestError("mute expiry is out of range");
      }
      muteUntil = until;
    }
  }
  return new Api.InputPeerNotifySettings({ muteUntil, showPreviews: false });
}

function isTypingAction(action: unknown): boolean {
  const className = asString(asRecord(action)?.["className"]);
  if (className === null) return false;
  return className === "SendMessageTypingAction" || className.startsWith("SendMessageUpload");
}

function mapRpcError(error: unknown): {
  kind: "password_required" | "code_invalid" | "password_invalid" | "unknown";
} {
  const message =
    asString(asRecord(error)?.["errorMessage"]) ??
    (error instanceof Error ? error.message : "");
  if (message.includes("SESSION_PASSWORD_NEEDED")) return { kind: "password_required" };
  if (
    message.includes("PHONE_CODE_INVALID") ||
    message.includes("PHONE_CODE_EXPIRED") ||
    message.includes("PHONE_CODE_EMPTY") ||
    message.includes("PHONE_NUMBER_INVALID")
  ) {
    return { kind: "code_invalid" };
  }
  if (message.includes("PASSWORD_HASH_INVALID")) return { kind: "password_invalid" };
  return { kind: "unknown" };
}

export class TelegramLoginFailure extends Error {
  constructor(
    readonly kind: "password_required" | "code_invalid" | "password_invalid" | "unknown",
    message = "telegram login failed",
  ) {
    super(message);
    this.name = "TelegramLoginFailure";
  }
}

const TELEGRAM_NOT_FOUND_RPC_CODES = new Set([
  "USERNAME_NOT_OCCUPIED",
  "USERNAME_INVALID",
  "PHONE_NOT_OCCUPIED",
  "PHONE_INVALID",
  "USER_ID_INVALID",
  "PEER_ID_INVALID",
  "USER_NOT_FOUND",
]);

export class GramJsUserClient implements TelegramUserClient {
  private readonly client: TelegramClient;
  private readonly reactionCache = new Map<string, Set<string>>();
  private ownUserId: string | null = null;

  constructor(options: TelegramUserClientOptions) {
    this.client = new TelegramClient(
      new StringSession(options.session ?? ""),
      options.apiId,
      options.apiHash,
      {
        connectionRetries: 3,
        autoReconnect: true,
        requestRetries: 3,
        retryDelay: 1_000,
        useWSS: false,
      },
    );
  }

  async connect(): Promise<void> {
    await this.client.connect();
  }

  async disconnect(): Promise<void> {
    await this.client.disconnect();
  }

  async logOut(): Promise<void> {
    await this.client.invoke(new Api.auth.LogOut());
    await this.client.destroy();
  }

  async getMe(): Promise<{ id: string; displayName: string | null }> {
    const me = await this.client.getMe();
    const id = idString(asRecord(me)?.["id"]) ?? "unknown";
    if (id !== "unknown") this.ownUserId = id;
    return {
      id,
      displayName:
        [str(me, "firstName"), str(me, "lastName")]
          .filter((part): part is string => part !== null && part.trim() !== "")
          .join(" ") ||
        str(me, "username"),
    };
  }

  async getDialogs(limit: number): Promise<TelegramUserDialog[]> {
    const dialogs = await this.client.getDialogs({ limit });
    return dialogs.map((dialog) => {
      const record = asRecord(dialog) ?? {};
      const lastMessage = record["message"] ?? null;
      const entity = asRecord(record["entity"]);
      const username = str(entity, "username");
      const phone = str(entity, "phone");
      const bot = bool(entity, "bot") === true;
      return {
        id: idString(record["id"]) ?? "unknown",
        title: entityTitle(record["entity"]) ?? str(record, "title") ?? str(record, "name") ?? "Telegram chat",
        kind: chatKindOf(record) === "unknown"
          ? (bool(record, "isUser") === true
              ? "direct"
              : bool(record, "isGroup") === true
                ? "group"
                : bool(record, "isChannel") === true
                  ? "channel"
                  : "unknown")
          : chatKindOf(record),
        unreadCount: asNumber(record["unreadCount"]) ?? 0,
        lastMessage,
        lastMessageAt:
          asNumber(asRecord(lastMessage)?.["date"]) === null
            ? null
            : isoFromUnix(asNumber(asRecord(lastMessage)?.["date"]) ?? undefined),
        ...(username !== null && username !== "" ? { username } : {}),
        ...(phone !== null && phone !== "" ? { phone } : {}),
        ...(bot ? { bot: true } : {}),
      };
    });
  }

  async getHistory(chatId: string, limit: number): Promise<unknown[]> {
    return await this.client.getMessages(chatId, { limit });
  }

  addHandlers(handlers: TelegramUserHandlers): void {
    this.client.addEventHandler((event) => {
      handlers.newMessage(asRecord(event)?.["message"] ?? null);
    }, new NewMessage({}));
    this.client.addEventHandler((event) => {
      handlers.editedMessage(asRecord(event)?.["message"] ?? null);
    }, new EditedMessage({}));
    this.client.addEventHandler((update: unknown) => {
      this.handleRawUpdate(update, handlers);
    }, new Raw({}));
  }

  private handleRawUpdate(update: unknown, handlers: TelegramUserHandlers): void {
    const record = asRecord(update);
    const className = asString(record?.["className"]);
    if (record === null || className === null) return;
    switch (className) {
      case "UpdateDeleteMessages": {
        const ids = asArray(record["messages"]).map(idString).filter((id): id is string => id !== null);
        if (ids.length > 0) handlers.deletedMessages(null, ids);
        return;
      }
      case "UpdateDeleteChannelMessages": {
        const channelId = idString(record["channelId"]);
        const ids = asArray(record["messages"]).map(idString).filter((id): id is string => id !== null);
        if (channelId !== null && ids.length > 0) {
          handlers.deletedMessages(`-100${channelId}`, ids);
        }
        return;
      }
      case "UpdateReadHistoryInbox": {
        const chatId = peerChatId(record["peer"]);
        const maxId = asNumber(record["maxId"]);
        if (chatId !== null && maxId !== null) handlers.readReceipt(chatId, maxId);
        return;
      }
      case "UpdateReadChannelInbox": {
        const channelId = idString(record["channelId"]);
        const maxId = asNumber(record["maxId"]);
        if (channelId !== null && maxId !== null) {
          handlers.readReceipt(`-100${channelId}`, maxId);
        }
        return;
      }
      case "UpdateUserTyping": {
        const userId = idString(record["userId"]);
        if (userId !== null) {
          handlers.typing(userId, userId, isTypingAction(record["action"]));
        }
        return;
      }
      case "UpdateChatUserTyping": {
        const chatId = idString(record["chatId"]);
        const senderId = peerChatId(record["fromId"]);
        if (chatId !== null) {
          handlers.typing(`-${chatId}`, senderId ?? chatId, isTypingAction(record["action"]));
        }
        return;
      }
      case "UpdateChannelUserTyping": {
        const channelId = idString(record["channelId"]);
        const senderId = peerChatId(record["fromId"]);
        if (channelId !== null) {
          handlers.typing(
            `-100${channelId}`,
            senderId ?? channelId,
            isTypingAction(record["action"]),
          );
        }
        return;
      }
      case "UpdateMessageReactions": {
        const chatId = peerChatId(record["peer"]);
        const messageId = idString(record["msgId"]);
        if (chatId === null || messageId === null) return;
        const results = asArray(asRecord(record["reactions"])?.["results"]);
        const next = new Set<string>();
        let fromMe = false;
        for (const item of results) {
          const reaction = asRecord(asRecord(item)?.["reaction"]);
          const emoticon = str(reaction, "emoticon");
          if (emoticon === null) continue;
          next.add(emoticon);
          if (asNumber(asRecord(item)?.["chosenOrder"]) !== null) fromMe = true;
        }
        const key = `${chatId}:${messageId}`;
        const previous = this.reactionCache.get(key) ?? new Set<string>();
        for (const emoji of next) {
          if (!previous.has(emoji)) {
            handlers.reaction(chatId, messageId, emoji, false, fromMe);
          }
        }
        for (const emoji of previous) {
          if (!next.has(emoji)) {
            handlers.reaction(chatId, messageId, emoji, true, fromMe);
          }
        }
        this.reactionCache.set(key, next);
        return;
      }
      default:
        return;
    }
  }

  saveSession(): string {
    return (this.client.session as StringSession).save();
  }

  async sendCode(phone: string): Promise<{ phoneCodeHash: string }> {
    const result = await this.client.sendCode(
      { apiId: this.client.apiId, apiHash: this.client.apiHash },
      phone,
    );
    return { phoneCodeHash: result.phoneCodeHash };
  }

  async signIn(phone: string, phoneCodeHash: string, code: string): Promise<void> {
    try {
      await this.client.invoke(
        new Api.auth.SignIn({
          phoneNumber: phone,
          phoneCodeHash,
          phoneCode: code,
        }),
      );
    } catch (error) {
      const mapped = mapRpcError(error);
      if (mapped.kind !== "unknown") {
        throw new TelegramLoginFailure(mapped.kind, `telegram sign-in: ${mapped.kind}`);
      }
      throw error;
    }
  }

  async checkPassword(password: string): Promise<void> {
    try {
      const info = await this.client.invoke(new Api.account.GetPassword());
      const check = await gramPassword.computeCheck(info, password);
      await this.client.invoke(new Api.auth.CheckPassword({ password: check }));
    } catch (error) {
      const mapped = mapRpcError(error);
      if (mapped.kind === "password_invalid") {
        throw new TelegramLoginFailure("password_invalid", "telegram sign-in: password_invalid");
      }
      throw error;
    }
  }

  async sendText(
    chatId: string,
    text: string,
    replyTo: string | null,
  ): Promise<{ id: string; timestamp: string }> {
    const replyId = replyTo === null ? null : Number.parseInt(replyTo, 10);
    const message = await this.client.sendMessage(chatId, {
      message: text,
      ...(replyId !== null && Number.isInteger(replyId) ? { replyTo: replyId } : {}),
    });
    return {
      id: idString(asRecord(message)?.["id"]) ?? "unknown",
      timestamp: isoFromUnix(asNumber(asRecord(message)?.["date"]) ?? undefined),
    };
  }

  async sendMedia(
    chatId: string,
    media: TelegramUserOutgoingMedia,
    caption: string | null,
    replyTo: string | null,
  ): Promise<{ id: string; timestamp: string }> {
    const replyId = replyTo === null ? null : Number.parseInt(replyTo, 10);
    const file = Object.assign(media.buffer, {
      name: safeFileName(media.fileName, "file"),
    });
    const message = await this.client.sendFile(chatId, {
      file,
      ...(caption !== null ? { caption } : {}),
      forceDocument: media.kind === "document",
      ...(media.kind === "voice" ? { voiceNote: true } : {}),
      ...(replyId !== null && Number.isInteger(replyId) ? { replyTo: replyId } : {}),
    });
    return {
      id: idString(asRecord(message)?.["id"]) ?? "unknown",
      timestamp: isoFromUnix(asNumber(asRecord(message)?.["date"]) ?? undefined),
    };
  }

  async editText(chatId: string, messageId: string, text: string): Promise<void> {
    const id = Number.parseInt(messageId, 10);
    if (!Number.isInteger(id)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    await this.client.editMessage(chatId, { message: id, text });
  }

  async deleteMessages(chatId: string, messageIds: string[]): Promise<void> {
    const ids = messageIds.map((id) => Number.parseInt(id, 10));
    if (ids.some((id) => !Number.isInteger(id))) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    await this.client.deleteMessages(chatId, ids, { revoke: true });
  }

  async markRead(chatId: string, messageIds: string[]): Promise<void> {
    const ids = messageIds
      .map((id) => Number.parseInt(id, 10))
      .filter((id) => Number.isInteger(id));
    if (ids.length === 0) return;
    await this.client.markAsRead(chatId, ids);
  }

  async setTyping(chatId: string, isTyping: boolean): Promise<void> {
    await this.client.invoke(
      new Api.messages.SetTyping({
        peer: chatId,
        action: isTyping
          ? new Api.SendMessageTypingAction()
          : new Api.SendMessageCancelAction(),
      }),
    );
  }

  async setMute(chatId: string, muted: boolean, seconds?: number): Promise<void> {
    // Build settings before the upstream catch below so validation errors stay
    // client errors instead of being reported as provider failures.
    const settings = telegramMuteSettings(muted, seconds);
    try {
      const peer = await this.client.getInputEntity(chatId);
      await this.client.invoke(
        new Api.account.UpdateNotifySettings({
          peer: new Api.InputNotifyPeer({ peer }),
          settings,
        }),
      );
    } catch (error) {
      const message =
        asString(asRecord(error)?.["errorMessage"]) ??
        (error instanceof Error ? error.message : "");
      const code = /^[A-Z][A-Z0-9_]+$/.exec(message)?.[0] ?? null;
      throw new UpstreamError("telegram", null, code);
    }
  }

  async setReaction(
    chatId: string,
    messageId: string,
    emoji: string,
    remove: boolean,
  ): Promise<void> {
    const id = Number.parseInt(messageId, 10);
    if (!Number.isInteger(id)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    await this.client.invoke(
      new Api.messages.SendReaction({
        peer: chatId,
        msgId: id,
        reaction: remove ? [] : [new Api.ReactionEmoji({ emoticon: emoji })],
      }),
    );
  }

  async vote(chatId: string, messageId: string, optionIndexes: number[]): Promise<void> {
    const id = Number.parseInt(messageId, 10);
    if (!Number.isInteger(id)) {
      throw new UnsupportedCapabilityError("telegram message id must be numeric");
    }
    const messages = await this.client.getMessages(chatId, { ids: [id] });
    const message = messages[0];
    const poll = asRecord(asRecord(message)?.["poll"]);
    const answers = asArray(asRecord(poll?.["poll"])?.["answers"]);
    const options = optionIndexes
      .map((index) => asRecord(answers[index])?.["option"])
      .filter((option): option is Buffer => Buffer.isBuffer(option));
    if (options.length !== optionIndexes.length) {
      throw new UnsupportedCapabilityError("telegram poll option is unavailable");
    }
    await this.client.invoke(
      new Api.messages.SendVote({ peer: chatId, msgId: id, options }),
    );
  }

  async downloadMedia(raw: unknown): Promise<TelegramUserDownloadedMedia | null> {
    const descriptor = telegramUserMediaDescriptor(raw);
    if (descriptor === null) return null;
    const downloaded = await this.client.downloadMedia(raw as Api.Message, {});
    if (!Buffer.isBuffer(downloaded)) return null;
    return { ...descriptor, buffer: downloaded };
  }

  private lookupFromUser(raw: unknown): TelegramUserLookup | null {
    const user = asRecord(raw);
    if (user === null) return null;
    const id = idString(user["id"]);
    if (id === null) return null;
    if (
      bool(user, "bot") === true ||
      bool(user, "deleted") === true ||
      bool(user, "self") === true ||
      (this.ownUserId !== null && id === this.ownUserId)
    ) {
      return null;
    }
    const username = str(user, "username");
    const phone = str(user, "phone");
    return {
      id,
      title: entityTitle(user) ?? id,
      ...(username !== null && username !== "" ? { username } : {}),
      ...(phone !== null && phone !== "" ? { phone } : {}),
    };
  }

  private resolvedPeerUser(result: unknown): TelegramUserLookup | null {
    const record = asRecord(result);
    if (record === null) return null;
    const peer = asRecord(record["peer"]);
    const peerUserId = idString(peer?.["userId"]);
    if (
      peerUserId !== null &&
      this.ownUserId !== null &&
      peerUserId === this.ownUserId
    ) {
      throw new InvalidRequestError("cannot resolve a direct chat with yourself");
    }
    const users = asArray(record["users"])
      .map((user) => this.lookupFromUser(user))
      .filter((user): user is TelegramUserLookup => user !== null);
    if (peerUserId !== null) {
      const match = users.find((user) => user.id === peerUserId);
      if (match !== undefined) return match;
      const rawMatch = asArray(record["users"])
        .map((user) => asRecord(user))
        .find((user) => idString(user?.["id"]) === peerUserId);
      if (
        rawMatch === undefined ||
        bool(rawMatch, "bot") === true ||
        bool(rawMatch, "deleted") === true
      ) {
        return null;
      }
      return { id: peerUserId, title: entityTitle(rawMatch) ?? peerUserId };
    }
    if (peer !== null && (peer["channelId"] !== undefined || peer["chatId"] !== undefined)) {
      return null;
    }
    return users[0] ?? null;
  }

  async searchDirectory(query: string, limit: number): Promise<TelegramUserLookup[]> {
    const bounded = Math.max(1, Math.min(limit, 50));
    const result = await this.client.invoke(
      new Api.contacts.Search({ q: query, limit: bounded }),
    );
    const record = asRecord(result);
    const users = asArray(record?.["users"])
      .map((user) => this.lookupFromUser(user))
      .filter((user): user is TelegramUserLookup => user !== null);
    return users.slice(0, bounded);
  }

  async resolveDirectoryUser(input: {
    id?: string;
    username?: string;
    phone?: string;
  }): Promise<TelegramUserLookup | null> {
    try {
      if (input.username !== undefined) {
        const username = input.username.trim().replace(/^@/, "");
        if (username === "") return null;
        const resolved = await this.client.invoke(
          new Api.contacts.ResolveUsername({ username }),
        );
        return this.resolvedPeerUser(resolved);
      }
      if (input.phone !== undefined) {
        const phone = input.phone.trim();
        if (phone === "") return null;
        const resolved = await this.client.invoke(
          new Api.contacts.ResolvePhone({ phone }),
        );
        return this.resolvedPeerUser(resolved);
      }
      if (input.id !== undefined) {
        const id = input.id.trim();
        if (id === "" || !/^-?\d+$/.test(id)) return null;
        if (this.ownUserId !== null && id === this.ownUserId) {
          throw new InvalidRequestError("cannot resolve a direct chat with yourself");
        }
        const entity = await this.client.getEntity(id);
        const record = asRecord(entity);
        const klass = asString(record?.["className"]);
        if (klass !== null && klass !== "User") return null;
        if (
          bool(record, "bot") === true ||
          bool(record, "deleted") === true ||
          bool(record, "self") === true
        ) {
          return null;
        }
        const found = this.lookupFromUser(entity);
        if (found !== null) return found;
        return { id, title: entityTitle(entity) ?? id };
      }
    } catch (error) {
      rethrowIfRateLimited(error, "telegram");
      if (error instanceof BridgeError) throw error;
      const message =
        asString(asRecord(error)?.["errorMessage"]) ??
        (error instanceof Error ? error.message : "");
      // Only genuine unknown-user / entity-not-found RPC errors are a normal
      // "not found". Auth, deactivated, banned, privacy, and other RPC failures
      // must surface as upstream errors rather than 404.
      const code = /^([A-Z][A-Z0-9_]+)/.exec(message.trim())?.[1] ?? null;
      if (code !== null) {
        if (TELEGRAM_NOT_FOUND_RPC_CODES.has(code)) return null;
        throw new UpstreamError("telegram", null, code);
      }
      const lowered = message.toLowerCase();
      if (
        lowered.includes("could not find") ||
        lowered.includes("cannot find") ||
        lowered.includes("no user has")
      ) {
        return null;
      }
      throw new UpstreamError("telegram", null);
    }
    return null;
  }
}

export const defaultTelegramUserClientFactory: TelegramUserClientFactory = (options) =>
  new GramJsUserClient(options);

/* ------------------------------------------------------------------------- */
/* Adapter                                                                   */
/* ------------------------------------------------------------------------- */

export interface TelegramUserAdapterOptions {
  clientFactory?: TelegramUserClientFactory;
}

export class TelegramUserSession extends BaseChatSession {
  private readonly credentials: TelegramUserCredentials;
  private readonly factory: TelegramUserClientFactory;
  private client: TelegramUserClient | null = null;
  private readonly chatIdsByMessage = new Map<string, string>();
  private readonly cachedDialogs = new Map<string, TelegramUserDialog>();

  constructor(context: AdapterContext, options: TelegramUserAdapterOptions = {}) {
    super(context);
    this.credentials = parseTelegramUserCredentials(context.credentials);
    this.factory = options.clientFactory ?? defaultTelegramUserClientFactory;
  }

  override async start(): Promise<void> {
    this.stopped = false;
    if (this.credentials.session === null) {
      // The account is created before the interactive login finishes. Staying
      // in `connecting` is the documented hint; throwing would fail creation.
      this.state = "connecting";
      this.lastError = "login required";
      this.emitConnection();
      return;
    }
    this.setConnecting();
    const client = this.factory({
      apiId: this.credentials.apiId,
      apiHash: this.credentials.apiHash,
      session: this.credentials.session,
    });
    try {
      await client.connect();
      const me = await client.getMe();
      this.client = client;
      this.setConnected(me.id, me.displayName);
    } catch (error) {
      await client.disconnect().catch(() => undefined);
      this.setError("telegram authentication failed");
      throw error;
    }
    client.addHandlers({
      newMessage: (raw) => this.emitMessage(raw),
      editedMessage: (raw) => this.emitEdit(raw),
      deletedMessages: (chatId, ids) => this.emitDeletes(chatId, ids),
      readReceipt: (chatId, maxId) => this.emitRead(chatId, maxId),
      typing: (chatId, senderId, isTyping) => this.emitTyping(chatId, senderId, isTyping),
      reaction: (chatId, messageId, emoji, remove, fromMe) =>
        this.emitReaction(chatId, messageId, emoji, remove, fromMe),
    });
    this.context.logger.info(
      { accountId: this.context.accountId, source: "telegram", mode: "user" },
      "telegram user session connected",
    );
    await this.emitDialogHistory();
  }

  override async stop(): Promise<void> {
    this.stopped = true;
    const client = this.client;
    this.client = null;
    this.chatIdsByMessage.clear();
    this.cachedDialogs.clear();
    if (client !== null) await client.disconnect().catch(() => undefined);
    if (this.state !== "error") this.setDisconnected();
  }

  override async logout(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client !== null) {
      await client.logOut().catch(() => undefined);
      await client.disconnect().catch(() => undefined);
    }
    await this.stop();
  }

  private async emitDialogHistory(): Promise<void> {
    const client = this.client;
    if (client === null) return;
    let dialogs: Awaited<ReturnType<TelegramUserClient["getDialogs"]>>;
    try {
      dialogs = await client.getDialogs(DIALOG_LIMIT);
    } catch (error) {
      this.context.logger.warn(
        {
          accountId: this.context.accountId,
          source: "telegram",
          error: error instanceof Error ? error.name : "unknown",
        },
        "telegram user dialog listing failed",
      );
      return;
    }
    for (const [index, dialog] of dialogs.entries()) {
      if (dialog.kind === "direct" && dialog.id !== this.remoteAccountId) {
        this.cachedDialogs.set(dialog.id, dialog);
      }
      this.context.emit("chat", {
        remote_id: dialog.id,
        title: dialog.title,
        kind: dialog.kind,
        unread_count: dialog.unreadCount,
        ...(dialog.lastMessageAt !== null ? { last_message_at: dialog.lastMessageAt } : {}),
      });
      if (index >= HISTORY_DIALOG_LIMIT || dialog.lastMessage === null) continue;
      const normalized = normalizeTelegramUserMessage(dialog.lastMessage, {
        chatId: dialog.id,
        chatTitle: dialog.title,
        chatKind: dialog.kind,
        historical: true,
      });
      if (normalized !== null) void this.emitNormalized(normalized, dialog.lastMessage);
    }
  }

  private emitMessage(raw: unknown): void {
    const normalized = normalizeTelegramUserMessage(raw);
    if (normalized === null) return;
    void this.emitNormalized(normalized, raw);
  }

  private async emitNormalized(
    normalized: NormalizedTelegramUserMessage,
    raw: unknown,
  ): Promise<void> {
    this.chatIdsByMessage.set(normalized.message.remote_id, normalized.chat.remote_id);
    if (
      normalized.chat.kind === "direct" &&
      normalized.chat.remote_id !== this.remoteAccountId &&
      !this.cachedDialogs.has(normalized.chat.remote_id)
    ) {
      this.cachedDialogs.set(normalized.chat.remote_id, {
        id: normalized.chat.remote_id,
        title: normalized.chat.title,
        kind: "direct",
        unreadCount: 0,
        lastMessage: null,
        lastMessageAt: null,
      });
    }
    if (normalized.media !== null && this.client !== null) {
      try {
        const downloaded = await this.client.downloadMedia(raw);
        if (downloaded !== null) {
          normalized.message.media = await this.context.media.uploadMedia(
            this.context.internalBaseUrl,
            this.context.accountId,
            {
              buffer: downloaded.buffer,
              kind: downloaded.kind,
              mimeType: downloaded.mimeType,
              fileName: safeFileName(
                downloaded.fileName,
                `${normalized.message.remote_id}.bin`,
              ),
              width: downloaded.width,
              height: downloaded.height,
              durationMs: downloaded.durationMs,
            },
          );
        }
      } catch (error) {
        // Keep text/reply metadata even when media ingest fails.
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "telegram",
            error: error instanceof Error ? error.name : "unknown",
          },
          "telegram user media ingest failed",
        );
      }
    }
    this.context.emit("message", {
      chat: normalized.chat,
      message: normalized.message,
      raw_metadata: { mode: "user" },
    });
  }

  private emitEdit(raw: unknown): void {
    const normalized = normalizeTelegramUserMessage(raw);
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

  private emitDeletes(chatId: string | null, messageIds: string[]): void {
    const byChat = new Map<string, string[]>();
    for (const id of messageIds) {
      const resolved = chatId ?? this.chatIdsByMessage.get(id) ?? null;
      if (resolved === null) continue;
      const list = byChat.get(resolved) ?? [];
      list.push(id);
      byChat.set(resolved, list);
    }
    const at = nowRfc3339();
    for (const [remoteChatId, ids] of byChat) {
      for (const id of ids) {
        this.context.emit("message_delete", {
          chat_remote_id: remoteChatId,
          message_remote_id: id,
          deleted_at: at,
        });
      }
    }
  }

  private emitRead(chatId: string, maxId: number): void {
    this.context.emit("receipt", {
      chat_remote_id: chatId,
      message_remote_ids: [String(maxId)],
      status: "read",
      timestamp: nowRfc3339(),
    });
  }

  private emitTyping(chatId: string, senderId: string, isTyping: boolean): void {
    this.context.emit("typing", {
      chat_remote_id: chatId,
      sender_remote_id: senderId,
      is_typing: isTyping,
      timestamp: nowRfc3339(),
    });
  }

  private emitReaction(
    chatId: string,
    messageId: string,
    emoji: string,
    remove: boolean,
    fromMe: boolean,
  ): void {
    this.context.emit("reaction", {
      chat_remote_id: chatId,
      message_remote_id: messageId,
      emoji,
      sender_remote_id: fromMe ? this.remoteAccountId ?? "self" : "unknown",
      sender_name: null,
      timestamp: nowRfc3339(),
      remove,
      from_me: fromMe,
    });
  }

  override async send(request: SendRequest): Promise<SendResult> {
    const client = this.requireClient();
    if (request.kind === "poll" || request.poll != null) {
      throw new UnsupportedCapabilityError(
        "telegram user sessions cannot create native polls yet",
      );
    }
    if (request.media !== null && request.media !== undefined) {
      const fetched = await this.fetchOutgoingMedia(request.media.id);
      const result = await client.sendMedia(
        request.remote_id,
        {
          buffer: fetched.buffer,
          kind: request.media.kind ?? "document",
          mimeType: request.media.mime_type ?? fetched.contentType,
          fileName: request.media.file_name ?? null,
        },
        request.text ?? null,
        request.reply_to ?? null,
      );
      return { remote_message_id: result.id, timestamp: result.timestamp };
    }
    const result = await client.sendText(
      request.remote_id,
      request.text ?? "",
      request.reply_to ?? null,
    );
    return { remote_message_id: result.id, timestamp: result.timestamp };
  }

  override async edit(request: {
    remote_id: string;
    message_remote_id: string;
    text: string;
  }): Promise<void> {
    await this.requireClient().editText(
      request.remote_id,
      request.message_remote_id,
      request.text,
    );
  }

  override async delete(request: {
    remote_id: string;
    message_remote_id: string;
    for_everyone?: boolean;
  }): Promise<void> {
    await this.requireClient().deleteMessages(request.remote_id, [
      request.message_remote_id,
    ]);
  }

  override async read(request: {
    remote_id: string;
    message_remote_ids?: string[];
    timestamp?: string | null;
  }): Promise<void> {
    const ids = request.message_remote_ids ?? [];
    if (ids.length === 0) return;
    await this.requireClient().markRead(request.remote_id, ids);
  }

  override async typing(request: { remote_id: string; is_typing: boolean }): Promise<void> {
    await this.requireClient().setTyping(request.remote_id, request.is_typing);
  }

  override async mute(request: MuteRequest): Promise<MuteResult> {
    const client = this.requireClient();
    if (request.mode === "mentions") {
      // Telegram has no mentions-only notification level per chat.
      return { applied: false, reason: "mentions_only_unsupported" };
    }
    if (request.mode === "none") {
      // Telegram accepts an absolute muteUntil timestamp, so bounded mutes are
      // applied as a real duration; unmute ignores any duration.
      await client.setMute(request.chat_id, true, request.seconds);
    } else {
      await client.setMute(request.chat_id, false);
    }
    return { applied: true, platform_mode: request.mode };
  }

  override async react(request: {
    remote_id: string;
    message_remote_id: string;
    emoji: string;
    remove?: boolean;
  }): Promise<void> {
    await this.requireClient().setReaction(
      request.remote_id,
      request.message_remote_id,
      request.emoji,
      request.remove === true,
    );
  }

  override async vote(request: {
    remote_id: string;
    message_remote_id: string;
    option_ids: string[];
  }): Promise<void> {
    const indexes = request.option_ids.map((id) => {
      const match = /^opt-(\d+)$/.exec(id);
      const index = match?.[1] === undefined ? Number.NaN : Number.parseInt(match[1], 10) - 1;
      return index;
    });
    if (indexes.some((index) => !Number.isInteger(index) || index < 0)) {
      throw new BadRequestError("telegram poll option id is not recognized");
    }
    await this.requireClient().vote(
      request.remote_id,
      request.message_remote_id,
      indexes,
    );
  }

  override async closePoll(): Promise<void> {
    throw new UnsupportedCapabilityError(
      "telegram user sessions cannot close native polls",
    );
  }

  /* ----------------------------------------------------------------------- */
  /* Directory search and direct chats                                       */
  /* ----------------------------------------------------------------------- */

  private cachedDialogContact(dialog: TelegramUserDialog): DirectoryContact {
    return makeDirectoryContact({
      remote_id: dialog.id,
      user_id: dialog.id,
      title: dialog.title,
      username: dialog.username,
      phone: dialog.phone,
      existing_chat: true,
    });
  }

  private lookupContact(
    lookup: TelegramUserLookup,
    existing: TelegramUserDialog | undefined,
  ): DirectoryContact {
    return makeDirectoryContact({
      remote_id: lookup.id,
      user_id: lookup.id,
      title: existing?.title ?? lookup.title,
      username: lookup.username ?? existing?.username,
      phone: lookup.phone ?? existing?.phone,
      existing_chat: existing !== undefined,
    });
  }

  private dialogMatches(dialog: TelegramUserDialog, query: string): boolean {
    const needle = query.toLowerCase().replace(/^@/, "");
    const fields = [
      dialog.id,
      dialog.title,
      dialog.username ?? "",
      dialog.phone ?? "",
    ];
    return fields.some((field) => field.toLowerCase().includes(needle) || field.toLowerCase() === needle);
  }

  override async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResult> {
    const client = this.requireClient();
    const limit = boundedLimit(request.limit);
    const query = request.q.trim();
    const contacts: DirectoryContact[] = [];
    const seen = new Set<string>();

    if (query === "") {
      const dialogs = [...this.cachedDialogs.values()].reverse();
      for (const dialog of dialogs) {
        if (contacts.length >= limit) break;
        if (dialog.bot === true || dialog.id === this.remoteAccountId) continue;
        if (seen.has(dialog.id)) continue;
        seen.add(dialog.id);
        contacts.push(this.cachedDialogContact(dialog));
      }
      return { contacts };
    }

    for (const dialog of this.cachedDialogs.values()) {
      if (contacts.length >= limit) break;
      if (
        dialog.bot === true ||
        dialog.id === this.remoteAccountId ||
        !this.dialogMatches(dialog, query)
      ) {
        continue;
      }
      seen.add(dialog.id);
      contacts.push(this.cachedDialogContact(dialog));
    }

    if (contacts.length < limit && typeof client.searchDirectory === "function") {
      let results: TelegramUserLookup[] = [];
      try {
        results = await client.searchDirectory(query, Math.max(1, limit - contacts.length));
      } catch (error) {
        rethrowIfRateLimited(error, "telegram");
        if (error instanceof UpstreamError || error instanceof BadRequestError) throw error;
        throw new UpstreamError("telegram", null);
      }
      for (const lookup of results) {
        if (contacts.length >= limit) break;
        if (lookup.id === this.remoteAccountId || lookup.bot === true) continue;
        if (seen.has(lookup.id)) continue;
        seen.add(lookup.id);
        contacts.push(this.lookupContact(lookup, this.cachedDialogs.get(lookup.id)));
      }
    }
    return { contacts };
  }

  private async resolveTelegramLookup(
    client: TelegramUserClient,
    request: DirectChatRequest,
  ): Promise<{ lookup: TelegramUserLookup | null; cached: TelegramUserDialog | null }> {
    const rawRemote = request.user_id ?? request.remote_id ?? null;
    const remoteIsId = rawRemote !== null && /^-?\d+$/.test(rawRemote);
    const cachedById =
      rawRemote === null ? undefined : this.cachedDialogs.get(rawRemote);
    const cachedByUsername =
      request.username === undefined
        ? undefined
        : [...this.cachedDialogs.values()].find((dialog) => {
            const lowered = request.username?.trim().replace(/^@/, "").toLowerCase();
            return (
              (dialog.username ?? "").toLowerCase() === lowered ||
              dialog.title.toLowerCase() === lowered
            );
          });
    const cachedByPhone =
      request.phone === undefined
        ? undefined
        : [...this.cachedDialogs.values()].find(
            (dialog) => (dialog.phone ?? "").replace(/\s+/g, "") === request.phone?.replace(/\s+/g, ""),
          );
    const cached = cachedById ?? cachedByUsername ?? cachedByPhone ?? null;

    // Existing dialog id: no network lookup needed, and the cached entity is
    // already what the send path resolves.
    if (rawRemote !== null && remoteIsId && cachedById !== undefined) {
      return { lookup: null, cached: cachedById };
    }

    if (typeof client.resolveDirectoryUser === "function") {
      const input: { id?: string; username?: string; phone?: string } = {};
      if (rawRemote !== null && remoteIsId) input.id = rawRemote;
      else if (request.username !== undefined) input.username = request.username;
      else if (rawRemote !== null && !remoteIsId) input.username = rawRemote;
      else if (request.phone !== undefined) input.phone = request.phone;
      if (Object.keys(input).length > 0) {
        try {
          const lookup = await client.resolveDirectoryUser(input);
          if (lookup !== null) {
            if (lookup.bot === true) {
              throw new InvalidRequestError(
                "telegram bot accounts cannot be resolved as direct chats",
              );
            }
            if (lookup.id === this.remoteAccountId) {
              throw new InvalidRequestError("cannot resolve a direct chat with yourself");
            }
            return { lookup, cached: this.cachedDialogs.get(lookup.id) ?? cached };
          }
          if (cached !== null) return { lookup: null, cached };
          throw new NotFoundError("telegram user not found");
        } catch (error) {
          rethrowIfRateLimited(error, "telegram");
          if (error instanceof BridgeError) throw error;
          throw new UpstreamError("telegram", null);
        }
      }
    }

    if (cached !== null) return { lookup: null, cached };
    if (rawRemote !== null && remoteIsId) {
      // Without an explicit lookup seam (test doubles), a directory-provided
      // numeric user id is already the send target.
      return {
        lookup: { id: rawRemote, title: request.title ?? rawRemote },
        cached: null,
      };
    }
    if (request.username !== undefined || request.phone !== undefined) {
      throw new NotFoundError("telegram user not found");
    }
    throw new UnsupportedError("telegram direct chat requires a user id or username");
  }

  override async resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult> {
    const client = this.requireClient();
    const { lookup, cached } = await this.resolveTelegramLookup(client, request);
    const userId = lookup?.id ?? cached?.id ?? null;
    if (userId === null) throw new NotFoundError("telegram user not found");
    if (userId === this.remoteAccountId) {
      throw new InvalidRequestError("cannot resolve a direct chat with yourself");
    }
    if (lookup?.bot === true || cached?.bot === true) {
      throw new InvalidRequestError(
        "telegram bot accounts cannot be resolved as direct chats",
      );
    }
    const existing =
      this.cachedDialogs.get(userId) ?? (cached?.id === userId ? cached : null);
    const title = existing?.title ?? lookup?.title ?? request.title ?? userId;
    return {
      chat: makeDirectChatInfo({
        remote_id: userId,
        title,
        username: lookup?.username ?? existing?.username,
        phone: lookup?.phone ?? existing?.phone,
      }),
      created: existing === null,
    };
  }

  private requireClient(): TelegramUserClient {
    if (this.client === null) {
      throw new UnsupportedCapabilityError("telegram session is not connected");
    }
    return this.client;
  }
}

export class TelegramUserAdapter implements ChatAdapter {
  readonly source: Source = "telegram";

  constructor(private readonly options: TelegramUserAdapterOptions = {}) {}

  createSession(context: AdapterContext): BaseChatSession {
    return new TelegramUserSession(context, this.options);
  }
}
