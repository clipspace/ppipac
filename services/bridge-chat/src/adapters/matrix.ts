import { randomUUID } from "node:crypto";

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
  bool,
  isoFromMs,
  nowRfc3339,
  num,
  safeFileName,
  str,
} from "../util.js";
import {
  applyVote,
  closePoll as closePollObject,
  emptyPoll,
  normalizePollInput,
} from "../polls.js";
import { BaseChatSession, boundedLimit, chatRef, makeDirectChatInfo, makeDirectoryContact, type AdapterContext, type ChatAdapter } from "./base.js";

const MATRIX_CLIENT_PREFIX = "/_matrix/client/v3";
const MATRIX_MEDIA_PREFIX = "/_matrix/media/v3";
const MATRIX_CLIENT_MEDIA_PREFIX = "/_matrix/client/v1/media";
const POLL_START = "org.matrix.msc3381.poll.start";
const POLL_RESPONSE = "org.matrix.msc3381.poll.response";
const POLL_END = "org.matrix.msc3381.poll.end";

/** Matrix user ids look like `@localpart:server` (server may include a port). */
function isMatrixUserId(value: string): boolean {
  if (!value.startsWith("@")) return false;
  if (/\s/.test(value)) return false;
  const colon = value.indexOf(":");
  if (colon <= 1) return false;
  const server = value.slice(colon + 1);
  if (server === "" || server.startsWith(":")) return false;
  return true;
}

export interface MatrixMediaDescriptor {
  mxcUrl: string;
  kind: MediaKind;
  mimeType: string | null;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  waveform: number[] | null;
  voice: boolean;
}

export interface NormalizedMatrixMessage {
  roomId: string;
  message: BridgeMessage;
  media: MatrixMediaDescriptor | null;
  editOf: string | null;
}

function textOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  const record = asRecord(value);
  if (record === null) return null;
  const body = str(record, "body");
  if (body !== null) return body;
  const legacy = str(record, "org.matrix.msc1767.text");
  if (legacy !== null) return legacy;
  for (const block of asArray(record["m.text"])) {
    const text = str(asRecord(block), "body");
    if (text !== null) return text;
  }
  for (const block of asArray(record["org.matrix.msc1767.text"])) {
    const text = str(asRecord(block), "body");
    if (text !== null) return text;
  }
  return null;
}

function matrixEventId(event: unknown): string | null {
  return str(event, "event_id") ?? str(event, "event", "event_id");
}

function matrixTimestamp(event: unknown): string {
  const ts = num(event, "origin_server_ts");
  return ts === null ? nowRfc3339() : isoFromMs(ts);
}

function matrixKindFromMsgtype(msgtype: string | null): MediaKind | null {
  switch (msgtype) {
    case "m.image":
      return "image";
    case "m.video":
      return "video";
    case "m.audio":
      return "audio";
    case "m.file":
      return "document";
    case "m.sticker":
      return "sticker";
    default:
      return null;
  }
}

export function matrixPollKind(content: unknown): string | null {
  const record = asRecord(content);
  const nested = asRecord(record?.[POLL_START]) ?? asRecord(record?.["m.poll"]);
  return str(nested ?? record, "kind");
}

/**
 * Parse both the stable-ish `m.poll` block and the unstable MSC3381 shape.
 * Matrix polls have no server-side expiry; `expires_at` is always null.
 */
export function normalizeMatrixPollStart(event: unknown): Poll | null {
  const content = asRecord(asRecord(event)?.["content"]);
  if (content === null) return null;
  const nested = asRecord(content[POLL_START]) ?? asRecord(content["m.poll"]);
  const pollContent = nested ?? content;
  const question = textOf(nested === null ? content["question"] : pollContent["question"]);
  const rawAnswers = asArray(pollContent["answers"]);
  if (question === null || rawAnswers.length < 2) return null;
  const options = rawAnswers.map((answer, index) => {
    const item = asRecord(answer);
    const id = str(item, "id") ?? str(item, "m.id") ?? `opt-${index + 1}`;
    const text =
      textOf(item?.["org.matrix.msc1767.text"]) ??
      textOf(item?.["m.text"]) ??
      textOf(item?.[POLL_START]) ??
      textOf(item?.["org.matrix.msc3381.poll.answer"]) ??
      `Option ${index + 1}`;
    return { id, text };
  });
  const kind = str(pollContent, "kind") ?? "m.undisclosed";
  const eventId = matrixEventId(event) ?? `matrix-poll-${randomUUID()}`;
  return emptyPoll(
    {
      id: eventId,
      question,
      options,
      multiple: (num(pollContent, "max_selections") ?? 1) > 1,
      anonymous: kind.includes("undisclosed"),
      expires_at: null,
    },
    true,
    eventId,
  );
}

export function normalizeMatrixMessage(event: unknown): NormalizedMatrixMessage | null {
  const record = asRecord(event);
  if (record === null) return null;
  const roomId = str(record, "room_id");
  const eventId = matrixEventId(record);
  if (roomId === null || eventId === null) return null;
  const content = asRecord(record["content"]);
  if (content === null) return null;
  const sender = str(record, "sender") ?? "unknown";
  const msgtype = str(content, "msgtype");
  const body = textOf(content) ?? "";
  const relates = asRecord(content["m.relates_to"]);
  const relationType = str(relates, "rel_type");
  const newContent = asRecord(content["m.new_content"]);
  const effective = newContent ?? content;
  const editedText = textOf(effective);

  const replyTo =
    str(relates, "m.in_reply_to", "event_id") ??
    str(content, "m.relates_to", "m.in_reply_to", "event_id");
  const threadId = relationType === "m.thread" ? str(relates, "event_id") : null;
  const editOf = relationType === "m.replace" ? str(relates, "event_id") : null;

  const media = matrixMediaDescriptor(effective, msgtype, body);
  const poll = normalizeMatrixPollStart(record);
  const kind: BridgeMessage["kind"] =
    poll !== null ? "poll" : media?.kind ?? "text";
  const mentions: Mention[] = asArray(asRecord(content["m.mentions"])?.["user_ids"])
    .map((id): Mention | null => (typeof id === "string" ? { id, name: null } : null))
    .filter((item): item is Mention => item !== null);

  const viewOnce =
    content["org.matrix.msc4144.once"] === true ||
    content["m.view_once"] === true ||
    (asRecord(content["org.matrix.msc4144.once"])?.["enabled"] === true);
  const ephemeral =
    content["org.matrix.msc1763.ephemeral"] === true ||
    num(content, "org.matrix.msc1763.ephemeral", "expires_in") !== null;

  const message: BridgeMessage = {
    remote_id: eventId,
    sender_remote_id: sender,
    sender_name: sender,
    timestamp: matrixTimestamp(record),
    direction: "incoming",
    kind,
    text: editedText ?? (poll === null ? null : poll.question),
    media: null,
    reply_to_remote_id: replyTo,
    thread_id: threadId,
    mentions,
    poll,
    status: null,
    historical: false,
    voice_duration_ms: media?.durationMs ?? null,
    waveform: media?.waveform ?? null,
    view_once: viewOnce,
    ephemeral,
    expires_at: null,
  };
  return { roomId, message, media, editOf };
}

