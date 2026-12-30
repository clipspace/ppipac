import type { BridgeConfig } from "../config.js";
import {
  EventDispatcher,
  createEventEnvelope,
  type LoggerLike,
} from "../events.js";
import { NotFoundError, safeErrorMessage } from "../errors.js";
import { HttpServerClient, type ServerClient } from "../server-client.js";
import { SendIdempotency } from "../send-idempotency.js";
import type {
  BridgeEventPayload,
  ConnectionEventData,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  GroupDescriptionRequest,
  GroupEventData,
  GroupLeaveRequest,
  GroupParticipantsRequest,
  GroupSettingsRequest,
  GroupSubjectRequest,
  MuteRequest,
  MuteResult,
  PinRequest,
  PollCloseRequest,
  PairingCodeEventData,
  QrEventData,
  ReactRequest,
  ReadRequest,
  SendRequest,
  SendResult,
  StartSessionRequest,
  TypingRequest,
  VoteRequest,
  WhatsAppStatus,
} from "../types.js";
import { nowRfc3339 } from "../whatsapp/normalize.js";
import type { BackfillReport } from "../whatsapp/media-backfill.js";
import { assertAllowedBridgeUrl } from "../urls.js";
import type {
  AdapterCallbacks,
  SessionContext,
  WhatsAppAdapter,
  WhatsAppSession,
} from "../whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../whatsapp/baileys.js";
import { MockWhatsAppAdapter } from "../whatsapp/mock.js";

/** Backoff applied to non-logout disconnects, in order, then capped. */
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

export interface SessionManagerOptions {
  config: BridgeConfig;
  logger: LoggerLike;
  server?: ServerClient;
  /** Override the adapter selection (used by tests). */
  adapter?: WhatsAppAdapter;
}

interface SessionEntry {
  readonly userId: string;
  eventUrl: string;
  internalBaseUrl: string;
  readonly session: WhatsAppSession;
  readonly dispatcher: EventDispatcher;
  readonly sendIdempotency: SendIdempotency;
  running: boolean;
  stopping: boolean;
  reconnectAttempt: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
}

export function disconnectedStatus(): WhatsAppStatus {
  return {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    last_error_code: null,
    updated_at: nowRfc3339(),
    sequence: 0,
  };
}

/**
 * Owns one WhatsApp adapter session per server user.
 *
 * - `start` is idempotent while the socket is active.
 * - `stop` keeps the credentials on the server; `logout` deletes them.
 * - Non-logout disconnects are retried with a bounded backoff.
 * - Adapter events are fanned out through a per-session bounded dispatcher so
 *   Baileys callbacks never wait on the Rust server.
 */
export class SessionManager {
  private readonly config: BridgeConfig;
  private readonly logger: LoggerLike;
  private readonly server: ServerClient;
  private readonly adapter: WhatsAppAdapter;
  private readonly sessions = new Map<string, SessionEntry>();
  private shuttingDown = false;

  constructor(options: SessionManagerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.server =
      options.server ??
      new HttpServerClient({
        token: options.config.bridgeToken,
        allowedOrigins: options.config.allowedOrigins,
        timeoutMs: options.config.serverRequestTimeoutMs,
      });
    this.adapter =
      options.adapter ??
      (options.config.mockWhatsapp
        ? new MockWhatsAppAdapter()
        : new BaileysWhatsAppAdapter());
  }

  get adapterName(): string {
    return this.adapter.name;
  }

