import WebSocket, { type RawData } from "ws";

import { BadRequestError, NotFoundError, UnsupportedError, UpstreamError, rethrowIfRateLimited } from "../errors.js";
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
  asRecord,
  asString,
  bool,
  discordMentionIds,
  isoFromMs,
  mediaKindFromMime,
  nowRfc3339,
  num,
  safeFileName,
  str,
  unixSeconds,
} from "../util.js";
import { emptyPoll, normalizePollInput } from "../polls.js";
import { BaseChatSession, boundedLimit, chatRef, makeDirectChatInfo, makeDirectoryContact, type AdapterContext, type ChatAdapter } from "./base.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";
const DISCORD_GATEWAY_URL = "wss://gateway.discord.gg";
/**
 * User sessions must not identify as a bot application. A normal browser
 * User-Agent is expected by the unofficial self-bot endpoint.
 */
const DISCORD_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const DISCORD_BOT_USER_AGENT = "ppipac-bridge-chat/0.1";

export interface DiscordMediaDescriptor {
  url: string;
  kind: MediaKind;
  mimeType: string | null;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  waveform: number[] | null;
}

export interface NormalizedDiscordMessage {
  chatId: string;
  message: BridgeMessage;
  media: DiscordMediaDescriptor | null;
  mediaFallbackKind: MediaKind | null;
}

export function discordChatKind(type: number | null): ChatKind {
  switch (type) {
    case 1:
      return "direct";
    case 3:
      // A Discord group DM is a group conversation; leaving it deletes the
      // channel, which is different from leaving a guild.
      return "group";
    case 10:
    case 11:
    case 12:
      return "thread";
    case 0:
    case 5:
    case 15:
      return "channel";
    default:
      return "unknown";
  }
}

function discordAttachmentKind(
  contentType: string | null,
  fileName: string | null,
  flags: number | null,
): MediaKind {
  if (flags !== null && (flags & 8192) !== 0) return "voice";
  if (contentType === null) return mediaKindFromMime(null, fileName);
  return mediaKindFromMime(contentType, fileName);
}

export function normalizeDiscordPoll(raw: unknown, pollId: string): Poll | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const question = str(record, "question", "text") ?? str(record, "question");
  const rawAnswers = asArray(record["answers"]);
  if (question === null || rawAnswers.length < 2) return null;
  const options = rawAnswers.map((answer, index) => {
    const item = asRecord(answer);
    const id = firstNonNull(str(item, "answer_id"), num(item, "answer_id")) ?? `opt-${index + 1}`;
    const text =
      str(item, "poll_media", "text") ??
      str(item, "text") ??
      `Option ${index + 1}`;
    return { id, text };
  });
  const results = asRecord(record["results"]);
  const counts = new Map<string, number>();
  for (const count of asArray(results?.["answer_counts"])) {
    const item = asRecord(count);
    const id = firstNonNull(str(item, "id"), num(item, "id"));
    if (id !== null) counts.set(id, num(item, "count") ?? 0);
  }
  const expiry = str(record, "expiry");
  const finalized = bool(results, "is_finalized") === true;
  const poll: Poll = emptyPoll(
    {
      id: pollId,
      question,
      options,
      multiple: bool(record, "allow_multiselection") === true,
      // Discord hides individual voters; only aggregate counts are exposed.
      anonymous: true,
      expires_at: expiry,
    },
    true,
    pollId,
  );
  return {
    ...poll,
    closed: finalized,
    totals: options.map((option) => ({
      option_id: option.id,
      count: counts.get(option.id) ?? 0,
    })),
  };
}

function firstNonNull(...values: Array<string | number | null>): string | null {
  for (const value of values) if (value !== null) return String(value);
  return null;
}

export function discordMentions(raw: unknown, content: string): Mention[] {
  const result = new Map<string, Mention>();
  for (const item of asArray(asRecord(raw)?.["mentions"])) {
    const record = asRecord(item);
    const id = firstNonNull(str(record, "id"), num(record, "id"));
    if (id === null) continue;
    const name =
      str(record, "global_name") ??
      str(record, "username") ??
      str(record, "display_name");
    result.set(id, { id, name });
  }
  for (const id of discordMentionIds(content)) {
    if (!result.has(id)) result.set(id, { id, name: null });
  }
  return [...result.values()];
}

/** Pure message normalization; attachment download/upload happens later. */
export function normalizeDiscordMessage(raw: unknown): NormalizedDiscordMessage | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const id = firstNonNull(str(record, "id"), num(record, "id"));
  const channelId = firstNonNull(str(record, "channel_id"), num(record, "channel_id"));
  if (id === null || channelId === null) return null;
  const author = asRecord(record["author"]);
  const senderId = firstNonNull(str(author, "id"), num(author, "id")) ?? "unknown";
  const senderName =
    str(author, "global_name") ??
    str(author, "username") ??
    str(author, "display_name") ??
    "Discord user";
  const content = str(record, "content") ?? "";
  const flags = num(record, "flags");
  const poll = normalizeDiscordPoll(record["poll"], id);

  let media: DiscordMediaDescriptor | null = null;
  const attachments = asArray(record["attachments"]);
  if (attachments.length > 0) {
    const item = asRecord(attachments[0]);
    const url = str(item, "url") ?? str(item, "proxy_url");
    if (url !== null) {
      const contentType = str(item, "content_type");
      const fileName = str(item, "filename");
      const durationSeconds = num(item, "duration_secs");
      media = {
        url,
        kind: discordAttachmentKind(contentType, fileName, flags),
        mimeType: contentType,
        fileName,
        width: num(item, "width"),
        height: num(item, "height"),
        durationMs: durationSeconds === null ? null : Math.round(durationSeconds * 1000),
        waveform: decodeDiscordWaveform(item?.["waveform"]),
      };
    }
  }
  if (media === null) {
    const sticker = asRecord(asArray(record["sticker_items"])[0]);
    const stickerId = str(sticker, "id");
    if (stickerId !== null) {
      media = {
        url: `https://media.discordapp.net/stickers/${stickerId}.png`,
        kind: "sticker",
        mimeType: "image/png",
        fileName: `${stickerId}.png`,
        width: null,
        height: null,
        durationMs: null,
        waveform: null,
      };
    }
  }

  const kind: BridgeMessage["kind"] =
    poll !== null ? "poll" : media?.kind ?? "text";
  const replyTo = firstNonNull(
    str(record, "message_reference", "message_id"),
    num(record, "message_reference", "message_id"),
  );
  const timestamp = isoFromMs(num(record, "timestamp") ?? Date.parse(str(record, "timestamp") ?? ""));
  const message: BridgeMessage = {
    remote_id: id,
    sender_remote_id: senderId,
    sender_name: senderName,
    timestamp,
    direction: "incoming",
    kind,
    text: content.length === 0 ? null : content,
    media: null,
    reply_to_remote_id: replyTo,
    thread_id: null,
    mentions: discordMentions(record, content),
    poll,
    status: null,
    historical: false,
    voice_duration_ms: media?.durationMs ?? null,
    waveform: media?.waveform ?? null,
    view_once: false,
    ephemeral: flags !== null && (flags & 64) !== 0,
    expires_at: null,
  };
  return { chatId: channelId, message, media, mediaFallbackKind: media?.kind ?? null };
}

