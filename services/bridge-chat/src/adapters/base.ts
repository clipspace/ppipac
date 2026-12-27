import type { LoggerLike } from "../events.js";
import type {
  AccountStatus,
  BridgeEventDataMap,
  BridgeEventType,
  ChatKind,
  ChatRef,
  ConnectionState,
  DeleteRequest,
  DirectChatInfo,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  DirectorySearchRequest,
  DirectorySearchResult,
  EditRequest,
  LeaveRequest,
  MediaKind,
  MediaRef,
  MuteRequest,
  MuteResult,
  PollCloseRequest,
  ReactRequest,
  ReadRequest,
  SendRequest,
  SendResult,
  Source,
  TypingRequest,
  VoteRequest,
} from "../types.js";
import { CAPABILITIES } from "../types.js";
import type { BridgeConfig } from "../config.js";
import type { MediaClient } from "../media.js";
import { UnsupportedCapabilityError, UnsupportedSourceError } from "../errors.js";
import { nowRfc3339 } from "../util.js";

export type EmitFn = <T extends BridgeEventType>(
  type: T,
  data: BridgeEventDataMap[T],
) => void;

export interface AdapterContext {
  accountId: string;
  userId: string;
  source: Source;
  credentials: Record<string, unknown>;
  eventUrl: string;
  internalBaseUrl: string;
  config: BridgeConfig;
  logger: LoggerLike;
  media: MediaClient;
  emit: EmitFn;
}

export interface ChatSession {
  start(): Promise<void>;
  stop(): Promise<void>;
  logout(): Promise<void>;
  status(): AccountStatus;
  send(request: SendRequest): Promise<SendResult>;
  edit(request: EditRequest): Promise<void>;
  delete(request: DeleteRequest): Promise<void>;
  leave(request: LeaveRequest): Promise<void>;
  read(request: ReadRequest): Promise<void>;
  typing(request: TypingRequest): Promise<void>;
  react(request: ReactRequest): Promise<void>;
  vote(request: VoteRequest): Promise<void>;
  closePoll(request: PollCloseRequest): Promise<void>;
  /** Apply a per-chat notification level where the source allows, else report local fallback. */
  mute(request: MuteRequest): Promise<MuteResult>;
  /** Search the source's directory for people to start a direct chat with. */
  searchDirectory(request: DirectorySearchRequest): Promise<DirectorySearchResult>;
  /** Resolve or create a direct chat without sending any message. */
  resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult>;
}

export interface ChatAdapter {
  readonly source: Source;
  createSession(context: AdapterContext): ChatSession;
}

export function chatRef(remoteId: string, title: string, kind: ChatKind): ChatRef {
  return { remote_id: remoteId, title, kind };
}

/** Clamp a directory limit defensively even when called outside HTTP validation. */
export function boundedLimit(limit: number, fallback = 20): number {
  if (!Number.isFinite(limit)) return fallback;
  return Math.max(1, Math.min(50, Math.floor(limit)));
}

/** Build a contact object with only the fields that are actually present. */
export function makeDirectoryContact(fields: {
  remote_id?: string | null | undefined;
  user_id?: string | null | undefined;
  title: string;
  username?: string | null | undefined;
  phone?: string | null | undefined;
  avatar_url?: string | null | undefined;
  existing_chat?: boolean;
}): DirectoryContact {
  const contact: DirectoryContact = { title: fields.title.slice(0, 512) };
  if (fields.remote_id !== undefined && fields.remote_id !== null && fields.remote_id !== "") {
    contact.remote_id = fields.remote_id;
  }
  if (fields.user_id !== undefined && fields.user_id !== null && fields.user_id !== "") {
    contact.user_id = fields.user_id;
  }
  if (fields.username !== undefined && fields.username !== null && fields.username !== "") {
    contact.username = fields.username;
  }
  if (fields.phone !== undefined && fields.phone !== null && fields.phone !== "") {
    contact.phone = fields.phone;
  }
  if (
    fields.avatar_url !== undefined &&
    fields.avatar_url !== null &&
    fields.avatar_url !== ""
  ) {
    contact.avatar_url = fields.avatar_url;
  }
  if (fields.existing_chat === true) contact.existing_chat = true;
  return contact;
}

/** Build a direct-chat descriptor with only the fields that are present. */
export function makeDirectChatInfo(fields: {
  remote_id: string;
  title: string;
  username?: string | null | undefined;
  phone?: string | null | undefined;
  avatar_url?: string | null | undefined;
}): DirectChatInfo {
  const chat: DirectChatInfo = {
    remote_id: fields.remote_id,
    title: fields.title.slice(0, 512),
  };
  if (fields.username !== undefined && fields.username !== null && fields.username !== "") {
    chat.username = fields.username;
  }
  if (fields.phone !== undefined && fields.phone !== null && fields.phone !== "") {
    chat.phone = fields.phone;
  }
  if (
    fields.avatar_url !== undefined &&
    fields.avatar_url !== null &&
    fields.avatar_url !== ""
  ) {
    chat.avatar_url = fields.avatar_url;
  }
  return chat;
}

export abstract class BaseChatSession implements ChatSession {
  protected state: ConnectionState = "disconnected";
  protected remoteAccountId: string | null = null;
  protected displayName: string | null = null;
  protected lastError: string | null = null;
  protected updatedAt: string = nowRfc3339();
  protected stopped = false;

  constructor(protected readonly context: AdapterContext) {}

  abstract start(): Promise<void>;
  abstract stop(): Promise<void>;