  async start(
    userId: string,
    request: StartSessionRequest,
  ): Promise<WhatsAppStatus> {
    if (this.shuttingDown) {
      throw new NotFoundError("bridge is shutting down");
    }

    // Validate before touching credentials or opening a socket: these URLs
    // receive the bearer token and full event stream.
    assertAllowedBridgeUrl(
      request.event_url,
      "event_url",
      this.config.allowedOrigins,
    );
    assertAllowedBridgeUrl(
      request.internal_base_url,
      "internal_base_url",
      this.config.allowedOrigins,
    );

    const existing = this.sessions.get(userId);
    if (existing !== undefined && existing.running) {
      const replacePairing =
        request.replace === true || request.phone_number !== undefined;
      if (!replacePairing) {
        // Idempotent: only the event sink can move without restarting the
        // socket; the adapter captured internal_base_url when it was created.
        existing.eventUrl = request.event_url;
        return existing.session.status();
      }
      // Explicit pairing start: drop the previous socket so the adapter can
      // replace old credentials and issue a fresh QR or pairing code.
      existing.running = false;
      existing.stopping = true;
      this.cancelReconnect(existing);
      try {
        await existing.session.stop();
      } catch (error) {
        this.logger.debug(
          { userId, error: safeErrorMessage(error) },
          "error while stopping WhatsApp session for replacement",
        );
      } finally {
        existing.stopping = false;
        this.closeEntry(existing);
      }
      this.sessions.delete(userId);
    } else if (existing !== undefined) {
      this.closeEntry(existing);
      this.sessions.delete(userId);
    }

    // Fail fast on a locked vault or an unreachable server before opening a
    // socket. The adapter performs the same call to load the actual state.
    if (this.adapter.name === "baileys") {
      await this.server.getCreds(request.internal_base_url, userId);
    }

    const dispatcher = new EventDispatcher({
      token: this.config.bridgeToken,
      retryAttempts: this.config.eventRetryAttempts,
      allowedOrigins: this.config.allowedOrigins,
      concurrency: this.config.eventConcurrency,
      queueLimit: this.config.eventQueueLimit,
      requestTimeoutMs: this.config.eventRequestTimeoutMs,
      logger: this.logger,
    });

    const context: SessionContext = {
      userId,
      internalBaseUrl: request.internal_base_url,
      config: this.config,
      logger: this.logger,
      server: this.server,
      callbacks: this.createCallbacks(userId),
    };

    const session = this.adapter.createSession(context);
    const entry: SessionEntry = {
      userId,
      eventUrl: request.event_url,
      internalBaseUrl: request.internal_base_url,
      session,
      dispatcher,
      sendIdempotency: new SendIdempotency(),
      running: true,
      stopping: false,
      reconnectAttempt: 0,
      reconnectTimer: null,
    };
    // Register before start so synchronous adapter callbacks can find the
    // entry. Adapters only emit during start().
    this.sessions.set(userId, entry);

    try {
      await session.start({
        ...(request.phone_number === undefined
          ? {}
          : { phoneNumber: request.phone_number }),
        ...(request.replace === true ? { replace: true } : {}),
      });
    } catch (error) {
      this.sessions.delete(userId);
      this.closeEntry(entry);
      try {
        await session.stop();
      } catch {
        // The session never came up; nothing else to do.
      }
      throw error;
    }

    this.logger.info(
      { userId, adapter: this.adapter.name },
      "WhatsApp session started",
    );
    return session.status();
  }

  async stop(userId: string): Promise<WhatsAppStatus> {
    const entry = this.sessions.get(userId);
    if (entry === undefined) return disconnectedStatus();

    if (!entry.running && entry.reconnectTimer === null) {
      return entry.session.status();
    }

    entry.running = false;
    entry.stopping = true;
    this.cancelReconnect(entry);
    try {
      await entry.session.stop();
    } finally {
      entry.stopping = false;
      entry.dispatcher.close();
    }
    this.logger.info({ userId }, "WhatsApp session stopped");
    return entry.session.status();
  }

  status(userId: string): WhatsAppStatus {
    const entry = this.sessions.get(userId);
    return entry === undefined ? disconnectedStatus() : entry.session.status();
  }

  async send(userId: string, request: SendRequest): Promise<SendResult> {
    const entry = this.requireActive(userId);
    return entry.sendIdempotency.run(
      request.remote_id,
      request.client_id ?? null,
      () => entry.session.send(request),
    );
  }

  async edit(userId: string, request: EditRequest): Promise<void> {
    await this.requireActive(userId).session.edit(request);
  }

  async delete(userId: string, request: DeleteRequest): Promise<void> {
    await this.requireActive(userId).session.delete(request);
  }

  async read(userId: string, request: ReadRequest): Promise<void> {
    await this.requireActive(userId).session.read(request);
  }

  async typing(userId: string, request: TypingRequest): Promise<void> {
    await this.requireActive(userId).session.typing(request);
  }

  async mute(userId: string, request: MuteRequest): Promise<MuteResult> {
    return this.requireActive(userId).session.mute(request);
  }

  async searchDirectory(
    userId: string,
    query: string,
    limit: number,
  ): Promise<DirectoryContact[]> {
    return this.requireActive(userId).session.searchDirectory(query, limit);
  }

  async resolveDirectChat(
    userId: string,
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    return this.requireActive(userId).session.resolveDirectChat(request);
  }

  async searchDirectoryAccount(
    accountId: string,
    query: string,
    limit: number,
  ): Promise<DirectoryContact[]> {
    return this.resolveAccountEntry(accountId).session.searchDirectory(
      query,
      limit,
    );
  }

  async resolveDirectChatAccount(
    accountId: string,
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    return this.resolveAccountEntry(accountId).session.resolveDirectChat(
      request,
    );
  }