interface DiscordChannelInfo {
  name: string | null;
  type: number | null;
  parentId: string | null;
  recipients: string[];
}

interface DiscordDmPeer {
  channelId: string;
  userId: string;
  title: string;
  username: string | null;
  avatarUrl: string | null;
}

interface DiscordMemberMatch {
  userId: string;
  title: string;
  username: string | null;
  avatarUrl: string | null;
}

const DISCORD_DM_CACHE_TTL_MS = 15_000;
const DISCORD_DIRECTORY_MAX_GUILDS = 8;
/** Total wall-clock budget for one directory search or direct-chat resolve. */
const DISCORD_DIRECTORY_BUDGET_MS = 8_000;
/** Discord accepts up to 1000 members per search; keep each guild page bounded. */
const DISCORD_MEMBER_SEARCH_PAGE_LIMIT = 100;
/** Total unique member hits collected across guilds for one username resolve. */
const DISCORD_MEMBER_MATCH_BUDGET = 200;

function isDiscordTimeout(error: unknown): boolean {
  return error instanceof UpstreamError && error.upstreamCode === "timeout";
}

interface DiscordMemberSearchOptions {
  guilds: string[];
  deadline: number;
  limit: number;
  perGuildLimit: number;
  strict: boolean;
  stopWhen?: (match: DiscordMemberMatch) => boolean;
}

interface DiscordMemberSearchResult {
  matches: DiscordMemberMatch[];
  timedOut: boolean;
  upstreamError: UpstreamError | null;
}

function discordUserTitle(user: Record<string, unknown> | null): string | null {
  return str(user, "global_name") ?? str(user, "username") ?? str(user, "display_name");
}

function discordAvatarUrl(user: Record<string, unknown> | null): string | null {
  if (user === null) return null;
  const id = firstNonNull(str(user, "id"), num(user, "id"));
  const hash = str(user, "avatar");
  if (id === null || !/^\d{1,32}$/.test(id)) return null;
  if (hash === null || !/^[A-Za-z0-9_]+$/.test(hash)) return null;
  return `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=128`;
}

interface DiscordApiOptions {
  /** Bot mode sends `Authorization: Bot <token>`; user mode sends the raw token. */
  bot?: boolean;
  userAgent?: string;
}

class DiscordApi {
  private readonly base: string;
  private readonly authHeader: string;
  private readonly userAgent: string;

  constructor(token: string, base: string, options: DiscordApiOptions = {}) {
    this.base = base.replace(/\/+$/, "");
    this.authHeader = options.bot === false ? token : `Bot ${token}`;
    this.userAgent = options.userAgent ?? DISCORD_BOT_USER_AGENT;
  }

  async call<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    let response: Response;
    const isForm = body instanceof FormData;
    try {
      response = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          authorization: this.authHeader,
          "user-agent": this.userAgent,
          ...(body === undefined || isForm ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) }),
        signal: signal ?? AbortSignal.timeout(30_000),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError") throw new UpstreamError("discord", null, "timeout");
      if (name === "AbortError") throw new UpstreamError("discord", null, "aborted");
      throw new UpstreamError("discord", null);
    }
    if (response.status === 204) return undefined as T;
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const code = num(payload, "code");
      throw new UpstreamError("discord", response.status, code === null ? null : String(code));
    }
    return payload as T;
  }
}

export class DiscordAdapter implements ChatAdapter {
  readonly source: Source = "discord";

  createSession(context: AdapterContext): BaseChatSession {
    return new DiscordSession(context);
  }
}

export class DiscordSession extends BaseChatSession {
  private readonly api: DiscordApi;
  private readonly gatewayBase: string;
  private readonly intents: number;
  private readonly mode: "bot" | "user";
  private readonly channels = new Map<string, DiscordChannelInfo>();
  private readonly dmChannels = new Map<string, DiscordDmPeer>();
  private readonly dmByUser = new Map<string, string>();
  private readonly existingDmChannelIds = new Set<string>();
  private dmChannelsFetchedAt = 0;
  private ws: WebSocket | null = null;
  private abort: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private sequence: number | null = null;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private botId: string | null = null;
  private heartbeatAcked = true;

