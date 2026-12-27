import WebSocket, { type RawData } from "ws";

import { NotFoundError, UnsupportedError, UpstreamError, rethrowIfRateLimited } from "../errors.js";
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
  Backoff,
  bool,
  cleanEmoji,
  isoFromUnix,
  mediaKindFromMime,
  nowRfc3339,
  num,
  safeFileName,
  sleep,
  slackMentionIds,
  str,
} from "../util.js";
import {
  applyVote,
  closePoll as closePollObject,
  emptyPoll,
  normalizePollInput,
} from "../polls.js";
import { BaseChatSession, boundedLimit, chatRef, makeDirectChatInfo, makeDirectoryContact, type AdapterContext, type ChatAdapter } from "./base.js";

const SLACK_API_BASE = "https://slack.com/api";

export interface SlackFileDescriptor {
  url: string;
  kind: MediaKind;
  mimeType: string | null;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  waveform: number[] | null;
  ephemeral: boolean;
}

export interface NormalizedSlackMessage {
  channelId: string;
  message: BridgeMessage;
  files: SlackFileDescriptor[];
  subtype: string | null;
  isBot: boolean;
  botId: string | null;
}

function slackChatKind(channelType: string | null): ChatKind {
  switch (channelType) {
    case "im":
      return "direct";
    case "mpim":
    case "group":
      return "group";
    case "channel":
      return "channel";
    default:
      return "unknown";
  }
}

export function slackMentions(event: unknown, text: string): Mention[] {
  const result = new Map<string, Mention>();
  for (const id of slackMentionIds(text)) {
    result.set(id, { id, name: null });
  }
  void event;
  return [...result.values()];
}

export function normalizeSlackMessage(event: unknown): NormalizedSlackMessage | null {
  const record = asRecord(event);
  if (record === null) return null;
  const channelId =
    str(record, "channel") ?? str(record, "channel_id") ?? str(record, "item", "channel");
  if (channelId === null) return null;
  const subtype = str(record, "subtype");
  const text = str(record, "text") ?? "";
  const ts = str(record, "ts") ?? str(record, "event_ts") ?? "unknown";
  const threadTs = str(record, "thread_ts");
  const userId = str(record, "user") ?? str(record, "bot_id") ?? "unknown";
  const files = asArray(record["files"])
    .map((file): SlackFileDescriptor | null => {
      const item = asRecord(file);
      if (item === null) return null;
      const url = str(item, "url_private_download") ?? str(item, "url_private");
      if (url === null) return null;
      const mime = str(item, "mimetype");
      const name = str(item, "name") ?? str(item, "title");
      const duration = num(item, "duration");
      const waveform = asArray(item["waveform"])
        .map((sample) => (typeof sample === "number" ? Math.max(0, Math.min(100, Math.round(sample))) : null))
        .filter((sample): sample is number => sample !== null);
      const voiceMode = str(item, "mode") === "voice_only";
      return {
        url,
        kind: voiceMode ? "voice" : mediaKindFromMime(mime, name),
        mimeType: mime,
        fileName: name,
        width: num(item, "original_w"),
        height: num(item, "original_h"),
        // Slack reports audio duration in seconds when present.
        durationMs: duration === null ? null : Math.round(duration * 1000),
        waveform: waveform.length > 0 ? waveform : null,
        ephemeral: str(item, "mode") === "ephemeral",
      };
    })
    .filter((file): file is SlackFileDescriptor => file !== null);

  const kind: BridgeMessage["kind"] =
    subtype === "file_share" && files.length > 0 ? files[0]?.kind ?? "document" : "text";
  const isBot = str(record, "bot_id") !== null || subtype === "bot_message";
  const message: BridgeMessage = {
    remote_id: ts,
    sender_remote_id: userId,
    sender_name: str(record, "username") ?? userId,
    timestamp: isoFromUnix(Number.parseFloat(ts)),
    direction: "incoming",
    kind,
    text: text.length === 0 ? null : text,
    media: null,
    reply_to_remote_id: threadTs,
    thread_id: threadTs,
    mentions: slackMentions(record, text),
    poll: null,
    status: null,
    historical: false,
    voice_duration_ms: files[0]?.durationMs ?? null,
    waveform: files[0]?.waveform ?? null,
    view_once: false,
    ephemeral: subtype === "ephemeral" || record["hidden"] === true,
    expires_at: null,
  };
  return {
    channelId,
    message,
    files,
    subtype,
    isBot,
    botId: str(record, "bot_id"),
  };
}

interface SlackChannelInfo {
  name: string | null;
  isIm: boolean;
  userId: string | null;
}

interface SlackUserEntry {
  id: string;
  title: string;
  username: string | null;
  email: string | null;
  avatarUrl: string | null;
}

interface SlackImEntry {
  channelId: string;
  userId: string;
}

interface SlackCacheEntry<T> {
  at: number;
  value: T;
}

interface SlackImCacheEntry extends SlackCacheEntry<Map<string, SlackImEntry>> {
  /** False when the list came from opening one DM or hit the page cap. */
  complete: boolean;
}

const SLACK_USERS_CACHE_TTL_MS = 60_000;
const SLACK_IM_CACHE_TTL_MS = 30_000;
const SLACK_USERS_MAX_PAGES = 5;
const SLACK_IM_MAX_PAGES = 3;

interface SlackPollEntry {
  poll: Poll;
  channelId: string;
  messageId: string;
  question: string;
}

interface SlackApiOptions {
  fetchImpl?: typeof fetch;
  /**
   * The value of the web client's `d` cookie. Only set for user sessions; bot
   * tokens authenticate without it.
   */
  cookie?: string | null;
}

class SlackApi {
  private readonly token: string;
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly cookie: string | null;

  constructor(token: string, base: string, options: SlackApiOptions = {}) {
    this.token = token;
    this.base = base.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.cookie = options.cookie ?? null;
  }

  private headers(contentType: string, authorization = `Bearer ${this.token}`): Record<string, string> {
    return {
      authorization,
      ...(this.cookie === null ? {} : { cookie: `d=${this.cookie}` }),
      "content-type": contentType,
    };
  }