  /**
   * Account-scoped alias for the shared `/accounts/:accountId/chats/mute`
   * route. WhatsApp sessions are started through `/sessions/:userId/start`
   * (keyed by server user id), while account-owned chats are addressed by the
   * bridge account id. Resolve an exact session key first; otherwise a
   * single-account deployment with exactly one active session is unambiguous
   * and serves that session. Zero or several active sessions fail closed with
   * a 404 instead of guessing another identity's session.
   */
  async muteAccount(accountId: string, request: MuteRequest): Promise<MuteResult> {
    return this.resolveAccountEntry(accountId).session.mute(request);
  }

  private resolveAccountEntry(accountId: string): SessionEntry {
    const direct = this.sessions.get(accountId);
    if (direct !== undefined) {
      if (!direct.running) {
        throw new NotFoundError("WhatsApp account session is not active");
      }
      return direct;
    }
    const active = [...this.sessions.values()].filter((entry) => entry.running);
    const only = active[0];
    if (active.length === 1 && only !== undefined) {
      return only;
    }
    if (active.length === 0) {
      throw new NotFoundError("WhatsApp account session is not active");
    }
    throw new NotFoundError(
      "WhatsApp account session is ambiguous: multiple sessions are active",
    );
  }

  async groupMetadata(
    userId: string,
    groupId: string,
  ): Promise<GroupEventData> {
    return this.requireActive(userId).session.groupMetadata(groupId);
  }

  async updateGroupSubject(
    userId: string,
    request: GroupSubjectRequest,
  ): Promise<GroupEventData> {
    return this.requireActive(userId).session.updateGroupSubject(request);
  }

  async updateGroupDescription(
    userId: string,
    request: GroupDescriptionRequest,
  ): Promise<GroupEventData> {
    return this.requireActive(userId).session.updateGroupDescription(request);
  }

  async updateGroupParticipants(
    userId: string,
    request: GroupParticipantsRequest,
  ): Promise<GroupEventData> {
    return this.requireActive(userId).session.updateGroupParticipants(request);
  }

  async updateGroupSettings(
    userId: string,
    request: GroupSettingsRequest,
  ): Promise<GroupEventData> {
    return this.requireActive(userId).session.updateGroupSettings(request);
  }

  async leaveGroup(
    userId: string,
    request: GroupLeaveRequest,
  ): Promise<void> {
    await this.requireActive(userId).session.leaveGroup(request);
  }

  async react(userId: string, request: ReactRequest): Promise<void> {
    await this.requireActive(userId).session.react(request);
  }

  async pin(userId: string, request: PinRequest): Promise<void> {
    await this.requireActive(userId).session.pin(request);
  }

  async pinAccount(accountId: string, request: PinRequest): Promise<void> {
    await this.resolveAccountEntry(accountId).session.pin(request);
  }

  async vote(userId: string, request: VoteRequest): Promise<void> {
    await this.requireActive(userId).session.vote(request);
  }

  async closePoll(userId: string, request: PollCloseRequest): Promise<void> {
    await this.requireActive(userId).session.closePoll(request);
  }

  async profilePicture(userId: string, remoteId: string): Promise<string | null> {
    return this.requireActive(userId).session.profilePicture(remoteId);
  }

  /** Bounded media backfill pass; requires a connected session. */
  async backfillMedia(
    userId: string,
    options: { limit?: number } = {},
  ): Promise<BackfillReport> {
    return this.requireActive(userId).session.backfillMedia(options);
  }

  async logout(userId: string): Promise<void> {
    const entry = this.sessions.get(userId);
    if (entry === undefined) {
      throw new NotFoundError("WhatsApp session not found");
    }

    entry.running = false;
    entry.stopping = true;
    this.cancelReconnect(entry);

    let failure: unknown = null;
    try {
      await entry.session.logout();
    } catch (error) {
      failure = error;
    }

    // Mock sessions never stored credentials on the server.
    if (this.adapter.name !== "mock") {
      try {
        await this.server.deleteCreds(entry.internalBaseUrl, userId);
      } catch (error) {
        if (failure === null) failure = error;
      }
    }

    entry.stopping = false;
    entry.dispatcher.close();
    this.sessions.delete(userId);
    this.logger.info({ userId }, "WhatsApp session logged out");

    if (failure !== null) throw failure;
  }