  async logout(): Promise<void> {
    await this.stop().catch(() => undefined);
  }

  status(): AccountStatus {
    return {
      account_id: this.context.accountId,
      source: this.context.source,
      state: this.state,
      connected: this.state === "connected",
      remote_account_id: this.remoteAccountId,
      display_name: this.displayName,
      last_error: this.lastError,
      capabilities: { ...CAPABILITIES[this.context.source] },
      updated_at: this.updatedAt,
    };
  }

  async send(_request: SendRequest): Promise<SendResult> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot send this message`);
  }

  async edit(_request: EditRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot edit messages`);
  }

  async delete(_request: DeleteRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot delete messages`);
  }

  async leave(_request: LeaveRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot leave conversations`);
  }

  async read(_request: ReadRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot mark messages read`);
  }

  async typing(_request: TypingRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot show typing`);
  }

  async react(_request: ReactRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot react`);
  }

  async vote(_request: VoteRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      `${this.context.source} does not allow bots to vote in native polls`,
    );
  }

  async closePoll(_request: PollCloseRequest): Promise<void> {
    throw new UnsupportedCapabilityError(`${this.context.source} cannot close native polls`);
  }

  async mute(_request: MuteRequest): Promise<MuteResult> {
    return { applied: false, reason: "unsupported_source" };
  }

  async searchDirectory(_request: DirectorySearchRequest): Promise<DirectorySearchResult> {
    throw new UnsupportedSourceError(
      `${this.context.source} does not support directory search`,
    );
  }

  async resolveDirectChat(_request: DirectChatRequest): Promise<DirectChatResult> {
    throw new UnsupportedSourceError(
      `${this.context.source} does not support direct chats`,
    );
  }

  /* ----------------------------------------------------------------------- */
  /* State helpers                                                           */
  /* ----------------------------------------------------------------------- */

  protected setConnecting(): void {
    this.state = "connecting";
    this.lastError = null;
    this.touch();
  }

  protected setConnected(remoteAccountId: string | null, displayName: string | null = null): void {
    this.state = "connected";
    this.remoteAccountId = remoteAccountId;
    this.displayName = displayName ?? this.displayName;
    this.lastError = null;
    this.touch();
    this.emitConnection();
  }

  protected setDisconnected(): void {
    this.state = "disconnected";
    this.touch();
    this.emitConnection();
  }

  protected setError(message: string): void {
    this.state = "error";
    this.lastError = message;
    this.touch();
    this.emitConnection();
  }

  protected emitConnection(): void {
    this.context.emit("connection", {
      state: this.state,
      remote_account_id: this.remoteAccountId,
      display_name: this.displayName,
      capabilities: this.status().capabilities,
      last_error: this.lastError,
    });
  }

  private touch(): void {
    this.updatedAt = nowRfc3339();
  }

  /* ----------------------------------------------------------------------- */
  /* Media helpers                                                           */
  /* ----------------------------------------------------------------------- */

  /**
   * Download inbound media with the source credentials and upload it to the
   * server. Returns null when media handling fails; the caller still emits the
   * message so text/reply metadata is not lost.
   */
  protected async ingestRemoteMedia(
    url: string,
    options: {
      headers?: Record<string, string>;
      kind: MediaKind;
      mimeType: string | null;
      fileName: string | null;
      width?: number | null;
      height?: number | null;
      durationMs?: number | null;
    },
  ): Promise<MediaRef | null> {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: options.headers ?? {},
        signal: AbortSignal.timeout(this.context.config.serverRequestTimeoutMs),
      });
      if (!response.ok) {
        this.context.logger.warn(
          {
            accountId: this.context.accountId,
            source: this.context.source,
            status: response.status,
          },
          "inbound media download failed",
        );
        return null;
      }
      const declared = Number.parseInt(response.headers.get("content-length") ?? "", 10);
      if (Number.isFinite(declared) && declared > this.context.config.mediaMaxBytes) {
        this.context.logger.warn(
          { accountId: this.context.accountId, source: this.context.source },
          "inbound media exceeds the configured size limit",
        );
        return null;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > this.context.config.mediaMaxBytes) {
        this.context.logger.warn(
          { accountId: this.context.accountId, source: this.context.source },
          "inbound media exceeds the configured size limit",
        );
        return null;
      }
      const contentType =
        options.mimeType ??
        response.headers.get("content-type")?.split(";")[0]?.trim() ??
        "application/octet-stream";
      return await this.context.media.uploadMedia(this.context.internalBaseUrl, this.context.accountId, {
        buffer,
        kind: options.kind,
        mimeType: contentType,
        fileName: options.fileName,
        width: options.width ?? null,
        height: options.height ?? null,
        durationMs: options.durationMs ?? null,
      });
    } catch (error) {
      this.context.logger.warn(
        {
          accountId: this.context.accountId,
          source: this.context.source,
          error: error instanceof Error ? error.name : "unknown",
        },
        "inbound media upload failed",
      );
      return null;
    }
  }

  /** Fetch an outgoing attachment from the server. */
  protected async fetchOutgoingMedia(mediaId: string): Promise<{
    buffer: Buffer;
    contentType: string;
  }> {
    return this.context.media.fetchMedia(
      this.context.internalBaseUrl,
      this.context.accountId,
      mediaId,
    );
  }

  protected unsupported(what: string): never {
    throw new UnsupportedCapabilityError(`${this.context.source} does not support ${what}`);
  }
}