  constructor(context: AdapterContext) {
    super(context);
    // `mode: "user"` signs in with the person's own account token instead of a
    // bot application token.
    //
    // WARNING: Discord does not support user accounts on this API. Self-bots
    // are an unofficial, reverse-engineered integration and using one can get
    // the account permanently banned. The UI is expected to say so before the
    // credentials are stored; this adapter does not hide the risk.
    this.mode = asString(context.credentials["mode"])?.trim() === "user" ? "user" : "bot";
    const token =
      this.mode === "user"
        ? asString(context.credentials["user_token"])?.trim() ?? ""
        : asString(context.credentials["bot_token"])?.trim() ?? "";
    if (token === "") {
      throw new Error(
        this.mode === "user"
          ? "discord user credentials require user_token"
          : "discord credentials require bot_token",
      );
    }
    const apiBase =
      asString(context.credentials["api_base"])?.trim() || DISCORD_API_BASE;
    this.api = new DiscordApi(token, apiBase, {
      bot: this.mode !== "user",
      userAgent: this.mode === "user" ? DISCORD_USER_AGENT : DISCORD_BOT_USER_AGENT,
    });
    this.gatewayBase =
      asString(context.credentials["gateway_url"])?.trim() || DISCORD_GATEWAY_URL;
    let intents = context.config.discordIntents;
    const configured = context.credentials["intents"];
    if (typeof configured === "number" && Number.isInteger(configured)) intents = configured;
    if (context.credentials["enable_presence"] === true) intents |= 1 << 8;
    this.intents = intents;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.setConnecting();
    try {
      const me = await this.api.call<unknown>("GET", "/users/@me");
      this.botId = firstNonNull(str(me, "id"), num(me, "id"));
      this.setConnected(this.botId, str(me, "username"));
      this.context.logger.info(
        { accountId: this.context.accountId, source: "discord", mode: this.mode },
        this.mode === "user" ? "discord user session connected" : "discord bot connected",
      );
    } catch (error) {
      this.setError("discord authentication failed");
      throw error;
    }
    this.abort = new AbortController();
    this.loop = this.gatewayLoop(this.abort.signal);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.abort?.abort();
    this.abort = null;
    this.clearHeartbeat();
    this.ws?.close();
    this.ws = null;
    const loop = this.loop;
    this.loop = null;
    if (loop !== null) await loop.catch(() => undefined);
    if (this.state !== "error") this.setDisconnected();
  }

  private async gatewayLoop(signal: AbortSignal): Promise<void> {
    let backoff = 1_000;
    while (!this.stopped && !signal.aborted) {
      try {
        // `/gateway/bot` is app-only; user sessions use the plain `/gateway`
        // endpoint. Both return a `url` we can connect to.
        const gateway = await this.api.call<unknown>(
          "GET",
          this.mode === "user" ? "/gateway" : "/gateway/bot",
          undefined,
          signal,
        );
        const url = this.resumeUrl ?? str(gateway, "url") ?? this.gatewayBase;
        await this.gatewayOnce(url, signal);
        backoff = 1_000;
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "discord",
            error: error instanceof Error ? error.name : "unknown",
          },
          "discord gateway error; retrying",
        );
      }
      if (this.stopped || signal.aborted) return;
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

  private gatewayOnce(baseUrl: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const url = `${baseUrl.replace(/\/+$/, "")}/?v=10&encoding=json`;
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        this.clearHeartbeat();
        if (this.ws === ws) this.ws = null;
        resolve();
      };