  /** Stop all sockets without unlinking any account. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const entries = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(
      entries.map(async (entry) => {
        entry.running = false;
        entry.stopping = true;
        this.cancelReconnect(entry);
        try {
          await entry.session.stop();
        } catch (error) {
          this.logger.debug(
            { userId: entry.userId, error: safeErrorMessage(error) },
            "error while stopping WhatsApp session during shutdown",
          );
        } finally {
          entry.dispatcher.close();
        }
      }),
    );
  }

  private requireActive(
    userId: string,
    message = "WhatsApp session is not active",
  ): SessionEntry {
    const entry = this.sessions.get(userId);
    if (entry === undefined || !entry.running) {
      throw new NotFoundError(message);
    }
    return entry;
  }

  private createCallbacks(userId: string): AdapterCallbacks {
    return {
      onQr: (data) => this.handleQr(userId, data),
      onPairingCode: (data) => this.handlePairingCode(userId, data),
      onStatus: (status) => this.handleStatus(userId, status),
      onEvent: (event, eventId) => this.handleEvent(userId, event, eventId),
      onDisconnect: (info) => this.handleDisconnect(userId, info),
    };
  }

  private handleQr(userId: string, data: QrEventData): void {
    const entry = this.sessions.get(userId);
    if (entry === undefined) return;
    this.enqueue(entry, createEventEnvelope(userId, "qr", data));
  }

  private handlePairingCode(userId: string, data: PairingCodeEventData): void {
    const entry = this.sessions.get(userId);
    if (entry === undefined) return;
    this.enqueue(entry, createEventEnvelope(userId, "pairing_code", data));
  }

  private handleStatus(userId: string, status: WhatsAppStatus): void {
    const entry = this.sessions.get(userId);
    if (entry === undefined) return;
    // stop()/logout() answers the HTTP caller with the final status; the
    // server route persists and broadcasts it. Emitting here too would let a
    // vault-lock stop overwrite the last connected/reconnecting state and
    // prevent resume_whatsapp from bringing the linked account back.
    if (entry.stopping) return;
    if (status.state === "connected") entry.reconnectAttempt = 0;
    const data: ConnectionEventData = {
      state: status.state,
      ...(status.phone_number !== null
        ? { phone_number: status.phone_number }
        : {}),
      ...(status.last_error !== null ? { last_error: status.last_error } : {}),
      ...(status.last_error_code !== null
        ? { last_error_code: status.last_error_code }
        : {}),
      updated_at: status.updated_at,
      sequence: status.sequence ?? 0,
    };
    this.enqueue(entry, createEventEnvelope(userId, "connection", data));
  }

  private handleEvent(
    userId: string,
    event: BridgeEventPayload,
    eventId?: string,
  ): void {
    const entry = this.sessions.get(userId);
    if (entry === undefined) return;
    const envelope = createEventEnvelope(
      userId,
      event.type,
      event.data as never,
      eventId,
    );
    this.enqueue(entry, envelope);
  }

  private handleDisconnect(
    userId: string,
    info: { loggedOut: boolean; error: string | null },
  ): void {
    const entry = this.sessions.get(userId);
    if (entry === undefined || !entry.running || entry.stopping) return;

    if (info.loggedOut) {
      entry.running = false;
      this.cancelReconnect(entry);
      this.logger.warn(
        { userId, reason: info.error },
        "WhatsApp session ended; not reconnecting",
      );
      return;
    }

    this.scheduleReconnect(entry);
  }

  private scheduleReconnect(entry: SessionEntry): void {
    if (!entry.running || entry.stopping || entry.reconnectTimer !== null) {
      return;
    }

    const index = Math.min(
      entry.reconnectAttempt,
      RECONNECT_DELAYS_MS.length - 1,
    );
    const delay = RECONNECT_DELAYS_MS[index] ?? 30_000;
    entry.reconnectAttempt += 1;

    this.logger.info(
      { userId: entry.userId, attempt: entry.reconnectAttempt, delayMs: delay },
      "scheduling WhatsApp reconnect",
    );

    const timer = setTimeout(() => {
      entry.reconnectTimer = null;
      if (!entry.running || entry.stopping) return;
      void entry.session.start().catch((error: unknown) => {
        this.logger.warn(
          { userId: entry.userId, error: safeErrorMessage(error) },
          "WhatsApp reconnect failed",
        );
        this.scheduleReconnect(entry);
      });
    }, delay);
    timer.unref?.();
    entry.reconnectTimer = timer;
  }

  private cancelReconnect(entry: SessionEntry): void {
    if (entry.reconnectTimer === null) return;
    clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = null;
  }

  private closeEntry(entry: SessionEntry): void {
    this.cancelReconnect(entry);
    entry.dispatcher.close();
  }

  private enqueue(entry: SessionEntry, envelope: Parameters<EventDispatcher["enqueue"]>[1]): void {
    entry.dispatcher.enqueue(entry.eventUrl, envelope);
  }
}