function matrixMediaDescriptor(
  content: Record<string, unknown>,
  msgtype: string | null,
  body: string,
): MatrixMediaDescriptor | null {
  if (msgtype === null || !["m.image", "m.video", "m.audio", "m.file", "m.sticker"].includes(msgtype)) {
    return null;
  }
  const file = asRecord(content["file"]);
  const mxcUrl = str(content, "url") ?? str(file, "url");
  if (mxcUrl === null) return null;
  const info = asRecord(content["info"]);
  const voiceFlag =
    content["org.matrix.msc3245.voice"] !== undefined ||
    content["org.matrix.msc3245.voice"] === true;
  const voiceData =
    asRecord(content["org.matrix.msc1767.audio"]) ??
    asRecord(content["org.matrix.msc3245.voice"]);
  const durationSeconds =
    num(voiceData, "duration") ??
    num(info, "duration");
  const waveform = asArray(voiceData?.["waveform"])
    .map((value) => (typeof value === "number" ? value : null))
    .filter((value): value is number => value !== null);
  const fileName = body === "" ? null : body;
  const kind =
    msgtype === "m.audio" && voiceFlag
      ? "voice"
      : matrixKindFromMsgtype(msgtype) ?? "document";
  return {
    mxcUrl,
    kind,
    mimeType: str(info, "mimetype"),
    fileName,
    width: num(info, "w"),
    height: num(info, "h"),
    durationMs: durationSeconds === null ? null : Math.round(durationSeconds * 1000),
    waveform: waveform.length > 0 ? waveform : null,
    voice: kind === "voice",
  };
}

class MatrixApi {
  private readonly base: string;
  private token: string | null;

  constructor(base: string, token: string | null) {
    this.base = base.replace(/\/+$/, "");
    this.token = token;
  }