      const send = (payload: unknown): void => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      };

      ws.on("message", (data: RawData) => {
        let payload: unknown;
        try {
          payload = JSON.parse(data.toString());
        } catch {
          return;
        }
        const op = num(payload, "op");
        const eventType = str(payload, "t");
        const seq = num(payload, "s");
        if (seq !== null) this.sequence = seq;

        if (op === 10) {
          const interval = num(payload, "d", "heartbeat_interval") ?? 41_250;
          this.startHeartbeat(interval, send);
          if (this.sessionId !== null) {
            send({
              op: 6,
              d: { token: this.tokenForGateway(), session_id: this.sessionId, seq: this.sequence },
            });
          } else {
            send({
              op: 2,
              d: {
                token: this.tokenForGateway(),
                intents: this.intents,
                properties: { os: "linux", browser: "ppipac-bridge-chat", device: "ppipac-bridge-chat" },
              },
            });
          }
          return;
        }
        if (op === 11) {
          this.heartbeatAcked = true;
          return;
        }
        if (op === 7) {
          ws.close();
          return;
        }
        if (op === 9) {
          const resumable = bool(payload, "d") === true;
          if (!resumable) {
            this.sessionId = null;
            this.sequence = null;
            this.resumeUrl = null;
          }
          ws.close();
          return;
        }
        if (op === 0 && eventType !== null) {
          this.handleDispatch(eventType, payload);
        }
      });

      ws.on("close", () => {
        finish();
      });
      ws.on("error", () => {
        finish();
        try {
          ws.close();
        } catch {
          // ignore
        }
      });

      const onAbort = (): void => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        finish();
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private tokenForGateway(): string {
    if (this.mode === "user") {
      return asString(this.context.credentials["user_token"])?.trim() ?? "";
    }
    return asString(this.context.credentials["bot_token"])?.trim() ?? "";
  }

  private startHeartbeat(interval: number, send: (payload: unknown) => void): void {
    this.clearHeartbeat();
    this.heartbeatAcked = true;
    const beat = (): void => {
      if (!this.heartbeatAcked) {
        this.ws?.close();
        return;
      }
      this.heartbeatAcked = false;
      send({ op: 1, d: this.sequence });
    };
    const timer = setInterval(beat, interval);
    timer.unref?.();
    this.heartbeatTimer = timer;
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private handleDispatch(eventType: string, payload: unknown): void {
    const data = asRecord(payload)?.["d"];
    switch (eventType) {
      case "READY": {
        this.sessionId = str(data, "session_id");
        this.resumeUrl = str(data, "resume_gateway_url");
        const user = asRecord(asRecord(data)?.["user"]);
        this.botId = firstNonNull(str(user, "id"), num(user, "id")) ?? this.botId;
        this.setConnected(this.botId, str(user, "username"));
        for (const guild of asArray(asRecord(data)?.["guilds"])) {
          this.cacheGuildChannels(guild);
        }
        for (const channel of asArray(asRecord(data)?.["private_channels"])) {
          this.cacheChannel(channel);
        }
        return;
      }
      case "RESUMED":
        this.setConnected(this.botId, this.displayName);
        return;
      case "GUILD_CREATE": {
        this.cacheGuildChannels(data);
        return;
      }
      case "CHANNEL_CREATE":
      case "CHANNEL_UPDATE": {
        this.cacheChannel(data);
        return;
      }
      case "THREAD_CREATE": {
        const channel = asRecord(data);
        const id = firstNonNull(str(channel, "id"), num(channel, "id"));
        if (id !== null) {
          this.cacheChannel(channel);
          this.context.emit("chat", {
            remote_id: id,
            title: str(channel, "name") ?? id,
            kind: "thread",
            parent_remote_id: str(channel, "parent_id"),
            last_message_at: nowRfc3339(),
          });
        }
        return;
      }
      case "MESSAGE_CREATE": {
        void this.handleMessage(data);
        return;
      }
      case "MESSAGE_UPDATE": {
        this.handleMessageUpdate(data);
        return;
      }
      case "MESSAGE_DELETE": {
        const channelId = firstNonNull(str(data, "channel_id"), num(data, "channel_id"));
        const messageId = firstNonNull(str(data, "id"), num(data, "id"));
        if (channelId !== null && messageId !== null) {
          this.context.emit("message_delete", {
            chat_remote_id: channelId,
            message_remote_id: messageId,
            deleted_at: nowRfc3339(),
          });
        }
        return;
      }
      case "MESSAGE_REACTION_ADD":
      case "MESSAGE_REACTION_REMOVE": {
        this.handleReaction(data, eventType === "MESSAGE_REACTION_REMOVE");
        return;
      }
      case "TYPING_START": {
        const channelId = firstNonNull(str(data, "channel_id"), num(data, "channel_id"));
        const userId = firstNonNull(str(data, "user_id"), num(data, "user_id"));
        if (channelId !== null && userId !== null && userId !== this.botId) {
          this.context.emit("typing", {
            chat_remote_id: channelId,
            sender_remote_id: userId,
            is_typing: true,
            timestamp: nowRfc3339(),
          });
        }
        return;
      }
      case "PRESENCE_UPDATE": {
        const userId = firstNonNull(str(data, "user", "id"), num(data, "user", "id"));
        const status = str(data, "status");
        if (userId !== null && status !== null) {
          this.context.emit("presence", {
            sender_remote_id: userId,
            status: discordPresence(status),
            timestamp: nowRfc3339(),
          });
        }
        return;
      }
      default:
        return;
    }
  }

  private cacheGuildChannels(guild: unknown): void {
    for (const channel of asArray(asRecord(guild)?.["channels"])) {
      this.cacheChannel(channel);
    }
  }

  private cacheChannel(channel: unknown): void {
    const record = asRecord(channel);
    if (record === null) return;
    const id = firstNonNull(str(record, "id"), num(record, "id"));
    if (id === null) return;
    const type = num(record, "type");
    const recipientRecords = asArray(record["recipients"])
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null);
    this.channels.set(id, {
      name: str(record, "name"),
      type,
      parentId: str(record, "parent_id"),
      recipients: recipientRecords
        .map((user) => firstNonNull(
          str(user, "global_name"),
          str(user, "username"),
          str(user, "id"),
          num(user, "id"),
        ))
        .filter((value): value is string => value !== null),
    });
    // Type 1 is a 1:1 DM channel; cache the recipient so directory search and
    // direct-chat resolution can map user id <-> channel id without extra calls.
    if (type === 1) {
      // Track every DM channel id we have seen so an idempotent POST can be
      // reported as an existing chat instead of a newly created one, even when
      // the channel payload lacked recipients.
      this.existingDmChannelIds.add(id);
    }
    if (type === 1 && recipientRecords.length > 0) {
      const user = recipientRecords[0] ?? null;
      const userId = firstNonNull(str(user, "id"), num(user, "id"));
      if (user !== null && userId !== null) {
        this.cacheDmPeer({
          channelId: id,
          userId,
          title: discordUserTitle(user) ?? userId,
          username: str(user, "username"),
          avatarUrl: discordAvatarUrl(user),
        });
      }
    }
  }

  private cacheDmPeer(peer: DiscordDmPeer): void {
    this.dmChannels.set(peer.channelId, peer);
    this.dmByUser.set(peer.userId, peer.channelId);
  }

  /** Signal bounded by the shared operation deadline; expired budgets fail as timeout. */
  private directorySignal(deadline: number): AbortSignal {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new UpstreamError("discord", null, "timeout");
    return AbortSignal.timeout(remaining);
  }

  /** Refresh the DM channel cache from Discord; falls back to cached entries. */
  private async refreshDmChannels(
    force = false,
    deadline = Date.now() + DISCORD_DIRECTORY_BUDGET_MS,
  ): Promise<void> {
    if (!force && Date.now() - this.dmChannelsFetchedAt < DISCORD_DM_CACHE_TTL_MS) {
      return;
    }
    try {
      const channels = await this.api.call<unknown>(
        "GET",
        "/users/@me/channels",
        undefined,
        this.directorySignal(deadline),
      );
      for (const raw of asArray(channels)) {
        const record = asRecord(raw);
        const type = num(record, "type");
        if (type === 1) this.cacheChannel(record);
      }
      this.dmChannelsFetchedAt = Date.now();
    } catch (error) {
      rethrowIfRateLimited(error, "discord");
      if (isDiscordTimeout(error)) throw error;
      // User sessions may lack access to the DM list; cached channels remain.
      this.context.logger.debug(
        {
          accountId: this.context.accountId,
          source: "discord",
          error: error instanceof Error ? error.name : "unknown",
        },
        "discord DM channel listing failed",
      );
    }
  }

  private existingDmContacts(query: string, limit: number): DirectoryContact[] {
    const needle = query.toLowerCase();
    const contacts: DirectoryContact[] = [];
    const seen = new Set<string>();
    for (const peer of this.dmChannels.values()) {
      if (contacts.length >= limit) break;
      if (seen.has(peer.userId)) continue;
      if (
        needle !== "" &&
        !peer.title.toLowerCase().includes(needle) &&
        !(peer.username ?? "").toLowerCase().includes(needle) &&
        peer.userId !== query
      ) {
        continue;
      }
      seen.add(peer.userId);
      contacts.push(
        makeDirectoryContact({
          remote_id: peer.channelId,
          user_id: peer.userId,
          title: peer.title,
          username: peer.username,
          avatar_url: peer.avatarUrl,
          existing_chat: true,
        }),
      );
    }
    return contacts;
  }

  private async searchGuildMembers(
    query: string,
    options: DiscordMemberSearchOptions,
  ): Promise<DiscordMemberSearchResult> {
    const matches: DiscordMemberMatch[] = [];
    const seen = new Set<string>();
    let timedOut = false;
    let upstreamError: UpstreamError | null = null;
    for (const guildId of options.guilds) {
      if (matches.length >= options.limit) break;
      if (Date.now() >= options.deadline) {
        timedOut = true;
        break;
      }
      try {
        const perGuildLimit = Math.max(1, Math.min(1_000, options.perGuildLimit));
        const result = await this.api.call<unknown>(
          "GET",
          `/guilds/${encodeURIComponent(guildId)}/members/search?query=${encodeURIComponent(query)}&limit=${perGuildLimit}`,
          undefined,
          this.directorySignal(options.deadline),
        );
        for (const raw of asArray(result)) {
          if (matches.length >= options.limit) break;
          const member = asRecord(raw);
          const user = asRecord(member?.["user"]);
          if (user === null) continue;
          if (bool(user, "bot") === true) continue;
          const userId = firstNonNull(str(user, "id"), num(user, "id"));
          if (userId === null || userId === this.botId || seen.has(userId)) continue;
          seen.add(userId);
          const match: DiscordMemberMatch = {
            userId,
            title: discordUserTitle(user) ?? str(member, "nick") ?? userId,
            username: str(user, "username"),
            avatarUrl: discordAvatarUrl(user),
          };
          matches.push(match);
          if (options.stopWhen !== undefined && options.stopWhen(match)) {
            return { matches, timedOut, upstreamError };
          }
        }
      } catch (error) {
        rethrowIfRateLimited(error, "discord");
        if (isDiscordTimeout(error)) throw error;
        if (error instanceof UpstreamError) {
          if (error.status === 404) {
            // Guild vanished or is not visible to this token: skip it and
            // keep searching the remaining guilds.
            continue;
          }
          if (error.status === 401 || error.status === 403) {
            if (options.strict) throw error;
            // Missing GUILD_MEMBERS intent/permission or a scope-limited user
            // token: stop calling member search and keep existing DMs/results.
            break;
          }
          upstreamError = upstreamError ?? error;
          // Other guild failures are skipped so one guild cannot break search.
          continue;
        }
        upstreamError = upstreamError ?? new UpstreamError("discord", null);
      }
    }
    return { matches, timedOut, upstreamError };
  }

  private async resolveGuildIds(deadline: number, strict: boolean): Promise<string[]> {
    try {
      const guilds = await this.api.call<unknown>(
        "GET",
        "/users/@me/guilds",
        undefined,
        this.directorySignal(deadline),
      );
      const ids: string[] = [];
      for (const raw of asArray(guilds)) {
        const guild = asRecord(raw);
        const id = firstNonNull(str(guild, "id"), num(guild, "id"));
        if (id !== null) ids.push(id);
        if (ids.length >= DISCORD_DIRECTORY_MAX_GUILDS) break;
      }
      return ids;
    } catch (error) {
      rethrowIfRateLimited(error, "discord");
      if (isDiscordTimeout(error)) throw error;
      if (strict && error instanceof UpstreamError && error.status !== 404) throw error;
      return [];
    }
  }

  private async searchGuildMembersForQuery(
    query: string,
    limit: number,
    deadline: number,
    options: {
      strict?: boolean;
      perGuildLimit?: number;
      stopWhen?: (match: DiscordMemberMatch) => boolean;
    } = {},
  ): Promise<DiscordMemberSearchResult> {
    const strict = options.strict === true;
    const guilds = await this.resolveGuildIds(deadline, strict);
    if (guilds.length === 0) return { matches: [], timedOut: false, upstreamError: null };
    return await this.searchGuildMembers(query, {
      guilds,
      deadline,
      limit,
      perGuildLimit:
        options.perGuildLimit ?? Math.max(1, Math.min(limit, DISCORD_MEMBER_SEARCH_PAGE_LIMIT)),
      strict,
      ...(options.stopWhen === undefined ? {} : { stopWhen: options.stopWhen }),
    });
  }

  override async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResult> {
    const deadline = Date.now() + DISCORD_DIRECTORY_BUDGET_MS;
    const limit = boundedLimit(request.limit);
    await this.refreshDmChannels(false, deadline);
    const query = request.q.trim();
    if (query === "") {
      return { contacts: this.existingDmContacts("", limit) };
    }
    const contacts = this.existingDmContacts(query, limit);
    if (contacts.length >= limit) return { contacts };
    const seen = new Set(
      contacts.map((contact) => contact.user_id).filter((id): id is string => id !== undefined),
    );
    const remaining = limit - contacts.length;
    if (Date.now() >= deadline) return { contacts };
    const search = await this.searchGuildMembersForQuery(query, remaining, deadline, {
      perGuildLimit: remaining,
    });
    for (const match of search.matches) {
      if (contacts.length >= limit) break;
      if (seen.has(match.userId)) continue;
      seen.add(match.userId);
      const channelId = this.dmByUser.get(match.userId);
      const existing = channelId === undefined ? undefined : this.dmChannels.get(channelId);
      contacts.push(
        makeDirectoryContact({
          remote_id: existing?.channelId ?? null,
          user_id: match.userId,
          title: existing?.title ?? match.title,
          username: existing?.username ?? match.username,
          avatar_url: existing?.avatarUrl ?? match.avatarUrl,
          existing_chat: existing !== undefined,
        }),
      );
    }
    return { contacts };
  }

  override async resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult> {
    if (
      request.phone !== undefined &&
      request.remote_id === undefined &&
      request.user_id === undefined &&
      request.username === undefined
    ) {
      throw new UnsupportedError("discord does not support phone number lookup");
    }
    const deadline = Date.now() + DISCORD_DIRECTORY_BUDGET_MS;
    await this.refreshDmChannels(false, deadline);

    const existingResult = (peer: DiscordDmPeer): DirectChatResult => ({
      chat: makeDirectChatInfo({
        remote_id: peer.channelId,
        title: peer.title,
        username: peer.username,
        avatar_url: peer.avatarUrl,
      }),
      created: false,
    });

    let userId: string | null = null;
    let pendingTitle: string | null = request.title ?? null;
    let pendingUsername: string | null = null;
    let pendingAvatar: string | null = null;

    if (request.remote_id !== undefined) {
      const byChannel = this.dmChannels.get(request.remote_id);
      if (byChannel !== undefined) return existingResult(byChannel);
      const byUserChannel = this.dmByUser.get(request.remote_id);
      const byUser =
        byUserChannel === undefined ? undefined : this.dmChannels.get(byUserChannel);
      if (byUser !== undefined) return existingResult(byUser);
      // The caller may hold an existing DM channel id from before this bridge
      // session's cache was populated. Resolve it directly without creating.
      try {
        const channel = await this.api.call<unknown>(
          "GET",
          `/channels/${encodeURIComponent(request.remote_id)}`,
          undefined,
          this.directorySignal(deadline),
        );
        const record = asRecord(channel);
        if (record !== null && num(record, "type") === 1) {
          this.cacheChannel(record);
          const peer = this.dmChannels.get(request.remote_id);
          if (peer !== undefined) return existingResult(peer);
        }
      } catch (error) {
        rethrowIfRateLimited(error, "discord");
        if (isDiscordTimeout(error)) throw error;
      }
      // Legacy callers may pass a user id as remote_id; only use that when
      // no explicit user_id/username takes precedence.
      if (request.user_id === undefined && request.username === undefined) {
        userId = request.remote_id;
      }
    }
    if (request.user_id !== undefined) userId = request.user_id;

    if (userId !== null) {
      const channelId = this.dmByUser.get(userId);
      const existing = channelId === undefined ? undefined : this.dmChannels.get(channelId);
      if (existing !== undefined) return existingResult(existing);
    }

    if (userId === null && request.username !== undefined) {
      const username = request.username.trim().replace(/^@/, "");
      const lower = username.toLowerCase();
      const existingDmPeers = [...this.dmChannels.values()];
      const existingUsername = existingDmPeers.find(
        (peer) => (peer.username ?? "").toLowerCase() === lower,
      );
      if (existingUsername !== undefined) return existingResult(existingUsername);
      const existingTitle = existingDmPeers.find(
        (peer) => peer.title.toLowerCase() === lower,
      );
      // Discord usernames are unique under the new system; resolve through
      // shared-guild member search and require an exact username/global_name
      // match. Search across guilds until an exact username match is found.
      const search = await this.searchGuildMembersForQuery(
        username,
        DISCORD_MEMBER_MATCH_BUDGET,
        deadline,
        {
          strict: true,
          perGuildLimit: DISCORD_MEMBER_SEARCH_PAGE_LIMIT,
          stopWhen: (item) => (item.username ?? "").toLowerCase() === lower,
        },
      );
      const match =
        search.matches.find((item) => (item.username ?? "").toLowerCase() === lower) ??
        search.matches.find((item) => item.title.toLowerCase() === lower);
      if (match === undefined) {
        if (search.upstreamError !== null) throw search.upstreamError;
        if (search.timedOut) throw new UpstreamError("discord", null, "timeout");
        if (existingTitle !== undefined) return existingResult(existingTitle);
        throw new NotFoundError("discord user not found");
      }
      userId = match.userId;
      pendingTitle = match.title;
      pendingUsername = match.username;
      pendingAvatar = match.avatarUrl;
      const channelId = this.dmByUser.get(userId);
      const existing = channelId === undefined ? undefined : this.dmChannels.get(channelId);
      if (existing !== undefined) return existingResult(existing);
    }

    if (userId === null) {
      if (request.phone !== undefined) {
        throw new UnsupportedError("discord does not support phone number lookup");
      }
      throw new UnsupportedError("discord direct chat requires a user id or username");
    }

    // POST /users/@me/channels is idempotent on Discord and returns the
    // existing DM channel when one already exists. No message is sent.
    let result: unknown;
    try {
      result = await this.api.call<unknown>(
        "POST",
        "/users/@me/channels",
        { recipient_id: userId },
        this.directorySignal(deadline),
      );
    } catch (error) {
      rethrowIfRateLimited(error, "discord");
      if (error instanceof UpstreamError && (error.status === 400 || error.status === 404)) {
        throw new NotFoundError("discord user not found");
      }
      throw error;
    }
    const record = asRecord(result);
    const channelId = firstNonNull(str(record, "id"), num(record, "id"));
    if (channelId === null) {
      throw new UpstreamError("discord", 200, "missing_channel_id");
    }
    // POST /users/@me/channels is idempotent: if the returned channel id was
    // already known from the DM listing/cache, it predates this call.
    const existed = this.existingDmChannelIds.has(channelId);
    this.cacheChannel(record);
    const peer = this.dmChannels.get(channelId);
    return {
      chat: makeDirectChatInfo({
        remote_id: channelId,
        title: peer?.title ?? pendingTitle ?? request.username ?? userId,
        username: peer?.username ?? pendingUsername,
        avatar_url: peer?.avatarUrl ?? pendingAvatar,
      }),
      created: !existed,
    };
  }

  private async channelInfo(channelId: string): Promise<DiscordChannelInfo> {
    const cached = this.channels.get(channelId);
    if (cached !== undefined) return cached;
    try {
      const channel = await this.api.call<unknown>("GET", `/channels/${channelId}`);
      this.cacheChannel(channel);
      return this.channels.get(channelId) ?? {
        name: null,
        type: null,
        parentId: null,
        recipients: [],
      };
    } catch {
      return { name: null, type: null, parentId: null, recipients: [] };
    }
  }

  private async handleMessage(data: unknown): Promise<void> {
    const raw = asRecord(data);
    if (raw === null) return;
    const author = asRecord(raw["author"]);
    const authorId = firstNonNull(str(author, "id"), num(author, "id"));
    if (authorId !== null && authorId === this.botId) return;

    const normalized = normalizeDiscordMessage(data);
    if (normalized === null) return;
    const info = await this.channelInfo(normalized.chatId);
    const chat: ChatRef = chatRef(
      normalized.chatId,
      info.name ?? info.recipients[0] ?? normalized.chatId,
      discordChatKind(info.type),
    );

    if (normalized.media !== null) {
      const uploaded = await this.ingestRemoteMedia(normalized.media.url, {
        kind: normalized.media.kind,
        mimeType: normalized.media.mimeType,
        fileName: safeFileName(normalized.media.fileName, `${normalized.message.remote_id}.bin`),
        width: normalized.media.width,
        height: normalized.media.height,
        durationMs: normalized.media.durationMs,
      });
      if (uploaded !== null) normalized.message.media = uploaded;
    }

    // A message in a thread has the thread channel as channel_id; expose the
    // parent where Discord tells us.
    if (info.type !== null && [10, 11, 12].includes(info.type)) {
      normalized.message.thread_id = normalized.chatId;
    }

    this.context.emit("message", {
      chat,
      message: normalized.message,
      raw_metadata: { guild_id: str(raw, "guild_id") },
    });
  }

  private handleMessageUpdate(data: unknown): void {
    const record = asRecord(data);
    if (record === null) return;
    const channelId = firstNonNull(str(record, "channel_id"), num(record, "channel_id"));
    const messageId = firstNonNull(str(record, "id"), num(record, "id"));
    if (channelId === null || messageId === null) return;
    const content = str(record, "content");
    const poll = normalizeDiscordPoll(record["poll"], messageId);
    this.context.emit("message_update", {
      chat_remote_id: channelId,
      message_remote_id: messageId,
      text: content,
      edited_at: isoFromMs(Date.parse(str(record, "edited_timestamp") ?? "") || Date.now()),
      thread_id: null,
      poll,
    });
    if (poll !== null) {
      this.context.emit("poll_update", {
        chat_remote_id: channelId,
        message_remote_id: messageId,
        poll,
      });
    }
  }

  private handleReaction(data: unknown, remove: boolean): void {
    const record = asRecord(data);
    if (record === null) return;
    const channelId = firstNonNull(str(record, "channel_id"), num(record, "channel_id"));
    const messageId = firstNonNull(str(record, "message_id"), num(record, "message_id"));
    const userId = firstNonNull(str(record, "user_id"), num(record, "user_id"));
    const emojiRecord = asRecord(record["emoji"]);
    const emoji =
      str(emojiRecord, "name") ??
      (str(emojiRecord, "id") === null ? null : `<:${str(emojiRecord, "name") ?? "emoji"}:${str(emojiRecord, "id")}>`);
    if (channelId === null || messageId === null || userId === null || emoji === null) return;
    if (userId === this.botId) return;
    this.context.emit("reaction", {
      chat_remote_id: channelId,
      message_remote_id: messageId,
      emoji,
      sender_remote_id: userId,
      timestamp: nowRfc3339(),
      remove,
    });
  }

  override async send(request: SendRequest): Promise<SendResult> {
    const channelId = request.thread_id ?? request.remote_id;
    if (request.kind === "poll" && request.poll != null) {
      const input = normalizePollInput(request.poll, `poll-${channelId}`);
      const hours = pollDurationHours(input.expires_at);
      const result = await this.api.call<unknown>("POST", `/channels/${channelId}/messages`, {
        poll: {
          question: { text: input.question },
          answers: input.options.map((option) => ({ poll_media: { text: option.text } })),
          duration: hours,
          allow_multiselection: input.multiple,
          layout_type: "DEFAULT",
        },
      });
      const messageId = firstNonNull(str(result, "message_id"), num(result, "id")) ?? "unknown";
      const poll = normalizeDiscordPoll(asRecord(result)?.["poll"], messageId) ??
        emptyPoll(input, true, messageId);
      this.context.emit("poll", {
        chat_remote_id: channelId,
        message_remote_id: messageId,
        poll,
        thread_id: request.thread_id ?? null,
      });
      return { remote_message_id: messageId, timestamp: nowRfc3339() };
    }

    if (request.media !== null && request.media !== undefined) {
      const fetched = await this.fetchOutgoingMedia(request.media.id);
      const fileName = safeFileName(request.media.file_name, "file");
      const voice = (request.media.kind ?? request.kind) === "voice";
      const waveform = voice ? encodeDiscordWaveform(request.media.waveform ?? null) : null;
      const form = new FormData();
      form.append(
        "payload_json",
        JSON.stringify({
          ...(request.text !== null && request.text !== undefined ? { content: request.text } : {}),
          ...(request.reply_to !== null && request.reply_to !== undefined
            ? { message_reference: { message_id: request.reply_to, channel_id: channelId, fail_if_not_exists: false } }
            : {}),
          ...(voice ? { flags: 8192 } : {}),
          attachments: [
            {
              id: "0",
              filename: fileName,
              ...(voice && request.media.duration_ms !== null && request.media.duration_ms !== undefined
                ? { duration_secs: request.media.duration_ms / 1000 }
                : {}),
              ...(waveform !== null ? { waveform } : {}),
            },
          ],
        }),
      );
      form.append(
        "files[0]",
        new Blob([new Uint8Array(fetched.buffer)], {
          type: request.media.mime_type ?? fetched.contentType,
        }),
        fileName,
      );
      const result = await this.api.call<unknown>("POST", `/channels/${channelId}/messages`, form);
      const messageId = firstNonNull(str(result, "id"), num(result, "id")) ?? "unknown";
      return { remote_message_id: messageId, timestamp: nowRfc3339() };
    }

    const result = await this.api.call<unknown>("POST", `/channels/${channelId}/messages`, {
      content: request.text ?? "",
      ...(request.reply_to !== null && request.reply_to !== undefined
        ? { message_reference: { message_id: request.reply_to, channel_id: channelId, fail_if_not_exists: false } }
        : {}),
    });
    const messageId = firstNonNull(str(result, "id"), num(result, "id")) ?? "unknown";
    return { remote_message_id: messageId, timestamp: nowRfc3339() };
  }

  override async edit(request: {
    remote_id: string;
    message_remote_id: string;
    text: string;
  }): Promise<void> {
    await this.api.call(
      "PATCH",
      `/channels/${request.remote_id}/messages/${request.message_remote_id}`,
      { content: request.text },
    );
  }

  override async delete(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    await this.api.call(
      "DELETE",
      `/channels/${request.remote_id}/messages/${request.message_remote_id}`,
    );
  }

  override async leave(request: { remote_id: string }): Promise<void> {
    const info = await this.channelInfo(request.remote_id);
    // Discord group DMs (type 3) are left by deleting the channel. A guild
    // channel or server is a different action; do not pretend to leave one.
    if (info.type !== 3) {
      throw new BadRequestError(
        "Discord can only leave a group DM; leaving a server is not supported here.",
      );
    }
    await this.api.call("DELETE", `/channels/${request.remote_id}`);
  }

  override async read(request: {
    remote_id: string;
    message_remote_ids?: string[];
    timestamp?: string | null;
  }): Promise<void> {
    const messageId = request.message_remote_ids?.[request.message_remote_ids.length - 1];
    if (messageId === undefined) {
      // Discord has no channel-wide read cursor for bots.
      this.unsupported("read markers by timestamp");
    }
    await this.api.call(
      "POST",
      `/channels/${request.remote_id}/messages/${messageId}/ack`,
    );
  }

  override async typing(request: { remote_id: string; is_typing: boolean }): Promise<void> {
    if (!request.is_typing) return;
    await this.api.call("POST", `/channels/${request.remote_id}/typing`);
  }

  override async react(request: {
    remote_id: string;
    message_remote_id: string;
    emoji: string;
    remove?: boolean;
  }): Promise<void> {
    const encoded = encodeURIComponent(request.emoji);
    const path = `/channels/${request.remote_id}/messages/${request.message_remote_id}/reactions/${encoded}/@me`;
    await this.api.call(request.remove === true ? "DELETE" : "PUT", path);
  }

  override async vote(): Promise<void> {
    // Discord does not expose a bot vote endpoint; polls accept human votes in
    // the Discord client only.
    this.unsupported("bot voting in native polls");
  }

  override async closePoll(): Promise<void> {
    // Discord polls cannot be ended early by bots; duration controls closure.
    this.unsupported("closing polls early");
  }

  override async mute(_request: MuteRequest): Promise<MuteResult> {
    // Per-channel notification overrides are not in the public REST API and a
    // guild-wide mute would affect unrelated channels.
    return { applied: false, reason: "unsupported_api" };
  }
}