  async call<T>(method: string, body?: Record<string, unknown>): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}/${method}`, {
        method: "POST",
        headers: this.headers("application/json; charset=utf-8"),
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new UpstreamError("slack", null);
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || asRecord(payload)?.["ok"] !== true) {
      const error = str(payload, "error");
      const code = error !== null && /^[a-z0-9_]+$/.test(error) ? error : null;
      throw new UpstreamError("slack", response.status, code);
    }
    return payload as T;
  }

  /**
   * Open an RTM socket with a *user* token. Socket Mode
   * (`apps.connections.open`) requires an app-level token and cannot be used
   * for a user session, so user mode uses the (deprecated but still widely
   * used) RTM API instead.
   */
  async openRtm(): Promise<string> {
    const payload = await this.call<unknown>("rtm.connect");
    const url = str(payload, "url");
    if (url === null) throw new UpstreamError("slack", null, "missing_rtm_url");
    return url;
  }

  async openSocket(appToken: string): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}/apps.connections.open`, {
        method: "POST",
        headers: this.headers("application/x-www-form-urlencoded", `Bearer ${appToken}`),
        body: "",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new UpstreamError("slack", null);
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || asRecord(payload)?.["ok"] !== true) {
      const error = str(payload, "error");
      const code = error !== null && /^[a-z0-9_]+$/.test(error) ? error : null;
      throw new UpstreamError("slack", response.status, code);
    }
    const url = str(payload, "url");
    if (url === null) throw new UpstreamError("slack", response.status, "missing_socket_url");
    return url;
  }
}

export class SlackAdapter implements ChatAdapter {
  readonly source: Source = "slack";

  createSession(context: AdapterContext): BaseChatSession {
    return new SlackSession(context);
  }
}

export class SlackSession extends BaseChatSession {
  private readonly api: SlackApi;
  private readonly appToken: string;
  private readonly mode: "bot" | "user";
  private readonly userToken: string | null;
  private readonly cookie: string | null;
  /** Fallback polling cadence; overridable for tests and rate-limit tuning. */
  private readonly pollIntervalMs: number;
  private readonly startedAt = Math.floor(Date.now() / 1000);
  /** ts values already emitted (or primed) per channel; capped to stay bounded. */
  private readonly seenTs = new Map<string, Set<string>>();
  /** Highest ts emitted per channel, used as `oldest` on the next poll. */
  private readonly channelCursor = new Map<string, string>();
  /** Highest ts seen per thread root, so replies are not re-fetched forever. */
  private readonly threadCursor = new Map<string, string>();
  /** Round-robin offset so a user in many channels is not polled all at once. */
  private pollChannelOffset = 0;
  private readonly userCache = new Map<string, string>();
  private readonly channelCache = new Map<string, SlackChannelInfo>();
  private slackUsersCache: SlackCacheEntry<SlackUserEntry[]> | null = null;
  private slackImCache: SlackImCacheEntry | null = null;
  /** Bots/deleted users seen in users.list; never recreate them from IM data. */
  private slackHiddenUserIds = new Set<string>();
  private readonly polls = new Map<string, SlackPollEntry>();
  private readonly pollByMessage = new Map<string, string>();
  private abort: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private ws: WebSocket | null = null;
  private botUserId: string | null = null;
  private botId: string | null = null;
  private teamName: string | null = null;
  private rtmFallbackLogged = false;

  constructor(context: AdapterContext) {
    super(context);
    // `mode` lives in the credential blob: absent/"bot" keeps the official app
    // path, "user" signs in as the person's own `xoxc-` web session.
    this.mode = asString(context.credentials["mode"])?.trim() === "user" ? "user" : "bot";
    const apiBase = asString(context.credentials["api_base"])?.trim() || SLACK_API_BASE;
    if (this.mode === "user") {
      const userToken = asString(context.credentials["user_token"])?.trim() ?? "";
      const rawCookie = asString(context.credentials["cookie"])?.trim() ?? "";
      if (userToken === "") throw new Error("slack user credentials require user_token");
      if (rawCookie === "") throw new Error("slack user credentials require cookie");
      // Accept both the bare value and a `d=...` string from copy/paste.
      this.userToken = userToken;
      this.cookie = rawCookie.replace(/^d=/, "");
      this.appToken = "";
      this.api = new SlackApi(userToken, apiBase, { cookie: this.cookie });
    } else {
      const botToken = asString(context.credentials["bot_token"])?.trim() ?? "";
      const appToken = asString(context.credentials["app_token"])?.trim() ?? "";
      if (botToken === "") throw new Error("slack credentials require bot_token");
      if (appToken === "") throw new Error("slack credentials require app_token");
      this.userToken = null;
      this.cookie = null;
      this.api = new SlackApi(botToken, apiBase);
      this.appToken = appToken;
    }
    const configuredPoll = num(context.credentials, "poll_interval_ms");
    this.pollIntervalMs = Math.max(
      10,
      Math.min(configuredPoll ?? 50_000, 300_000),
    );
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.setConnecting();
    try {
      const auth = await this.api.call<unknown>("auth.test");
      this.botUserId = str(auth, "user_id");
      this.botId = str(auth, "bot_id");
      this.teamName = str(auth, "team");
      this.setConnected(this.botUserId, str(auth, "user") ?? this.teamName);
      this.context.logger.info(
        { accountId: this.context.accountId, source: "slack", mode: this.mode },
        this.mode === "user" ? "slack user session connected" : "slack app connected",
      );
    } catch (error) {
      this.setError("slack authentication failed");
      throw error;
    }
    this.abort = new AbortController();
    this.loop =
      this.mode === "user"
        ? this.userLoop(this.abort.signal)
        : this.socketLoop(this.abort.signal);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.abort?.abort();
    this.abort = null;
    this.ws?.close();
    this.ws = null;
    const loop = this.loop;
    this.loop = null;
    if (loop !== null) await loop.catch(() => undefined);
    if (this.state !== "error") this.setDisconnected();
  }

  private async socketLoop(signal: AbortSignal): Promise<void> {
    let backoff = 1_000;
    while (!this.stopped && !signal.aborted) {
      try {
        const url = await this.api.openSocket(this.appToken);
        await this.socketOnce(url, signal);
        backoff = 1_000;
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "slack",
            error: error instanceof Error ? error.name : "unknown",
          },
          "slack socket failed; retrying",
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

  private socketOnce(url: string, signal: AbortSignal): Promise<void> {
    // The caller may have stopped between opening and connecting; never leave a
    // promise that no abort listener can settle.
    if (signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (this.ws === ws) this.ws = null;
        resolve();
      };

      ws.on("message", (data: RawData) => {
        let envelope: unknown;
        try {
          envelope = JSON.parse(data.toString());
        } catch {
          return;
        }
        const id = str(envelope, "envelope_id");
        if (id !== null && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ envelope_id: id }));
        }
        const type = str(envelope, "type");
        if (type === "interactive") {
          void this.handleInteractive(asRecord(envelope)?.["payload"]);
          return;
        }
        if (type === "events_api") {
          void this.handleEvent(asRecord(envelope)?.["payload"]);
        }
      });