  /**
   * Password login for `mode: "user"`. The access token is kept in memory only;
   * the adapter logs in again on every start and never persists it. Neither the
   * password nor the token is ever logged.
   */
  async login(
    username: string,
    password: string,
  ): Promise<{ accessToken: string; userId: string | null }> {
    let response: Response;
    try {
      response = await fetch(`${this.base}${MATRIX_CLIENT_PREFIX}/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "m.login.password",
          identifier: { type: "m.id.user", user: username },
          password,
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new UpstreamError("matrix", null);
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const errcode = str(payload, "errcode");
      const code = errcode !== null && /^[A-Z0-9_]+$/.test(errcode) ? errcode : null;
      throw new UpstreamError("matrix", response.status, code);
    }
    const accessToken = str(payload, "access_token");
    if (accessToken === null) {
      throw new UpstreamError("matrix", response.status, "missing_access_token");
    }
    this.token = accessToken;
    return { accessToken, userId: str(payload, "user_id") };
  }

  async call<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    contentType = "application/json",
  ): Promise<T> {
    let response: Response;
    try {
      const init: RequestInit = {
        method,
        headers: {
          ...(this.token === null ? {} : { authorization: `Bearer ${this.token}` }),
          ...(body === undefined ? {} : { "content-type": contentType }),
        },
        signal: signal ?? AbortSignal.timeout(30_000),
      };
      if (body !== undefined) {
        const encoded: RequestInit["body"] =
          contentType === "application/json"
            ? JSON.stringify(body)
            : (body as RequestInit["body"]);
        if (encoded !== undefined) init.body = encoded;
      }
      response = await fetch(`${this.base}${path}`, init);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw new UpstreamError("matrix", null);
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const errcode = str(payload, "errcode");
      const code = errcode !== null && /^[A-Z0-9_]+$/.test(errcode) ? errcode : null;
      throw new UpstreamError("matrix", response.status, code);
    }
    return payload as T;
  }

  async sendEvent(
    roomId: string,
    type: string,
    content: unknown,
    signal?: AbortSignal,
  ): Promise<string> {
    const result = await this.call<unknown>(
      "PUT",
      `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(roomId)}/send/${encodeURIComponent(type)}/${encodeURIComponent(`ppipac-${randomUUID()}`)}`,
      content,
      signal,
    );
    return str(result, "event_id") ?? "unknown";
  }

  async upload(
    buffer: Buffer,
    mimeType: string,
    fileName: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const result = await this.call<unknown>(
      "POST",
      `${MATRIX_MEDIA_PREFIX}/upload?filename=${encodeURIComponent(fileName)}`,
      new Uint8Array(buffer) as unknown as RequestInit["body"],
      signal,
      mimeType,
    );
    const uri = str(result, "content_uri");
    if (uri === null) throw new UpstreamError("matrix", 200, "missing_content_uri");
    return uri;
  }
}

export class MatrixAdapter implements ChatAdapter {
  readonly source: Source = "matrix";

  createSession(context: AdapterContext): BaseChatSession {
    return new MatrixSession(context);
  }
}

export class MatrixSession extends BaseChatSession {
  private readonly api: MatrixApi;
  private readonly homeserver: string;
  private readonly mode: "bot" | "user";
  private readonly username: string | null;
  private readonly roomNames = new Map<string, string>();
  private readonly userNames = new Map<string, string>();
  /** Direct room lookup from `m.direct` account data and is_direct member state. */
  private readonly directRoomByUser = new Map<string, string>();
  private readonly directUserByRoom = new Map<string, string>();
  private readonly directResolves = new Map<string, Promise<DirectChatResult>>();
  private readonly polls = new Map<string, Poll>();
  private readonly reactionEvents = new Map<
    string,
    { roomId: string; target: string; emoji: string; sender: string }
  >();
  private readonly typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private ownUserId: string | null = null;
  /** Access token obtained by password login (user mode); null for bot mode. */
  private sessionToken: string | null = null;
  private abort: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private since: string | null = null;
  private backoff = 1_000;

  constructor(context: AdapterContext) {
    super(context);
    const homeserver = asString(context.credentials["homeserver_url"])?.trim() ?? "";
    if (homeserver === "") throw new Error("matrix credentials require homeserver_url");
    this.homeserver = homeserver.replace(/\/+$/, "");
    this.mode = asString(context.credentials["mode"])?.trim() === "user" ? "user" : "bot";
    if (this.mode === "user") {
      const username = asString(context.credentials["username"])?.trim() ?? "";
      const password = asString(context.credentials["password"]) ?? "";
      if (username === "") throw new Error("matrix user credentials require username");
      if (password === "") throw new Error("matrix user credentials require password");
      this.username = username;
      this.api = new MatrixApi(this.homeserver, null);
    } else {
      const accessToken = asString(context.credentials["access_token"])?.trim() ?? "";
      if (accessToken === "") throw new Error("matrix credentials require access_token");
      this.username = null;
      this.sessionToken = accessToken;
      this.api = new MatrixApi(this.homeserver, accessToken);
    }
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.setConnecting();
    if (this.mode === "user") {
      try {
        const login = await this.api.login(
          this.username ?? "",
          asString(this.context.credentials["password"]) ?? "",
        );
        this.sessionToken = login.accessToken;
        this.ownUserId = login.userId;
        this.setConnected(this.ownUserId, this.ownUserId ?? this.username);
        this.context.logger.info(
          { accountId: this.context.accountId, source: "matrix", mode: this.mode },
          "matrix user session connected",
        );
      } catch (error) {
        const message = matrixLoginError(error);
        this.setError(message);
        throw new Error(message);
      }
    } else {
      try {
        const who = await this.api.call<unknown>(
          "GET",
          `${MATRIX_CLIENT_PREFIX}/account/whoami`,
        );
        this.ownUserId = str(who, "user_id");
        this.setConnected(this.ownUserId, this.ownUserId);
        this.context.logger.info(
          { accountId: this.context.accountId, source: "matrix" },
          "matrix account connected",
        );
      } catch (error) {
        this.setError("matrix authentication failed");
        throw error;
      }
    }
    this.abort = new AbortController();
    this.loop = this.syncLoop(this.abort.signal);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.abort?.abort();
    this.abort = null;
    const loop = this.loop;
    this.loop = null;
    if (loop !== null) await loop.catch(() => undefined);
    for (const timer of this.typingTimers.values()) clearTimeout(timer);
    this.typingTimers.clear();
    if (this.state !== "error") this.setDisconnected();
  }

  override async logout(): Promise<void> {
    await this.api.call("POST", `${MATRIX_CLIENT_PREFIX}/logout`, {}).catch(() => undefined);
    await this.stop();
  }

  private async syncLoop(signal: AbortSignal): Promise<void> {
    const filter = encodeURIComponent(
      JSON.stringify({
        room: {
          timeline: { limit: 50 },
          ephemeral: { types: ["m.typing", "m.receipt"] },
          state: { types: ["m.room.name", "m.room.canonical_alias", "m.room.member"] },
        },
        presence: { types: ["m.presence"] },
      }),
    );
    while (!this.stopped && !signal.aborted) {
      try {
        const path =
          `${MATRIX_CLIENT_PREFIX}/sync?timeout=${this.context.config.matrixSyncTimeoutMs}` +
          `&filter=${filter}${this.since === null ? "" : `&since=${encodeURIComponent(this.since)}`}`;
        const result = await this.api.call<unknown>(
          "GET",
          path,
          undefined,
          combinedSignal(signal, this.context.config.matrixSyncTimeoutMs + 15_000),
        );
        this.since = str(result, "next_batch") ?? this.since;
        this.backoff = 1_000;
        await this.handleSync(result);
      } catch (error) {
        if (this.stopped || signal.aborted) return;
        if (error instanceof Error && error.name === "AbortError") return;
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: "matrix",
            error: error instanceof Error ? error.name : "unknown",
          },
          "matrix sync failed; retrying",
        );
        await this.delay(this.backoff, signal);
        this.backoff = Math.min(this.backoff * 2, 30_000);
      }
    }
  }

  private async handleSync(sync: unknown): Promise<void> {
    for (const presence of asArray(asRecord(asRecord(asRecord(sync)?.["presence"])?.["events"]))) {
      const event = asRecord(presence);
      if (str(event, "type") !== "m.presence") continue;
      const userId = str(event, "sender");
      const presenceState = str(event, "content", "presence");
      if (userId === null || presenceState === null) continue;
      this.context.emit("presence", {
        sender_remote_id: userId,
        status:
          presenceState === "online"
            ? "online"
            : presenceState === "unavailable"
              ? "away"
              : "offline",
        timestamp: matrixTimestamp(event),
      });
    }

    for (const rawAccountEvent of asArray(
      asRecord(asRecord(sync)?.["account_data"])?.["events"],
    )) {
      const accountEvent = asRecord(rawAccountEvent);
      if (str(accountEvent, "type") !== "m.direct") continue;
      const content = asRecord(accountEvent?.["content"]);
      if (content === null) continue;
      for (const [userId, rawRooms] of Object.entries(content)) {
        if (!isMatrixUserId(userId)) continue;
        for (const roomId of asArray(rawRooms)) {
          if (typeof roomId === "string" && roomId.startsWith("!")) {
            this.recordDirectRoom(userId, roomId);
          }
        }
      }
    }

    const syncRooms = asRecord(asRecord(sync)?.["rooms"]);
    const invites = asRecord(syncRooms?.["invite"]);
    if (invites !== null) {
      for (const [roomId, rawInvite] of Object.entries(invites)) {
        const invite = asRecord(rawInvite);
        if (invite === null) continue;
        for (const rawState of asArray(asRecord(invite["invite_state"])?.["events"])) {
          const stateEvent = asRecord(rawState);
          if (str(stateEvent, "type") === "m.room.member") {
            this.handleDirectMemberEvent(roomId, stateEvent);
          }
        }
      }
    }

    const joined = asRecord(syncRooms?.["join"]);
    if (joined === null) return;
    for (const [roomId, rawRoom] of Object.entries(joined)) {
      const room = asRecord(rawRoom);
      if (room === null) continue;
      for (const rawState of asArray(asRecord(room["state"])?.["events"])) {
        const stateEvent = asRecord(rawState);
        const stateType = str(stateEvent, "type");
        if (stateType === "m.room.name") {
          const name = str(stateEvent, "content", "name");
          if (name !== null) this.roomNames.set(roomId, name);
        } else if (stateType === "m.room.member") {
          this.handleDirectMemberEvent(roomId, stateEvent);
        }
      }
      for (const rawEvent of asArray(asRecord(room["timeline"])?.["events"])) {
        await this.handleTimelineEvent(roomId, rawEvent);
      }
      for (const rawEvent of asArray(asRecord(room["ephemeral"])?.["events"])) {
        this.handleEphemeralEvent(roomId, rawEvent);
      }
    }
  }

  /**
   * Learn direct-room peers from `is_direct` member state. Works for joined
   * memberships, pending invites of the peer (we invited them), and pending
   * invites of us (they invited us); `m.room.join_rules` alone is not a
   * directness signal because any private room can be invite-only.
   */
  private handleDirectMemberEvent(
    roomId: string,
    stateEvent: Record<string, unknown> | null,
  ): void {
    if (stateEvent === null) return;
    if (bool(stateEvent, "content", "is_direct") !== true) return;
    const membership = str(stateEvent, "content", "membership");
    if (membership !== "join" && membership !== "invite") return;
    const stateKey = str(stateEvent, "state_key");
    if (stateKey === null || !isMatrixUserId(stateKey)) return;
    if (stateKey !== this.ownUserId) {
      this.recordDirectRoom(stateKey, roomId);
      return;
    }
    const sender = str(stateEvent, "sender");
    if (sender !== null && sender !== this.ownUserId && isMatrixUserId(sender)) {
      this.recordDirectRoom(sender, roomId);
    }
  }

  private async handleTimelineEvent(roomId: string, raw: unknown): Promise<void> {
    const event = asRecord(raw);
    if (event === null) return;
    const type = str(event, "type");
    if (type === "m.room.member") {
      this.handleDirectMemberEvent(roomId, event);
      return;
    }
    if (type === "m.room.message") {
      await this.handleMessage(roomId, event);
      return;
    }
    if (type === "m.room.redaction") {
      const redacts = str(event, "redacts");
      if (redacts !== null) {
        const reaction = this.reactionEvents.get(redacts);
        if (reaction !== undefined) {
          this.reactionEvents.delete(redacts);
          this.context.emit("reaction", {
            chat_remote_id: reaction.roomId,
            message_remote_id: reaction.target,
            emoji: reaction.emoji,
            sender_remote_id: reaction.sender,
            timestamp: matrixTimestamp(event),
            remove: true,
          });
          return;
        }
        this.context.emit("message_delete", {
          chat_remote_id: roomId,
          message_remote_id: redacts,
          deleted_at: matrixTimestamp(event),
          reason: "redacted",
        });
      }
      return;
    }
    if (type === "m.reaction") {
      this.handleReaction(roomId, event);
      return;
    }
    if (type === POLL_START || type === "m.poll.start") {
      await this.handlePollStart(roomId, event);
      return;
    }
    if (type === POLL_RESPONSE || type === "m.poll.response") {
      await this.handlePollResponse(roomId, event);
      return;
    }
    if (type === POLL_END || type === "m.poll.end") {
      this.handlePollEnd(roomId, event);
    }
  }

  private async handleMessage(roomId: string, event: Record<string, unknown>): Promise<void> {
    const normalized = normalizeMatrixMessage({ ...event, room_id: roomId });
    if (normalized === null) return;
    if (normalized.editOf !== null) {
      this.context.emit("message_update", {
        chat_remote_id: roomId,
        message_remote_id: normalized.editOf,
        text: normalized.message.text,
        edited_at: normalized.message.timestamp,
        thread_id: normalized.message.thread_id,
        poll: normalized.message.poll,
      });
      return;
    }
    const chat = await this.roomRef(roomId);
    normalized.message.sender_name = await this.resolveUser(normalized.message.sender_remote_id);
    for (const mention of normalized.message.mentions) {
      mention.name = await this.resolveUser(mention.id);
    }
    if (normalized.media !== null) {
      const uploaded = await this.downloadAndUpload(normalized.media, normalized.message.remote_id);
      if (uploaded !== null) normalized.message.media = uploaded;
    }
    this.context.emit("message", {
      chat,
      message: normalized.message,
      raw_metadata: { encrypted: false },
    });
  }

  private handleReaction(roomId: string, event: Record<string, unknown>): void {
    const content = asRecord(event["content"]);
    const relates = asRecord(content?.["m.relates_to"]);
    const target = str(relates, "event_id");
    const emoji = str(relates, "key");
    const sender = str(event, "sender");
    if (target === null || emoji === null || sender === null) return;
    const reactionId = matrixEventId(event);
    if (reactionId !== null) {
      this.reactionEvents.set(reactionId, { roomId, target, emoji, sender });
    }
    this.context.emit("reaction", {
      chat_remote_id: roomId,
      message_remote_id: target,
      emoji,
      sender_remote_id: sender,
      timestamp: matrixTimestamp(event),
      remove: false,
      from_me: this.ownUserId !== null && sender === this.ownUserId,
    });
  }

  private async handlePollStart(roomId: string, event: Record<string, unknown>): Promise<void> {
    const poll = normalizeMatrixPollStart(event);
    if (poll === null) return;
    this.polls.set(poll.id, poll);
    const chat = await this.roomRef(roomId);
    const sender = str(event, "sender") ?? "unknown";
    const message: BridgeMessage = {
      remote_id: poll.id,
      sender_remote_id: sender,
      sender_name: await this.resolveUser(sender),
      timestamp: matrixTimestamp(event),
      direction: "incoming",
      kind: "poll",
      text: poll.question,
      media: null,
      reply_to_remote_id: null,
      thread_id: null,
      mentions: [],
      poll,
      status: null,
      historical: false,
      voice_duration_ms: null,
      waveform: null,
      view_once: false,
      ephemeral: false,
      expires_at: null,
    };
    this.context.emit("message", { chat, message });
  }

  private async handlePollResponse(
    roomId: string,
    event: Record<string, unknown>,
  ): Promise<void> {
    const content = asRecord(event["content"]);
    const target = str(content, "m.relates_to", "event_id");
    if (target === null) return;
    let poll = this.polls.get(target);
    if (poll === undefined) {
      // Votes can arrive before the start event in a gappy/limited sync.
      try {
        const start = await this.api.call<unknown>(
          "GET",
          `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(target)}`,
        );
        const fetched = normalizeMatrixPollStart(start);
        if (fetched !== null) {
          this.polls.set(fetched.id, fetched);
          poll = fetched;
        }
      } catch {
        return;
      }
    }
    if (poll === undefined) return;
    const nested = asRecord(content?.[POLL_RESPONSE]);
    const answers = asArray(nested?.["answers"] ?? content?.["m.selections"])
      .filter((value): value is string => typeof value === "string");
    const sender = str(event, "sender") ?? "unknown";
    const updated = applyVote(poll, sender, answers, null);
    this.polls.set(target, updated);
    this.context.emit("poll_update", {
      chat_remote_id: roomId,
      message_remote_id: target,
      poll: updated,
    });
  }

  private handlePollEnd(roomId: string, event: Record<string, unknown>): void {
    const target = str(event, "content", "m.relates_to", "event_id");
    if (target === null) return;
    const poll = this.polls.get(target);
    if (poll === undefined) return;
    const closed = closePollObject(poll);
    this.polls.set(target, closed);
    this.context.emit("poll_update", {
      chat_remote_id: roomId,
      message_remote_id: target,
      poll: closed,
    });
  }

  private handleEphemeralEvent(roomId: string, raw: unknown): void {
    const event = asRecord(raw);
    if (event === null) return;
    const type = str(event, "type");
    if (type === "m.typing") {
      for (const userId of asArray(asRecord(event["content"])?.["user_ids"])) {
        if (typeof userId !== "string" || userId === this.ownUserId) continue;
        this.context.emit("typing", {
          chat_remote_id: roomId,
          sender_remote_id: userId,
          is_typing: true,
          timestamp: nowRfc3339(),
        });
        const key = `${roomId}|${userId}`;
        const existing = this.typingTimers.get(key);
        if (existing !== undefined) clearTimeout(existing);
        const timer = setTimeout(() => {
          this.typingTimers.delete(key);
          this.context.emit("typing", {
            chat_remote_id: roomId,
            sender_remote_id: userId,
            is_typing: false,
            timestamp: nowRfc3339(),
          });
        }, 30_000);
        timer.unref?.();
        this.typingTimers.set(key, timer);
      }
      return;
    }
    if (type === "m.receipt") {
      const content = asRecord(event["content"]) ?? {};
      for (const [eventId, readers] of Object.entries(content)) {
        const readerIds = Object.keys(asRecord(readers) ?? {}).filter(
          (userId) => userId !== this.ownUserId,
        );
        if (readerIds.length === 0) continue;
        this.context.emit("receipt", {
          chat_remote_id: roomId,
          message_remote_ids: [eventId],
          sender_remote_id: readerIds[0] ?? "unknown",
          status: "read",
          timestamp: nowRfc3339(),
        });
      }
    }
  }

  private async roomRef(roomId: string): Promise<ChatRef> {
    let name = this.roomNames.get(roomId);
    if (name === undefined) {
      try {
        const result = await this.api.call<unknown>(
          "GET",
          `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(roomId)}/state/m.room.name`,
        );
        name = str(result, "name") ?? roomId;
      } catch {
        name = roomId;
      }
      this.roomNames.set(roomId, name);
    }
    const kind: ChatKind = roomId.startsWith("!") ? "group" : "unknown";
    return chatRef(roomId, name, kind);
  }

  private async resolveUser(userId: string): Promise<string> {
    if (userId === "unknown") return userId;
    const cached = this.userNames.get(userId);
    if (cached !== undefined) return cached;
    try {
      const profile = await this.api.call<unknown>(
        "GET",
        `${MATRIX_CLIENT_PREFIX}/profile/${encodeURIComponent(userId)}`,
      );
      const name = str(profile, "displayname") ?? userId;
      this.userNames.set(userId, name);
      return name;
    } catch {
      this.userNames.set(userId, userId);
      return userId;
    }
  }

  private recordDirectRoom(userId: string, roomId: string): void {
    if (!this.directRoomByUser.has(userId)) this.directRoomByUser.set(userId, roomId);
    if (!this.directUserByRoom.has(roomId)) this.directUserByRoom.set(roomId, userId);
  }

  private async refreshDirectAccountData(): Promise<void> {
    if (this.ownUserId === null) return;
    try {
      const content = await this.api.call<unknown>(
        "GET",
        `${MATRIX_CLIENT_PREFIX}/user/${encodeURIComponent(this.ownUserId)}/account_data/m.direct`,
        undefined,
        AbortSignal.timeout(5_000),
      );
      const record = asRecord(content);
      if (record === null) return;
      for (const [userId, rawRooms] of Object.entries(record)) {
        if (!isMatrixUserId(userId)) continue;
        for (const roomId of asArray(rawRooms)) {
          if (typeof roomId === "string" && roomId.startsWith("!")) {
            this.recordDirectRoom(userId, roomId);
          }
        }
      }
    } catch (error) {
      rethrowIfRateLimited(error, "matrix");
      // M_NOT_FOUND means the account has no m.direct account data yet
      // (fresh account); any other fetch failure must not fall through to
      // createRoom because that could duplicate an existing DM.
      if (
        error instanceof UpstreamError &&
        error.status === 404 &&
        (error.upstreamCode === "M_NOT_FOUND" || error.upstreamCode === "M_UNRECOGNIZED")
      ) {
        return;
      }
      if (error instanceof UpstreamError) throw error;
      throw new UpstreamError("matrix", null);
    }
  }

  private directContact(userId: string, fallbackTitle?: string | null): DirectoryContact {
    const roomId = this.directRoomByUser.get(userId);
    return makeDirectoryContact({
      remote_id: roomId ?? null,
      user_id: userId,
      title: this.userNames.get(userId) ?? fallbackTitle ?? userId,
      username: userId,
      existing_chat: roomId !== undefined,
    });
  }

  private async profileFor(userId: string): Promise<{ displayName: string | null }> {
    const cached = this.userNames.get(userId);
    if (cached !== undefined) return { displayName: cached };
    try {
      const profile = await this.api.call<unknown>(
        "GET",
        `${MATRIX_CLIENT_PREFIX}/profile/${encodeURIComponent(userId)}`,
        undefined,
        AbortSignal.timeout(5_000),
      );
      const name = str(profile, "displayname");
      if (name !== null && name !== "") {
        this.userNames.set(userId, name);
        return { displayName: name };
      }
    } catch (error) {
      rethrowIfRateLimited(error, "matrix");
    }
    return { displayName: null };
  }

  override async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResult> {
    const limit = boundedLimit(request.limit);
    const query = request.q.trim();
    if (query === "") {
      const contacts: DirectoryContact[] = [];
      const entries = [...this.directRoomByUser.keys()]
        .filter((userId) => userId !== this.ownUserId && isMatrixUserId(userId))
        .slice(0, limit);
      const profiles = await Promise.all(entries.map((userId) => this.profileFor(userId)));
      for (const [index, userId] of entries.entries()) {
        contacts.push(this.directContact(userId, profiles[index]?.displayName ?? null));
      }
      return { contacts };
    }

    const contacts: DirectoryContact[] = [];
    const seen = new Set<string>();
    const existingMatches = [...this.directRoomByUser.keys()].filter((userId) => {
      if (userId === this.ownUserId || !isMatrixUserId(userId)) return false;
      const title = this.userNames.get(userId) ?? "";
      return (
        title.toLowerCase().includes(query.toLowerCase()) ||
        userId.toLowerCase().includes(query.toLowerCase())
      );
    });
    const existingProfiles = await Promise.all(
      existingMatches.slice(0, limit).map((userId) => this.profileFor(userId)),
    );
    for (const [index, userId] of existingMatches.entries()) {
      if (contacts.length >= limit) break;
      seen.add(userId);
      contacts.push(
        this.directContact(userId, existingProfiles[index]?.displayName ?? null),
      );
    }

    let results: unknown[] | null = null;
    if (contacts.length < limit) {
      try {
        const response = await this.api.call<unknown>(
          "POST",
          `${MATRIX_CLIENT_PREFIX}/user_directory/search`,
          { search_term: query, limit: Math.max(1, limit - contacts.length) },
          AbortSignal.timeout(8_000),
        );
        results = asArray(asRecord(response)?.["results"]);
      } catch (error) {
        rethrowIfRateLimited(error, "matrix");
        // User directory may be disabled by the homeserver; fall back to local
        // direct-chat peers and cached profile names.
        if (error instanceof UpstreamError) {
          this.context.logger.debug(
            {
              accountId: this.context.accountId,
              source: "matrix",
              code: error.upstreamCode,
            },
            "matrix user directory unavailable; falling back to local results",
          );
        } else {
          throw error;
        }
      }
    } else {
      return { contacts };
    }

    if (results !== null) {
      for (const raw of results) {
        if (contacts.length >= limit) break;
        const item = asRecord(raw);
        const userId = str(item, "user_id");
        if (
          userId === null ||
          !isMatrixUserId(userId) ||
          userId === this.ownUserId ||
          seen.has(userId)
        ) {
          continue;
        }
        seen.add(userId);
        const displayName = str(item, "display_name");
        if (displayName !== null && displayName !== "") {
          this.userNames.set(userId, displayName);
        }
        contacts.push(this.directContact(userId, displayName));
      }
    } else {
      // Local fallback: match cached profile names.
      const lowered = query.toLowerCase();
      for (const [userId, name] of this.userNames) {
        if (contacts.length >= limit) break;
        if (userId === this.ownUserId || seen.has(userId) || !isMatrixUserId(userId)) continue;
        if (!name.toLowerCase().includes(lowered) && !userId.toLowerCase().includes(lowered)) {
          continue;
        }
        seen.add(userId);
        contacts.push(this.directContact(userId, name));
      }
    }
    return { contacts };
  }

  private async resolveMatrixUserId(request: DirectChatRequest): Promise<string | null> {
    if (request.user_id !== undefined) {
      return isMatrixUserId(request.user_id) ? request.user_id : null;
    }
    const remote = request.remote_id ?? "";
    if (isMatrixUserId(remote)) return remote;
    if (request.username !== undefined) {
      const raw = request.username.trim();
      if (isMatrixUserId(raw)) return raw;
      const searchTerm = raw.startsWith("@") ? raw : `@${raw}`;
      try {
        const response = await this.api.call<unknown>(
          "POST",
          `${MATRIX_CLIENT_PREFIX}/user_directory/search`,
          { search_term: searchTerm, limit: 10 },
          AbortSignal.timeout(8_000),
        );
        for (const item of asArray(asRecord(response)?.["results"])) {
          const userId = str(item, "user_id");
          if (userId === null || !isMatrixUserId(userId)) continue;
          const localpart = userId.slice(1).split(":")[0] ?? "";
          if (
            userId.toLowerCase() === searchTerm.toLowerCase() ||
            localpart.toLowerCase() === raw.replace(/^@/, "").toLowerCase()
          ) {
            const displayName = str(item, "display_name");
            if (displayName !== null && displayName !== "") {
              this.userNames.set(userId, displayName);
            }
            return userId;
          }
        }
      } catch (error) {
        rethrowIfRateLimited(error, "matrix");
        if (!(error instanceof UpstreamError)) throw error;
      }
      return null;
    }
    return null;
  }

  override async resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult> {
    // Existing room id: return it directly without creating anything.
    if (request.remote_id !== undefined && request.remote_id.startsWith("!")) {
      const roomId = request.remote_id;
      const peerId = this.directUserByRoom.get(roomId);
      let peerName: string | null = null;
      if (peerId !== undefined) peerName = (await this.profileFor(peerId)).displayName;
      let roomName = this.roomNames.get(roomId) ?? null;
      if (roomName === null && peerId === undefined) {
        try {
          const result = await this.api.call<unknown>(
            "GET",
            `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(roomId)}/state/m.room.name`,
            undefined,
            AbortSignal.timeout(8_000),
          );
          roomName = str(result, "name");
        } catch (error) {
          rethrowIfRateLimited(error, "matrix");
        }
      }
      return {
        chat: makeDirectChatInfo({
          remote_id: roomId,
          title: peerName ?? roomName ?? this.userNames.get(roomId) ?? request.title ?? roomId,
          username: peerId,
        }),
        created: false,
      };
    }

    if (
      request.phone !== undefined &&
      request.remote_id === undefined &&
      request.user_id === undefined &&
      request.username === undefined
    ) {
      throw new UnsupportedError("matrix does not support phone number lookup");
    }

    const userId = await this.resolveMatrixUserId(request);
    if (userId === null) {
      if (request.phone !== undefined) {
        throw new UnsupportedError("matrix does not support phone number lookup");
      }
      throw new NotFoundError("matrix user not found");
    }

    const inFlight = this.directResolves.get(userId);
    if (inFlight !== undefined) {
      const result = await inFlight;
      return {
        chat: makeDirectChatInfo({
          remote_id: result.chat.remote_id,
          title: result.chat.title,
          username: result.chat.username,
          phone: result.chat.phone,
          avatar_url: result.chat.avatar_url,
        }),
        created: false,
      };
    }

    const pending = this.resolveDirectChatForUser(userId, request);
    this.directResolves.set(userId, pending);
    try {
      return await pending;
    } finally {
      if (this.directResolves.get(userId) === pending) {
        this.directResolves.delete(userId);
      }
    }
  }

  private async resolveDirectChatForUser(
    userId: string,
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    const profile = await this.profileFor(userId);
    const titleFallback = profile.displayName ?? request.title ?? userId;
    if (!this.directRoomByUser.has(userId)) {
      await this.refreshDirectAccountData();
    }
    const existingRoomId = this.directRoomByUser.get(userId);
    if (existingRoomId !== undefined) {
      this.recordDirectRoom(userId, existingRoomId);
      return {
        chat: makeDirectChatInfo({
          remote_id: existingRoomId,
          title:
            profile.displayName ??
            this.roomNames.get(existingRoomId) ??
            request.title ??
            userId,
          username: userId,
        }),
        created: false,
      };
    }

    let result: unknown;
    try {
      result = await this.api.call<unknown>(
        "POST",
        `${MATRIX_CLIENT_PREFIX}/createRoom`,
        {
          is_direct: true,
          invite: [userId],
          preset: "trusted_private_chat",
        },
        AbortSignal.timeout(8_000),
      );
    } catch (error) {
      rethrowIfRateLimited(error, "matrix");
      throw error;
    }
    const roomId = str(result, "room_id");
    if (roomId === null) throw new UpstreamError("matrix", 200, "missing_room_id");
    this.recordDirectRoom(userId, roomId);
    this.roomNames.set(roomId, titleFallback);
    return {
      chat: makeDirectChatInfo({
        remote_id: roomId,
        title: titleFallback,
        username: userId,
      }),
      created: true,
    };
  }

  private async downloadAndUpload(
    media: MatrixMediaDescriptor,
    eventId: string,
  ): Promise<import("../types.js").MediaRef | null> {
    const match = /^mxc:\/\/([^/]+)\/(.+)$/.exec(media.mxcUrl);
    if (match === null) return null;
    const serverName = match[1];
    const mediaId = match[2];
    if (serverName === undefined || mediaId === undefined) return null;
    const encodedServer = encodeURIComponent(serverName);
    const encodedMedia = encodeURIComponent(mediaId);
    const candidates = [
      `${MATRIX_CLIENT_MEDIA_PREFIX}/download/${encodedServer}/${encodedMedia}?allow_redirect=true`,
      `${MATRIX_MEDIA_PREFIX}/download/${encodedServer}/${encodedMedia}?allow_redirect=true`,
    ];
    for (const path of candidates) {
      try {
        const response = await fetch(`${this.homeserver}${path}`, {
          headers: { authorization: `Bearer ${this.tokenForMedia()}` },
          signal: AbortSignal.timeout(this.context.config.serverRequestTimeoutMs),
        });
        if (!response.ok) continue;
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.byteLength > this.context.config.mediaMaxBytes) continue;
        const contentType =
          media.mimeType ??
          response.headers.get("content-type")?.split(";")[0]?.trim() ??
          "application/octet-stream";
        return await this.context.media.uploadMedia(
          this.context.internalBaseUrl,
          this.context.accountId,
          {
            buffer,
            kind: media.kind,
            mimeType: contentType,
            fileName: safeFileName(media.fileName, `${eventId}.bin`),
            width: media.width,
            height: media.height,
            durationMs: media.durationMs,
          },
        );
      } catch {
        // Try the next media endpoint.
      }
    }
    return null;
  }

  private tokenForMedia(): string {
    if (this.mode === "user") return this.sessionToken ?? "";
    return asString(this.context.credentials["access_token"])?.trim() ?? "";
  }

  override async send(request: SendRequest): Promise<SendResult> {
    const roomId = request.remote_id;
    if (request.kind === "poll" && request.poll != null) {
      const input = normalizePollInput(request.poll, `poll-${roomId}`);
      const fallback = `${input.question}\n${input.options
        .map((option, index) => `${index + 1}. ${option.text}`)
        .join("\n")}`;
      const eventId = await this.api.sendEvent(roomId, POLL_START, {
        "org.matrix.msc1767.text": fallback,
        [POLL_START]: {
          kind: input.anonymous
            ? "org.matrix.msc3381.poll.undisclosed"
            : "org.matrix.msc3381.poll.disclosed",
          max_selections: input.multiple ? input.options.length : 1,
          question: { "org.matrix.msc1767.text": input.question },
          answers: input.options.map((option) => ({
            id: option.id,
            "org.matrix.msc1767.text": option.text,
          })),
        },
      });
      const poll = emptyPoll(input, true, eventId);
      this.polls.set(eventId, poll);
      this.context.emit("poll", {
        chat_remote_id: roomId,
        message_remote_id: eventId,
        poll,
      });
      return { remote_message_id: eventId, timestamp: nowRfc3339() };
    }

    if (request.media !== null && request.media !== undefined) {
      const fetched = await this.fetchOutgoingMedia(request.media.id);
      const kind = request.media.kind ?? request.kind;
      const fileName = safeFileName(request.media.file_name, "file");
      const mime = request.media.mime_type ?? fetched.contentType;
      const contentUri = await this.api.upload(fetched.buffer, mime, fileName);
      const msgtype = matrixMsgtype(kind);
      const info: Record<string, unknown> = {
        mimetype: mime,
        size: fetched.buffer.byteLength,
      };
      const content: Record<string, unknown> = {
        msgtype,
        body: request.text !== null && request.text !== undefined ? request.text : fileName,
        url: contentUri,
        info,
        ...matrixRelations(request),
      };
      const durationSeconds =
        request.media.duration_ms !== null && request.media.duration_ms !== undefined
          ? request.media.duration_ms / 1000
          : null;
      if (kind === "voice") {
        content["org.matrix.msc3245.voice"] = {};
        content["org.matrix.msc1767.audio"] = {
          duration: durationSeconds ?? 0,
          waveform: request.media.waveform ?? [],
        };
        info["duration"] = durationSeconds ?? 0;
      }
      const eventId = await this.api.sendEvent(roomId, "m.room.message", content);
      return { remote_message_id: eventId, timestamp: nowRfc3339() };
    }

    const eventId = await this.api.sendEvent(roomId, "m.room.message", {
      msgtype: "m.text",
      body: request.text ?? "",
      ...matrixRelations(request),
    });
    return { remote_message_id: eventId, timestamp: nowRfc3339() };
  }

  override async edit(request: {
    remote_id: string;
    message_remote_id: string;
    text: string;
  }): Promise<void> {
    await this.api.sendEvent(request.remote_id, "m.room.message", {
      msgtype: "m.text",
      body: `* ${request.text}`,
      "m.new_content": { msgtype: "m.text", body: request.text },
      "m.relates_to": { rel_type: "m.replace", event_id: request.message_remote_id },
    });
  }

  override async delete(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    await this.api.call(
      "PUT",
      `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(request.remote_id)}/redact/${encodeURIComponent(request.message_remote_id)}/${encodeURIComponent(`ppipac-${randomUUID()}`)}`,
      {},
    );
  }

  override async read(request: {
    remote_id: string;
    message_remote_ids?: string[];
    timestamp?: string | null;
  }): Promise<void> {
    const eventId = request.message_remote_ids?.[request.message_remote_ids.length - 1];
    if (eventId === undefined) {
      this.unsupported("read markers by timestamp");
    }
    await this.api.call(
      "POST",
      `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(request.remote_id)}/read_markers`,
      { "m.fully_read": eventId, "m.read": eventId },
    );
  }

  override async typing(request: { remote_id: string; is_typing: boolean }): Promise<void> {
    if (this.ownUserId === null) this.unsupported("typing before the account is connected");
    await this.api.call(
      "PUT",
      `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(request.remote_id)}/typing/${encodeURIComponent(this.ownUserId)}`,
      { typing: request.is_typing, timeout: 30_000 },
    );
  }

  override async react(request: {
    remote_id: string;
    message_remote_id: string;
    emoji: string;
    remove?: boolean;
  }): Promise<void> {
    if (request.remove === true) {
      const relations = await this.api.call<unknown>(
        "GET",
        `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(request.remote_id)}/relations/${encodeURIComponent(request.message_remote_id)}/m.annotation`,
      );
      const own = asArray(asRecord(relations)?.["chunk"]).find((item) => {
        const event = asRecord(item);
        return (
          str(event, "sender") === this.ownUserId &&
          str(event, "content", "m.relates_to", "key") === request.emoji
        );
      });
      const reactionId = matrixEventId(own);
      if (reactionId === null) return;
      await this.api.call(
        "PUT",
        `${MATRIX_CLIENT_PREFIX}/rooms/${encodeURIComponent(request.remote_id)}/redact/${encodeURIComponent(reactionId)}/${encodeURIComponent(`ppipac-${randomUUID()}`)}`,
        {},
      );
      return;
    }
    await this.api.sendEvent(request.remote_id, "m.reaction", {
      "m.relates_to": {
        rel_type: "m.annotation",
        event_id: request.message_remote_id,
        key: request.emoji,
      },
    });
  }

  override async vote(request: {
    remote_id: string;
    message_remote_id: string;
    option_ids: string[];
    poll_id?: string | null;
  }): Promise<void> {
    const pollId = request.poll_id ?? request.message_remote_id;
    await this.api.sendEvent(request.remote_id, POLL_RESPONSE, {
      "m.relates_to": { rel_type: "m.reference", event_id: pollId },
      [POLL_RESPONSE]: { answers: request.option_ids },
    });
    // The bridge user is a real Matrix user, so this is a genuine vote; the
    // authoritative update arrives through /sync.
  }

  override async closePoll(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    const pollId = request.message_remote_id;
    await this.api.sendEvent(request.remote_id, POLL_END, {
      "m.relates_to": { rel_type: "m.reference", event_id: pollId },
      "org.matrix.msc1767.text": "Poll closed",
      [POLL_END]: {},
    });
    const poll = this.polls.get(pollId);
    if (poll !== undefined) {
      const closed = closePollObject(poll);
      this.polls.set(pollId, closed);
      this.context.emit("poll_update", {
        chat_remote_id: request.remote_id,
        message_remote_id: pollId,
        poll: closed,
      });
    }
  }

  override async mute(request: MuteRequest): Promise<MuteResult> {
    if (request.mode === "mentions") {
      // Mentions-only per room needs server-dependent MSC3952 content rules.
      return { applied: false, reason: "mentions_only_unsupported" };
    }
    const path =
      `${MATRIX_CLIENT_PREFIX}/pushrules/global/room/` +
      encodeURIComponent(request.chat_id);
    if (request.mode === "none") {
      // Matrix push rules have no expiry field, so a bounded mute cannot be
      // represented; report it instead of silently muting indefinitely.
      if (request.seconds !== undefined) {
        return { applied: false, reason: "duration_unsupported" };
      }
      await this.api.call("PUT", path, { actions: ["dont_notify"] });
      return { applied: true, platform_mode: "none" };
    }
    // Unmute by removing our room-scoped override, restoring account defaults.
    try {
      await this.api.call("DELETE", path);
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.status !== 404) {
        throw error;
      }
    }
    return { applied: true, platform_mode: "all" };
  }

  private delay(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref?.();
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }
}

/**
 * Turn a login failure into a short, credential-free explanation. The message
 * never contains the password or any token, only Matrix's own errcode.
 */
function matrixLoginError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("M_USER_DEACTIVATED")) {
    return "matrix login failed: this account is deactivated (M_USER_DEACTIVATED)";
  }
  if (message.includes("M_FORBIDDEN")) {
    return "matrix login failed: invalid username or password (M_FORBIDDEN)";
  }
  if (message.includes("M_UNKNOWN_TOKEN")) {
    return "matrix login failed: the homeserver rejected the login (M_UNKNOWN_TOKEN)";
  }
  return "matrix login failed";
}

function matrixMsgtype(kind: string): string {
  switch (kind) {
    case "image":
      return "m.image";
    case "video":
      return "m.video";
    case "audio":
    case "voice":
      return "m.audio";
    case "sticker":
      return "m.sticker";
    default:
      return "m.file";
  }
}

function matrixRelations(request: { reply_to?: string | null; thread_id?: string | null }): Record<string, unknown> {
  if (request.thread_id !== null && request.thread_id !== undefined) {
    return {
      "m.relates_to": {
        rel_type: "m.thread",
        event_id: request.thread_id,
        is_falling_back: true,
        "m.in_reply_to": { event_id: request.reply_to ?? request.thread_id },
      },
    };
  }
  if (request.reply_to !== null && request.reply_to !== undefined) {
    return { "m.relates_to": { "m.in_reply_to": { event_id: request.reply_to } } };
  }
  return {};
}

function combinedSignal(signal: AbortSignal, timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  const onAbort = (): void => {
    clearTimeout(timer);
    controller.abort();
  };
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", onAbort);
    controller.abort();
  }, timeoutMs);
  timer.unref?.();
  signal.addEventListener("abort", onAbort, { once: true });
  return controller.signal;
}