/** Discord voice messages provide a base64 waveform; normalize to 0-100. */
function encodeDiscordWaveform(samples: number[] | null): string | null {
  if (samples === null || samples.length === 0) return null;
  const bytes = samples.map((sample) =>
    Math.max(0, Math.min(255, Math.round((sample / 100) * 255))),
  );
  return Buffer.from(bytes).toString("base64");
}

function decodeDiscordWaveform(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const samples = value.filter((item): item is number => typeof item === "number");
    return samples.length > 0 ? samples.map((item) => Math.max(0, Math.min(100, Math.round(item)))) : null;
  }
  if (typeof value !== "string" || value === "") return null;
  try {
    const bytes = Buffer.from(value, "base64");
    if (bytes.byteLength === 0) return null;
    return [...bytes].map((byte) => Math.round((byte / 255) * 100));
  } catch {
    return null;
  }
}

function discordPresence(status: string): "online" | "offline" | "away" | "dnd" {
  switch (status) {
    case "online":
      return "online";
    case "idle":
      return "away";
    case "dnd":
      return "dnd";
    default:
      return "offline";
  }
}

function pollDurationHours(expiresAt: string | null): number {
  if (expiresAt === null) return 24;
  const seconds = unixSeconds(expiresAt);
  if (seconds === null) return 24;
  const hours = Math.ceil((seconds - Math.floor(Date.now() / 1000)) / 3600);
  return Math.max(1, Math.min(768, hours));
}