      ws.on("close", () => finish());
      ws.on("error", () => {
        finish();
        try {
          ws.close();
        } catch {
          // ignore
        }
      });
      signal.addEventListener("abort", () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        finish();
      }, { once: true });
    });
  }

  /* --------------------------------------------------------------------- */
  /* User-session realtime: RTM, with bounded polling as a fallback.        */
  /* --------------------------------------------------------------------- */

  private async userLoop(signal: AbortSignal): Promise<void> {
    let backoff = 1_000;
    while (!this.stopped && !signal.aborted) {
      let url: string;
      try {
        url = await this.api.openRtm();
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (!this.rtmFallbackLogged) {
          this.rtmFallbackLogged = true;
          // Slack has been deprecating the RTM API. When `rtm.connect` is
          // refused we deliberately switch to bounded polling instead of
          // failing the account or retrying a method that may never come back.
          this.context.logger.info(
            {
              accountId: this.context.accountId,
              source: "slack",
              error: error instanceof Error ? error.name : "unknown",
            },
            "slack RTM unavailable; falling back to bounded polling",
          );
        }
        await this.pollingLoop(signal);
        return;
      }
      try {
        await this.rtmOnce(url, signal);
        backoff = 1_000;
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "slack",
            error: error instanceof Error ? error.name : "unknown",
          },
          "slack RTM socket failed; retrying",
        );
      }
      if (this.stopped || signal.aborted) return;
      await sleep(backoff, signal);
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  /**
   * Speak the RTM wire protocol. Unlike Socket Mode there are no envelopes:
   * every frame is the event object itself, e.g.
   * `{ "type": "message", "channel": "C1", ... }`.
   */
  private rtmOnce(url: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (this.ws === ws) this.ws = null;
        resolve();
      };

      ws.on("message", (data: RawData) => {
        let event: unknown;
        try {
          event = JSON.parse(data.toString());
        } catch {
          return;
        }
        const type = str(event, "type");
        if (type === "hello") {
          this.context.logger.debug(
            { accountId: this.context.accountId, source: "slack" },
            "slack RTM hello",
          );
          return;
        }
        if (type === "message") {
          const record = asRecord(event);
          if (record !== null) {
            void this.handleMessage(record).catch((error: unknown) => {
              this.context.logger.warn(
                {
                  accountId: this.context.accountId,
                  source: "slack",
                  error: error instanceof Error ? error.name : "unknown",
                },
                "slack RTM message handling failed",
              );
            });
          }
          return;
        }
        if (type === "reaction_added" || type === "reaction_removed") {
          const record = asRecord(event);
          if (record !== null) this.handleReaction(record, type === "reaction_removed");
          return;
        }
        if (type === "presence_change") {
          const userId = str(event, "user");
          const presence = str(event, "presence");
          if (userId !== null && presence !== null) {
            this.context.emit("presence", {
              sender_remote_id: userId,
              status: presence === "active" ? "online" : "offline",
              timestamp: nowRfc3339(),
            });
          }
          return;
        }
        if (type === "user_typing") {
          const channelId = str(event, "channel");
          const userId = str(event, "user");
          if (channelId !== null && userId !== null && userId !== this.botUserId) {
            this.context.emit("typing", {
              chat_remote_id: channelId,
              sender_remote_id: userId,
              is_typing: true,
              timestamp: nowRfc3339(),
            });
          }
          return;
        }
        if (type === "channel_marked") {
          const channelId = str(event, "channel");
          const ts = str(event, "last_read") ?? str(event, "ts");
          if (channelId !== null && ts !== null) {
            this.context.emit("receipt", {
              chat_remote_id: channelId,
              message_remote_ids: [ts],
              ...(this.botUserId === null ? {} : { sender_remote_id: this.botUserId }),
              status: "read",
              timestamp: nowRfc3339(),
            });
          }
          return;
        }
        if (type === "goodbye") {
          try {
            ws.close();
          } catch {
            // ignore
          }
          finish();
        }
      });

      ws.on("close", () => finish());
      ws.on("error", () => {
        finish();
        try {
          ws.close();
        } catch {
          // ignore
        }
      });
      signal.addEventListener("abort", () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        finish();
      }, { once: true });
    });
  }

  private async pollingLoop(signal: AbortSignal): Promise<void> {
    const backoff = new Backoff(2_000, 60_000);
    while (!this.stopped && !signal.aborted) {
      try {
        await this.pollChannels(signal);
        backoff.reset();
        await sleep(this.pollIntervalMs, signal);
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        // Rate limits and transient failures are expected here. Back off with
        // jitter and keep the account connected instead of spamming errors.
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "slack",
            error: error instanceof Error ? error.name : "unknown",
          },
          "slack fallback polling failed; retrying",
        );
        await sleep(backoff.next() + Math.floor(Math.random() * 1_000), signal);
      }
    }
  }

  private async pollChannels(signal: AbortSignal): Promise<void> {
    const all = await this.listPolledChannels();
    // Cap the work per cycle and rotate through the list. This keeps a large
    // workspace well inside Slack's per-method rate limits; each channel is
    // visited on a later poll instead of all of them on every tick.
    const limit = 50;
    let channels = all;
    if (all.length > limit) {
      const start = this.pollChannelOffset % all.length;
      channels = [...all.slice(start), ...all.slice(0, start)].slice(0, limit);
      this.pollChannelOffset = (start + channels.length) % all.length;
    }
    let replyBudget = 20;
    for (const channelId of channels) {
      if (this.stopped || signal.aborted) return;
      const oldest = this.channelCursor.get(channelId) ?? String(this.startedAt);
      const history = await this.api.call<unknown>("conversations.history", {
        channel: channelId,
        limit: 50,
        oldest,
      });
      // History is newest-first; walk oldest-first so cursors advance in order.
      const messages = asArray(asRecord(history)?.["messages"])
        .map((raw) => asRecord(raw))
        .filter((raw): raw is Record<string, unknown> => raw !== null)
        .reverse();
      for (const raw of messages) {
        const ts = str(raw, "ts");
        if (ts === null || !this.markSeen(channelId, ts)) continue;
        this.advanceCursor(channelId, ts);
        await this.handleMessage(raw);
        const threadTs = str(raw, "thread_ts");
        const replyCount = num(raw, "reply_count") ?? 0;
        if (threadTs !== null && threadTs === ts && replyCount > 0 && replyBudget > 0) {
          replyBudget -= 1;
          await this.pollReplies(channelId, ts, signal);
        }
      }
    }
  }

  private async listPolledChannels(): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const result = await this.api.call<unknown>("conversations.list", {
        types: "public_channel,private_channel,mpim,im",
        limit: 200,
        exclude_archived: true,
        ...(cursor === null ? {} : { cursor }),
      });
      for (const raw of asArray(asRecord(result)?.["channels"])) {
        const id = str(raw, "id");
        if (id !== null) ids.push(id);
      }
      const next = str(asRecord(result)?.["response_metadata"], "next_cursor");
      if (next === null || next === "") break;
      cursor = next;
    }
    return ids;
  }

  private async pollReplies(
    channelId: string,
    threadTs: string,
    signal: AbortSignal,
  ): Promise<void> {
    const oldest = this.threadCursor.get(threadTs) ?? threadTs;
    const result = await this.api.call<unknown>("conversations.replies", {
      channel: channelId,
      ts: threadTs,
      oldest,
      limit: 50,
    });
    let newest = oldest;
    for (const raw of asArray(asRecord(result)?.["messages"])) {
      if (this.stopped || signal.aborted) return;
      const record = asRecord(raw);
      const ts = str(record, "ts");
      if (record === null || ts === null || ts === threadTs) continue;
      if (Number(ts) > Number(newest)) newest = ts;
      if (!this.markSeen(channelId, ts)) continue;
      this.advanceCursor(channelId, ts);
      await this.handleMessage(record);
    }
    this.threadCursor.set(threadTs, newest);
  }

  private markSeen(channelId: string, ts: string): boolean {
    let seen = this.seenTs.get(channelId);
    if (seen === undefined) {
      seen = new Set<string>();
      this.seenTs.set(channelId, seen);
    }
    if (seen.has(ts)) return false;
    seen.add(ts);
    if (seen.size > 2_000) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    return true;
  }

  private advanceCursor(channelId: string, ts: string): void {
    const current = this.channelCursor.get(channelId);
    if (current === undefined || Number(ts) > Number(current)) {
      this.channelCursor.set(channelId, ts);
    }
  }

  private async handleEvent(payload: unknown): Promise<void> {
    const event = asRecord(asRecord(payload)?.["event"]);
    if (event === null) return;
    const type = str(event, "type");
    if (type === "message" || type === "app_mention") {
      await this.handleMessage(event);
      return;
    }
    if (type === "reaction_added" || type === "reaction_removed") {
      this.handleReaction(event, type === "reaction_removed");
      return;
    }
    if (type === "presence_change") {
      const userId = str(event, "user");
      const presence = str(event, "presence");
      if (userId !== null && presence !== null) {
        this.context.emit("presence", {
          sender_remote_id: userId,
          status: presence === "active" ? "online" : "offline",
          timestamp: nowRfc3339(),
        });
      }
    }
  }

  private async handleMessage(event: Record<string, unknown>): Promise<void> {
    const subtype = str(event, "subtype");
    if (subtype === "message_changed") {
      const changed = asRecord(event["message"]);
      const channelId = str(event, "channel");
      const messageId = str(changed, "ts");
      if (channelId !== null && messageId !== null) {
        this.context.emit("message_update", {
          chat_remote_id: channelId,
          message_remote_id: messageId,
          text: str(changed, "text"),
          edited_at: isoFromUnix(Number.parseFloat(str(changed, "edited", "ts") ?? "")),
          thread_id: str(changed, "thread_ts"),
          poll: null,
        });
      }
      return;
    }
    if (subtype === "message_deleted") {
      const channelId = str(event, "channel");
      const deletedTs = str(event, "deleted_ts");
      if (channelId !== null && deletedTs !== null) {
        this.context.emit("message_delete", {
          chat_remote_id: channelId,
          message_remote_id: deletedTs,
          deleted_at: nowRfc3339(),
        });
      }
      return;
    }
    if (
      subtype === "channel_join" ||
      subtype === "channel_leave" ||
      subtype === "channel_topic" ||
      subtype === "channel_purpose" ||
      subtype === "channel_name"
    ) {
      return;
    }

    const normalized = normalizeSlackMessage(event);
    if (normalized === null) return;
    if (normalized.isBot) {
      if (normalized.botId !== null && normalized.botId === this.botId) return;
      return;
    }
    if (normalized.message.sender_remote_id === this.botUserId) return;

    const info = await this.channelInfo(normalized.channelId);
    const chat: ChatRef = chatRef(
      normalized.channelId,
      info.name ?? normalized.channelId,
      slackChatKind(str(event, "channel_type")),
    );
    if (info.isIm || str(event, "channel_type") === "im") {
      chat.kind = "direct";
      const peer = normalized.message.sender_remote_id;
      chat.title = info.name ?? (await this.resolveUser(peer));
    }
    normalized.message.sender_name = await this.resolveUser(normalized.message.sender_remote_id);
    for (const mention of normalized.message.mentions) {
      mention.name = await this.resolveUser(mention.id);
    }

    for (const file of normalized.files) {
      const uploaded = await this.ingestRemoteMedia(file.url, {
        headers: this.mediaHeaders(),
        kind: file.kind,
        mimeType: file.mimeType,
        fileName: safeFileName(file.fileName, `${normalized.message.remote_id}.bin`),
        width: file.width,
        height: file.height,
      });
      if (uploaded !== null && normalized.message.media === null) {
        normalized.message.media = uploaded;
      }
    }

    this.context.emit("message", {
      chat,
      message: normalized.message,
      raw_metadata: { team: str(event, "team") ?? this.teamName },
    });
  }

  private handleReaction(event: Record<string, unknown>, remove: boolean): void {
    const channelId = str(event, "item", "channel");
    const messageId = str(event, "item", "ts");
    const userId = str(event, "user");
    const reaction = str(event, "reaction");
    if (channelId === null || messageId === null || userId === null || reaction === null) return;
    this.context.emit("reaction", {
      chat_remote_id: channelId,
      message_remote_id: messageId,
      emoji: reaction,
      sender_remote_id: userId,
      timestamp: isoFromUnix(num(event, "event_ts") ?? Date.parse(str(event, "event_ts") ?? "")),
      remove,
      from_me: this.botUserId !== null && userId === this.botUserId,
    });
  }

  private tokenForMedia(): string {
    if (this.mode === "user") return this.userToken ?? "";
    return asString(this.context.credentials["bot_token"])?.trim() ?? "";
  }

  private mediaHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.tokenForMedia()}`,
    };
    // Slack file URLs are private and need the same web-session cookie.
    if (this.mode === "user" && this.cookie !== null) headers["cookie"] = `d=${this.cookie}`;
    return headers;
  }

  private async resolveUser(userId: string): Promise<string> {
    if (userId === "unknown" || userId === "") return userId;
    const cached = this.userCache.get(userId);
    if (cached !== undefined) return cached;
    try {
      const user = await this.api.call<unknown>("users.info", { user: userId });
      const profile = asRecord(asRecord(user)?.["user"]);
      const name =
        str(profile, "profile", "display_name") ??
        str(profile, "real_name") ??
        str(profile, "name") ??
        userId;
      this.userCache.set(userId, name);
      return name;
    } catch {
      this.userCache.set(userId, userId);
      return userId;
    }
  }

  private async channelInfo(channelId: string): Promise<SlackChannelInfo> {
    const cached = this.channelCache.get(channelId);
    if (cached !== undefined) return cached;
    try {
      const info = await this.api.call<unknown>("conversations.info", { channel: channelId });
      const channel = asRecord(asRecord(info)?.["channel"]);
      const result: SlackChannelInfo = {
        name: str(channel, "name") ?? str(channel, "user") ?? null,
        isIm: channel?.["is_im"] === true,
        userId: str(channel, "user"),
      };
      this.channelCache.set(channelId, result);
      return result;
    } catch {
      const fallback: SlackChannelInfo = { name: null, isIm: false, userId: null };
      this.channelCache.set(channelId, fallback);
      return fallback;
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Directory search and direct chats                                       */
  /* ----------------------------------------------------------------------- */

  private parseSlackUser(raw: unknown): SlackUserEntry | null {
    const member = asRecord(raw);
    if (member === null) return null;
    const id = str(member, "id");
    if (id === null) return null;
    if (bool(member, "deleted") === true) return null;
    if (bool(member, "is_bot") === true || str(member, "bot_id") !== null) return null;
    if (id === this.botUserId || id === "USLACKBOT") return null;
    const profile = asRecord(member["profile"]);
    const username = str(member, "name") ?? str(profile, "display_name_normalized");
    const title =
      str(profile, "display_name") ??
      str(profile, "real_name") ??
      str(member, "real_name") ??
      username ??
      id;
    const email = str(profile, "email");
    const avatarUrl =
      str(profile, "image_192") ??
      str(profile, "image_72") ??
      str(profile, "image_48") ??
      null;
    return { id, title, username, email, avatarUrl };
  }

  private freshSlackUsers(): SlackUserEntry[] | null {
    if (
      this.slackUsersCache !== null &&
      Date.now() - this.slackUsersCache.at < SLACK_USERS_CACHE_TTL_MS
    ) {
      return this.slackUsersCache.value;
    }
    return null;
  }

  private freshSlackImMap(): Map<string, SlackImEntry> | null {
    const cache = this.slackImCache;
    if (cache === null || !cache.complete) return null;
    if (Date.now() - cache.at >= SLACK_IM_CACHE_TTL_MS) return null;
    return cache.value;
  }

  private async loadSlackUsers(force = false): Promise<SlackUserEntry[]> {
    const cached = this.freshSlackUsers();
    if (!force && cached !== null) return cached;
    const users: SlackUserEntry[] = [];
    const hidden = new Set<string>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < SLACK_USERS_MAX_PAGES; page += 1) {
      const result = await this.api.call<unknown>("users.list", {
        limit: 200,
        ...(cursor === null ? {} : { cursor }),
      });
      for (const raw of asArray(asRecord(result)?.["members"])) {
        const user = this.parseSlackUser(raw);
        if (user === null) {
          const record = asRecord(raw);
          const excludedId = record === null ? null : str(record, "id");
          if (excludedId !== null) hidden.add(excludedId);
          continue;
        }
        if (seen.has(user.id)) continue;
        seen.add(user.id);
        users.push(user);
      }
      const next = str(asRecord(result)?.["response_metadata"], "next_cursor");
      if (next === null || next === "") break;
      cursor = next;
    }
    users.sort((left, right) => left.title.localeCompare(right.title));
    this.slackHiddenUserIds = hidden;
    this.slackUsersCache = { at: Date.now(), value: users };
    return users;
  }

  private parseSlackImChannels(result: unknown): SlackImEntry[] {
    const entries: SlackImEntry[] = [];
    for (const raw of asArray(asRecord(result)?.["channels"])) {
      const channel = asRecord(raw);
      if (channel === null) continue;
      if (channel["is_im"] === false) continue;
      const channelId = str(channel, "id");
      const userId = str(channel, "user");
      if (channelId === null || userId === null) continue;
      entries.push({ channelId, userId });
    }
    return entries;
  }

  private async loadSlackImMap(force = false): Promise<Map<string, SlackImEntry>> {
    const cached = this.freshSlackImMap();
    if (!force && cached !== null) return cached;
    const map = new Map<string, SlackImEntry>();
    let cursor: string | null = null;
    let complete = false;
    for (let page = 0; page < SLACK_IM_MAX_PAGES; page += 1) {
      const result = await this.api.call<unknown>("conversations.list", {
        types: "im",
        limit: 200,
        exclude_archived: true,
        ...(cursor === null ? {} : { cursor }),
      });
      for (const entry of this.parseSlackImChannels(result)) {
        map.set(entry.userId, entry);
        this.channelCache.set(entry.channelId, {
          name: entry.userId,
          isIm: true,
          userId: entry.userId,
        });
      }
      const next = str(asRecord(result)?.["response_metadata"], "next_cursor");
      if (next === null || next === "") {
        complete = true;
        break;
      }
      cursor = next;
    }
    this.slackImCache = { at: Date.now(), value: map, complete };
    return map;
  }

  private async loadSlackImMapBestEffort(): Promise<Map<string, SlackImEntry>> {
    try {
      return await this.loadSlackImMap();
    } catch (error) {
      rethrowIfRateLimited(error, "slack");
      if (this.slackImCache !== null) return this.slackImCache.value;
      this.context.logger.debug(
        {
          accountId: this.context.accountId,
          source: "slack",
          error: error instanceof Error ? error.name : "unknown",
        },
        "slack IM channel listing failed",
      );
      return new Map();
    }
  }

  private slackContact(user: SlackUserEntry, im: SlackImEntry | undefined): DirectoryContact {
    return makeDirectoryContact({
      remote_id: im?.channelId ?? null,
      user_id: user.id,
      title: user.title,
      username: user.username,
      avatar_url: user.avatarUrl,
      existing_chat: im !== undefined,
    });
  }

  private slackUserMatches(user: SlackUserEntry, needle: string): boolean {
    if (needle === "") return true;
    const lowered = needle.toLowerCase();
    return (
      user.title.toLowerCase().includes(lowered) ||
      (user.username ?? "").toLowerCase().includes(lowered) ||
      (user.email ?? "").toLowerCase().includes(lowered) ||
      user.id.toLowerCase().includes(lowered)
    );
  }

  private slackPlaceholderUser(userId: string): SlackUserEntry | null {
    if (this.slackHiddenUserIds.has(userId)) return null;
    if (userId === this.botUserId || userId === "USLACKBOT") return null;
    return { id: userId, title: userId, username: null, email: null, avatarUrl: null };
  }

  private async lookupSlackUserProfile(userId: string): Promise<SlackUserEntry | null> {
    const cached = this.freshSlackUsers()?.find((user) => user.id === userId);
    if (cached !== undefined) return cached;
    try {
      const result = await this.api.call<unknown>("users.info", { user: userId });
      return this.parseSlackUser(asRecord(result)?.["user"]);
    } catch (error) {
      rethrowIfRateLimited(error, "slack");
      return null;
    }
  }

  override async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResult> {
    const limit = boundedLimit(request.limit);
    const imMap = await this.loadSlackImMapBestEffort();
    const query = request.q.trim();

    if (query === "") {
      // Empty query: only recent/existing DM peers, never the whole workspace.
      const contacts: DirectoryContact[] = [];
      const entries = [...imMap.values()];
      if (entries.length === 0) return { contacts };
      let users: SlackUserEntry[] = [];
      const cachedUsers = this.freshSlackUsers();
      if (cachedUsers !== null) {
        users = cachedUsers;
      } else {
        try {
          users = await this.loadSlackUsers();
        } catch (error) {
          rethrowIfRateLimited(error, "slack");
        }
      }
      const byId = new Map(users.map((user) => [user.id, user]));
      for (const entry of entries) {
        if (contacts.length >= limit) break;
        const user = byId.get(entry.userId) ?? this.slackPlaceholderUser(entry.userId);
        if (user === null) continue;
        contacts.push(this.slackContact(user, entry));
      }
      return { contacts };
    }

    let users: SlackUserEntry[] = [];
    try {
      users = await this.loadSlackUsers();
    } catch (error) {
      rethrowIfRateLimited(error, "slack");
      if (error instanceof UpstreamError) {
        // Missing users:read scope or user-token restriction: still return
        // existing DM peers resolved from the IM list.
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "slack",
            code: error.upstreamCode,
          },
          "slack user directory unavailable; falling back to DM peers",
        );
      } else {
        throw error;
      }
    }
    const byId = new Map(users.map((user) => [user.id, user]));
    for (const entry of imMap.values()) {
      if (byId.has(entry.userId)) continue;
      const placeholder = this.slackPlaceholderUser(entry.userId);
      if (placeholder !== null) byId.set(entry.userId, placeholder);
    }
    const contacts: DirectoryContact[] = [];
    for (const user of byId.values()) {
      if (!this.slackUserMatches(user, query)) continue;
      contacts.push(this.slackContact(user, imMap.get(user.id)));
    }
    // Existing DM peers first so the UI shows chats that already exist, before
    // truncating to the requested limit.
    contacts.sort((left, right) =>
      Number(right.existing_chat === true) - Number(left.existing_chat === true),
    );
    return { contacts: contacts.slice(0, limit) };
  }

  private async resolveSlackUsername(
    username: string,
    users: SlackUserEntry[],
  ): Promise<string | null> {
    const raw = username.trim();
    const lowered = raw.toLowerCase().replace(/^@/, "");
    const exact = users.find(
      (user) =>
        (user.username ?? "").toLowerCase() === lowered ||
        (user.email ?? "").toLowerCase() === lowered ||
        user.id.toLowerCase() === lowered,
    );
    if (exact !== undefined) return exact.id;
    if (lowered.includes("@")) {
      try {
        const result = await this.api.call<unknown>("users.lookupByEmail", { email: lowered });
        const user = this.parseSlackUser(asRecord(result)?.["user"]);
        if (user !== null) return user.id;
      } catch (error) {
        rethrowIfRateLimited(error, "slack");
        if (error instanceof UpstreamError) {
          if (error.upstreamCode === "users_not_found" || error.upstreamCode === "user_not_found") {
            return null;
          }
          throw error;
        }
        throw error;
      }
    }
    return null;
  }

  /**
   * Trust a DM channel id only when it is already in the IM list or Slack's
   * conversations.info confirms it is a DM with the expected user.
   */
  private async verifySlackImChannel(
    remoteId: string,
    expectedUserId: string | null,
    imMap: Map<string, SlackImEntry>,
  ): Promise<SlackImEntry | null> {
    for (const entry of imMap.values()) {
      if (entry.channelId !== remoteId) continue;
      if (expectedUserId !== null && entry.userId !== expectedUserId) return null;
      this.channelCache.set(entry.channelId, {
        name: entry.userId,
        isIm: true,
        userId: entry.userId,
      });
      return entry;
    }
    if (!/^D[A-Z0-9]+$/.test(remoteId)) return null;
    try {
      const info = await this.api.call<unknown>("conversations.info", { channel: remoteId });
      const channel = asRecord(asRecord(info)?.["channel"]);
      if (channel === null || channel["is_im"] !== true) return null;
      const userId = str(channel, "user");
      if (userId === null) return null;
      if (expectedUserId !== null && userId !== expectedUserId) return null;
      const entry: SlackImEntry = { channelId: remoteId, userId };
      this.channelCache.set(entry.channelId, { name: userId, isIm: true, userId });
      if (this.slackImCache !== null) this.slackImCache.value.set(userId, entry);
      return entry;
    } catch (error) {
      rethrowIfRateLimited(error, "slack");
      if (error instanceof UpstreamError && error.upstreamCode === "timeout") throw error;
      return null;
    }
  }

  private rememberSlackIm(userId: string, channelId: string): void {
    const entry: SlackImEntry = { channelId, userId };
    this.channelCache.set(channelId, { name: userId, isIm: true, userId });
    const cachedIm = this.slackImCache;
    if (cachedIm === null) {
      const map = new Map<string, SlackImEntry>();
      map.set(userId, entry);
      // A single opened DM is not a complete IM listing; refetch next time.
      this.slackImCache = { at: Date.now(), value: map, complete: false };
      return;
    }
    cachedIm.value.set(userId, entry);
    if (Date.now() - cachedIm.at >= SLACK_IM_CACHE_TTL_MS) {
      this.slackImCache = { at: Date.now(), value: cachedIm.value, complete: false };
    }
  }

  override async resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult> {
    if (
      request.phone !== undefined &&
      request.remote_id === undefined &&
      request.user_id === undefined &&
      request.username === undefined
    ) {
      throw new UnsupportedError("slack does not support phone number lookup");
    }
    const imMap = await this.loadSlackImMapBestEffort();
    let users: SlackUserEntry[] = [];
    try {
      users = await this.loadSlackUsers();
    } catch (error) {
      rethrowIfRateLimited(error, "slack");
      if (!(error instanceof UpstreamError)) throw error;
      // Directory scope may be missing; resolution by user id can still work.
    }

    // Deterministic precedence: username, then user_id, then a verified
    // remote_id. An arbitrary D... remote_id is never accepted unverified.
    let userId: string | null = null;
    if (request.username !== undefined) {
      userId = await this.resolveSlackUsername(request.username, users);
      if (userId === null) throw new NotFoundError("slack user not found");
    } else if (request.user_id !== undefined) {
      userId = request.user_id;
    } else if (
      request.remote_id !== undefined &&
      /^[UW][A-Z0-9]+$/.test(request.remote_id)
    ) {
      userId = request.remote_id;
    }

    if (userId === null) {
      if (request.remote_id !== undefined && /^D[A-Z0-9]+$/.test(request.remote_id)) {
        const entry = await this.verifySlackImChannel(request.remote_id, null, imMap);
        if (entry === null) throw new NotFoundError("slack DM channel not found");
        const user = await this.lookupSlackUserProfile(entry.userId);
        return {
          chat: makeDirectChatInfo({
            remote_id: entry.channelId,
            title: user?.title ?? request.title ?? request.username ?? entry.channelId,
            username: user?.username,
            avatar_url: user?.avatarUrl,
          }),
          created: false,
        };
      }
      if (request.phone !== undefined) {
        throw new UnsupportedError("slack does not support phone number lookup");
      }
      throw new NotFoundError("slack user not found");
    }

    const profile =
      users.find((user) => user.id === userId) ??
      (await this.lookupSlackUserProfile(userId));
    const existing = imMap.get(userId);
    if (existing !== undefined) {
      this.channelCache.set(existing.channelId, {
        name: userId,
        isIm: true,
        userId,
      });
      return {
        chat: makeDirectChatInfo({
          remote_id: existing.channelId,
          title: profile?.title ?? request.title ?? request.username ?? userId,
          username: profile?.username,
          avatar_url: profile?.avatarUrl,
        }),
        created: false,
      };
    }
    if (request.remote_id !== undefined && /^D[A-Z0-9]+$/.test(request.remote_id)) {
      const verified = await this.verifySlackImChannel(request.remote_id, userId, imMap);
      if (verified !== null) {
        return {
          chat: makeDirectChatInfo({
            remote_id: verified.channelId,
            title: profile?.title ?? request.title ?? request.username ?? userId,
            username: profile?.username,
            avatar_url: profile?.avatarUrl,
          }),
          created: false,
        };
      }
    }

    let opened: unknown;
    try {
      opened = await this.api.call<unknown>("conversations.open", { users: [userId] });
    } catch (error) {
      rethrowIfRateLimited(error, "slack");
      if (
        error instanceof UpstreamError &&
        (error.upstreamCode === "user_not_found" ||
          error.upstreamCode === "invalid_user" ||
          error.upstreamCode === "users_not_found" ||
          error.status === 404)
      ) {
        throw new NotFoundError("slack user not found");
      }
      throw error;
    }
    const channel = asRecord(asRecord(opened)?.["channel"]);
    const channelId = str(channel, "id");
    if (channelId === null) throw new UpstreamError("slack", 200, "missing_channel_id");
    // Remember the opened DM without treating a one-entry cache as complete.
    this.rememberSlackIm(userId, channelId);
    return {
      chat: makeDirectChatInfo({
        remote_id: channelId,
        title: profile?.title ?? request.title ?? request.username ?? userId,
        username: profile?.username,
        avatar_url: profile?.avatarUrl,
      }),
      created: true,
    };
  }

  override async send(request: SendRequest): Promise<SendResult> {
    if (request.kind === "poll" && request.poll != null) {
      return this.sendPoll(request);
    }
    if (request.media !== null && request.media !== undefined) {
      return this.sendMedia(request);
    }
    const result = await this.api.call<unknown>("chat.postMessage", {
      channel: request.remote_id,
      text: request.text ?? "",
      ...(request.thread_id !== null && request.thread_id !== undefined
        ? { thread_ts: request.thread_id }
        : {}),
      ...(request.reply_to !== null && request.reply_to !== undefined && request.thread_id === null
        ? { thread_ts: request.reply_to }
        : {}),
    });
    const ts = str(result, "ts") ?? "unknown";
    return { remote_message_id: ts, timestamp: nowRfc3339() };
  }

  private async sendMedia(request: SendRequest): Promise<SendResult> {
    const media = request.media;
    if (media === null || media === undefined) {
      throw new UpstreamError("slack", 400, "missing_media");
    }
    const fetched = await this.fetchOutgoingMedia(media.id);
    const fileName = safeFileName(media.file_name, "file");
    const length = fetched.buffer.byteLength;
    const start = await this.api.call<unknown>("files.getUploadURLExternal", {
      filename: fileName,
      length,
    });
    const uploadUrl = str(start, "upload_url");
    const fileId = str(start, "file_id");
    if (uploadUrl === null || fileId === null) {
      throw new UpstreamError("slack", 200, "missing_upload_url");
    }
    const upload = await fetch(uploadUrl, {
      method: "PUT",
      body: new Uint8Array(fetched.buffer),
      signal: AbortSignal.timeout(30_000),
    });
    if (!upload.ok) throw new UpstreamError("slack", upload.status);

    const complete = await this.api.call<unknown>("files.completeUploadExternal", {
      files: [{ id: fileId, title: fileName }],
      channel_id: request.remote_id,
      ...(request.text !== null && request.text !== undefined
        ? { initial_comment: request.text }
        : {}),
      ...(request.thread_id !== null && request.thread_id !== undefined
        ? { thread_ts: request.thread_id }
        : {}),
    });
    const file = asRecord(asArray(asRecord(complete)?.["files"])[0]);
    const remoteId = str(file, "id") ?? fileId;
    return { remote_message_id: remoteId, timestamp: nowRfc3339() };
  }

  private async sendPoll(request: SendRequest): Promise<SendResult> {
    const input = normalizePollInput(request.poll ?? { question: "", options: [] }, `poll-${request.remote_id}`);
    const poll = emptyPoll(input, false, input.id);
    const blocks = buildPollBlocks(input, poll);
    const result = await this.api.call<unknown>("chat.postMessage", {
      channel: request.remote_id,
      text: input.question,
      blocks,
      ...(request.thread_id !== null && request.thread_id !== undefined
        ? { thread_ts: request.thread_id }
        : {}),
    });
    const ts = str(result, "ts") ?? "unknown";
    this.polls.set(poll.id, {
      poll,
      channelId: request.remote_id,
      messageId: ts,
      question: input.question,
    });
    this.pollByMessage.set(ts, poll.id);
    this.context.emit("poll", {
      chat_remote_id: request.remote_id,
      message_remote_id: ts,
      poll,
      thread_id: request.thread_id ?? null,
    });
    return { remote_message_id: ts, timestamp: nowRfc3339() };
  }

  private async handleInteractive(payload: unknown): Promise<void> {
    const record = asRecord(payload);
    if (record === null) return;
    const actions = asArray(record["actions"]);
    const action = asRecord(actions[0]);
    if (action === null) return;
    const actionId = str(action, "action_id");
    const user = asRecord(record["user"]);
    const voterId = str(user, "id") ?? "unknown";
    const voterName = str(user, "username") ?? str(user, "name") ?? null;
    const message = asRecord(record["message"]);
    const messageId = str(message, "ts") ?? "unknown";
    const channelId = str(record, "channel", "id") ?? str(message, "channel") ?? "";

    let pollId: string | null = null;
    let optionIds: string[] = [];
    if (actionId === "poll_vote") {
      const value = parsePollValue(str(action, "value"));
      pollId = value.pollId;
      if (value.optionId !== null) optionIds = [value.optionId];
    } else if (actionId === "poll_submit") {
      const value = parsePollValue(str(action, "value"));
      pollId = value.pollId;
      const values = asRecord(asRecord(record["state"])?.["values"]);
      const pollOptions = asRecord(values?.["poll_options"]);
      const pollSelect = asRecord(pollOptions?.["poll_select"]);
      const selected = pollSelect?.["selected_options"];
      optionIds = asArray(selected)
        .map((item) => str(item, "value"))
        .filter((value): value is string => value !== null);
    }
    if (pollId === null) return;
    const entry = this.polls.get(pollId);
    if (entry === undefined) return;
    const updated = applyVote(entry.poll, voterId, optionIds, voterName);
    entry.poll = updated;
    this.context.emit("poll_update", {
      chat_remote_id: channelId === "" ? entry.channelId : channelId,
      message_remote_id: messageId === "unknown" ? entry.messageId : messageId,
      poll: updated,
    });
  }

  override async edit(request: {
    remote_id: string;
    message_remote_id: string;
    text: string;
  }): Promise<void> {
    await this.api.call("chat.update", {
      channel: request.remote_id,
      ts: request.message_remote_id,
      text: request.text,
    });
  }

  override async delete(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    await this.api.call("chat.delete", {
      channel: request.remote_id,
      ts: request.message_remote_id,
    });
  }

  override async read(request: {
    remote_id: string;
    message_remote_ids?: string[];
    timestamp?: string | null;
  }): Promise<void> {
    const ts = request.message_remote_ids?.[request.message_remote_ids.length - 1] ?? request.timestamp;
    if (ts === null || ts === undefined) {
      this.unsupported("read markers without a message timestamp");
    }
    await this.api.call("conversations.mark", {
      channel: request.remote_id,
      ts,
    });
  }

  override async typing(): Promise<void> {
    // Slack does not expose a typing indicator for bot users. User sessions
    // (mode: "user") *can* send typing over RTM and see presence, but the
    // static CAPABILITIES map is bot-shaped and lives in another module, so the
    // bridge keeps advertising the bot capability set for both modes.
    this.unsupported("typing indicators");
  }

  override async react(request: {
    remote_id: string;
    message_remote_id: string;
    emoji: string;
    remove?: boolean;
  }): Promise<void> {
    await this.api.call(request.remove === true ? "reactions.remove" : "reactions.add", {
      channel: request.remote_id,
      timestamp: request.message_remote_id,
      name: cleanEmoji(request.emoji),
    });
  }

  override async vote(): Promise<void> {
    // Slack has no native poll API here; votes arrive as Block Kit actions.
    this.unsupported("native poll voting");
  }

  override async mute(_request: MuteRequest): Promise<MuteResult> {
    // Slack exposes no reliable per-channel notification-level API.
    return { applied: false, reason: "unsupported_api" };
  }

  override async closePoll(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    const pollId = this.pollByMessage.get(request.message_remote_id);
    const entry = pollId === undefined ? undefined : this.polls.get(pollId);
    if (entry === undefined) {
      this.unsupported("closing a poll that this bridge did not create");
    }
    const closed = closePollObject(entry.poll);
    entry.poll = closed;
    await this.api.call("chat.update", {
      channel: request.remote_id,
      ts: request.message_remote_id,
      text: `${closed.question} (poll closed)`,
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: `*${closed.question}*\n_Poll closed_` } },
        ...closed.totals.map((total) => {
          const option = closed.options.find((item) => item.id === total.option_id);
          return {
            type: "context",
            elements: [{ type: "mrkdwn", text: `${option?.text ?? total.option_id}: ${total.count}` }],
          };
        }),
      ],
    });
    this.context.emit("poll_update", {
      chat_remote_id: request.remote_id,
      message_remote_id: request.message_remote_id,
      poll: closed,
    });
  }
}

function parsePollValue(raw: string | null): { pollId: string | null; optionId: string | null } {
  if (raw === null) return { pollId: null, optionId: null };
  try {
    const parsed = asRecord(JSON.parse(raw));
    return {
      pollId: str(parsed, "p"),
      optionId: str(parsed, "o"),
    };
  } catch {
    return { pollId: null, optionId: null };
  }
}

function buildPollBlocks(
  input: ReturnType<typeof normalizePollInput>,
  poll: Poll,
): unknown[] {
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${input.question}*` } },
  ];
  if (input.multiple) {
    blocks.push({
      type: "actions",
      block_id: "poll_options",
      elements: [
        {
          type: "checkboxes",
          action_id: "poll_select",
          options: input.options.map((option) => ({
            text: { type: "plain_text", text: option.text.slice(0, 75) },
            value: option.id,
          })),
        },
      ],
    });
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          action_id: "poll_submit",
          text: { type: "plain_text", text: "Vote" },
          value: JSON.stringify({ p: poll.id }),
        },
      ],
    });
    return blocks;
  }
  for (const option of input.options) {
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          action_id: "poll_vote",
          text: { type: "plain_text", text: option.text.slice(0, 75) },
          value: JSON.stringify({ p: poll.id, o: option.id }),
        },
      ],
    });
  }
  return blocks;
}
