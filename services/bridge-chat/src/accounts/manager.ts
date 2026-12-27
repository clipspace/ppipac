import type { BridgeConfig } from "../config.js";
import { verifyBridgeToken } from "../auth.js";
import { BadRequestError, NotFoundError, safeErrorMessage } from "../errors.js";
import { LoginNotSupportedError, type LoginInput, type LoginResult } from "../login.js";
import {
  EventDispatcher,
  createEventEnvelope,
  type LoggerLike,
} from "../events.js";
import { HttpMediaClient, type MediaClient } from "../media.js";
import { parseAllowedOrigins, originOf, requireAllowedServerUrl, type ServerUrlPolicy } from "../url-policy.js";
import type {
  AccountStatus,
  BridgeEventDataMap,
  BridgeEventType,
  Capabilities,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResponse,
  DirectorySearchRequest,
  DirectorySearchResponse,
  EditRequest,
  LeaveRequest,
  MuteRequest,
  MuteResult,
  PollCloseRequest,
  ReactRequest,
  ReadRequest,
  SendRequest,
  SendResult,
  Source,
  StartAccountRequest,
  TypingRequest,
  VoteRequest,
} from "../types.js";
import { nowRfc3339 } from "../util.js";
import { SendIdempotency } from "../send-idempotency.js";
import type { AdapterContext, ChatAdapter, ChatSession } from "../adapters/base.js";
import { DiscordAdapter } from "../adapters/discord.js";
import { MatrixAdapter } from "../adapters/matrix.js";
import { MockAdapter } from "../adapters/mock.js";
import { SlackAdapter } from "../adapters/slack.js";
import { TelegramAdapter } from "../adapters/telegram.js";
import type { TelegramUserClientFactory } from "../adapters/telegram-user.js";
import { DiscordPasswordLoginManager } from "./discord-login.js";
import {
  DiscordQrLoginManager,
  type QrLoginStartResult,
  type QrLoginStatusResult,
} from "./discord-qr.js";
import { TelegramLoginManager } from "./telegram-login.js";

export interface AccountManagerOptions {
  config: BridgeConfig;
  logger: LoggerLike;
  media?: MediaClient;
  /** Test overrides selected by source. */
  adapters?: Partial<Record<Source, ChatAdapter>>;
  /** Injectable MTProto client factory for user-mode sessions and login tests. */
  telegramUserClientFactory?: TelegramUserClientFactory;
  /** Test seams for the two Discord sign-in flows. */
  discordLogin?: DiscordPasswordLoginManager;
  discordQr?: DiscordQrLoginManager;
  /** Clock/TTL overrides for outbound send idempotency tests. */
  sendIdempotencyOptions?: {
    ttlMs?: number;
    maxEntries?: number;
    now?: () => number;
  };
}

interface AccountEntry {
  readonly accountId: string;
  readonly source: Source;
  userId: string;
  eventUrl: string;
  internalBaseUrl: string;
  readonly credentials: Record<string, unknown>;
  readonly session: ChatSession;
  readonly dispatcher: EventDispatcher;
  readonly sendIdempotency: SendIdempotency;
  readonly token: string;
  running: boolean;
}

const EMPTY_CAPABILITIES: Capabilities = {
  text: false,
  media: false,
  attachments: false,
  reactions: false,
  replies: false,
  threads: false,
  edits: false,
  deletes: false,
  native_polls: false,
  local_polls: false,
  read_receipts: false,
  typing: false,
  presence: false,
  voice: false,
  stickers: false,
  mentions: false,
  private_reply: false,
};

export function disconnectedStatus(accountId: string): AccountStatus {
  return {
    account_id: accountId,
    source: null,
    state: "disconnected",
    connected: false,
    remote_account_id: null,
    display_name: null,
    last_error: null,
    capabilities: { ...EMPTY_CAPABILITIES },
    updated_at: nowRfc3339(),
  };
}

/**
 * Owns one adapter session per bridge account. The bridge never stores
 * credentials; they live only in the in-memory session for the account's
 * lifetime.
 */
export class AccountManager {
  private readonly config: BridgeConfig;
  private readonly logger: LoggerLike;
  private readonly media: MediaClient;
  private readonly mediaOverride: MediaClient | null;
  private readonly urlPolicy: ServerUrlPolicy;
  private readonly adapters = new Map<Source, ChatAdapter>();
  private readonly accounts = new Map<string, AccountEntry>();
  private readonly accountTokens = new Map<string, string>();
  private readonly sendIdempotencyOptions: {
    ttlMs?: number;
    maxEntries?: number;
    now?: () => number;
  };
  private readonly telegramLogin: TelegramLoginManager;
  private readonly discordLogin: DiscordPasswordLoginManager;
  private readonly discordQr: DiscordQrLoginManager;
  private shuttingDown = false;

  constructor(options: AccountManagerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.sendIdempotencyOptions = options.sendIdempotencyOptions ?? {};
    this.mediaOverride = options.media ?? null;
    this.media =
      options.media ??
      new HttpMediaClient({
        token: options.config.bridgeToken,
        timeoutMs: options.config.serverRequestTimeoutMs,
        maxBytes: options.config.mediaMaxBytes,
      });
    this.urlPolicy = {
      allowedOrigins: parseAllowedOrigins(options.config.allowedServerOrigins.join(",")),
      allowLoopback: options.config.allowLoopbackServerUrls,
    };
    this.telegramLogin = new TelegramLoginManager({
      logger: this.logger,
      ...(options.telegramUserClientFactory !== undefined
        ? { clientFactory: options.telegramUserClientFactory }
        : {}),
    });
    this.discordLogin =
      options.discordLogin ?? new DiscordPasswordLoginManager({ logger: this.logger });
    this.discordQr = options.discordQr ?? new DiscordQrLoginManager({ logger: this.logger });
    if (options.config.mockBridges) {
      for (const source of ["telegram", "discord", "slack", "matrix"] as const) {
        this.adapters.set(source, new MockAdapter(source));
      }
    } else {
      this.adapters.set(
        "telegram",
        new TelegramAdapter(
          options.telegramUserClientFactory !== undefined
            ? { userClientFactory: options.telegramUserClientFactory }
            : {},
        ),
      );
      this.adapters.set("discord", new DiscordAdapter());
      this.adapters.set("slack", new SlackAdapter());
      this.adapters.set("matrix", new MatrixAdapter());
    }
    if (options.adapters !== undefined) {
      for (const [source, adapter] of Object.entries(options.adapters)) {
        if (adapter !== undefined) this.adapters.set(source as Source, adapter);
      }
    }
  }

  adapterFor(source: Source): ChatAdapter {
    const adapter = this.adapters.get(source);
    if (adapter === undefined) throw new BadRequestError(`unsupported source: ${source}`);
    return adapter;
  }

  async start(accountId: string, request: StartAccountRequest): Promise<AccountStatus> {
    if (this.shuttingDown) throw new NotFoundError("bridge is shutting down");

    // The server derives the event owner from the account id, but it also
    // rejects envelopes without a user id. Fail before creating a dispatcher so
    // a bad start leaves no resources behind.
    const userId = request.user_id;
    if (userId === undefined || userId === null || userId === "") {
      throw new BadRequestError("start request is missing user_id");
    }

    // Validate both caller-supplied URLs before any token can be attached or
    // any socket/event delivery is created. This is the SSRF/token-exfiltration
    // boundary from the security review (B-3).
    const eventUrl = requireAllowedServerUrl(request.event_url, this.urlPolicy);
    const internalBaseUrl = requireAllowedServerUrl(
      request.internal_base_url,
      this.urlPolicy,
    );

    const adapter = this.adapterFor(request.source);

    const existing = this.accounts.get(accountId);
    if (existing !== undefined) {
      if (existing.source !== request.source) {
        throw new BadRequestError("account is already running with a different source");
      }
      if (existing.running) {
        // A running session may only update paths on the same origin. It may
        // never be redirected to a different host/port.
        if (originOf(existing.eventUrl) !== originOf(eventUrl)) {
          throw new BadRequestError("cannot change event_url origin for a running account");
        }
        if (originOf(existing.internalBaseUrl) !== originOf(internalBaseUrl)) {
          throw new BadRequestError("cannot change internal_base_url origin for a running account");
        }
        if (
          (request.account_token !== undefined &&
            request.account_token !== existing.token) ||
          !credentialsEqual(existing.credentials, request.credentials)
        ) {
          // Token rotation and (for user sessions) a completed interactive
          // login both need a fresh session: the old one was built from the
          // credentials that lacked the session key.
          this.closeEntry(existing);
          this.accounts.delete(accountId);
        } else {
          existing.eventUrl = eventUrl;
          existing.internalBaseUrl = internalBaseUrl;
          existing.userId = userId;
          this.logger.info(
            { accountId, source: request.source },
            "account start is idempotent",
          );
          return existing.session.status();
        }
      } else {
        this.closeEntry(existing);
        this.accounts.delete(accountId);
      }
    }

    const token = request.account_token ?? this.config.bridgeToken;
    const dispatcher = new EventDispatcher({
      token,
      retryAttempts: this.config.eventRetryAttempts,
      concurrency: this.config.eventConcurrency,
      queueLimit: this.config.eventQueueLimit,
      requestTimeoutMs: this.config.eventRequestTimeoutMs,
      maxBytes: this.config.eventMaxBytes,
      logger: this.logger,
    });

    const emit = <T extends BridgeEventType>(
      type: T,
      data: BridgeEventDataMap[T],
    ): void => {
      const entry = this.accounts.get(accountId);
      if (entry === undefined) return;
      dispatcher.enqueue(
        entry.eventUrl,
        createEventEnvelope({
          userId: entry.userId,
          accountId,
          source: entry.source,
          type,
          data,
        }),
      );
    };

    const context: AdapterContext = {
      accountId,
      userId,
      source: request.source,
      credentials: request.credentials,
      eventUrl,
      internalBaseUrl,
      config: this.config,
      logger: this.logger,
      media:
        this.mediaOverride ??
        (request.account_token === undefined
          ? this.media
          : new HttpMediaClient({
              token: request.account_token,
              timeoutMs: this.config.serverRequestTimeoutMs,
              maxBytes: this.config.mediaMaxBytes,
            })),
      emit,
    };

    let session: ChatSession;
    try {
      session = adapter.createSession(context);
    } catch (error) {
      dispatcher.close();
      if (error instanceof Error && error.message.includes("credentials require")) {
        throw new BadRequestError(error.message);
      }
      throw new BadRequestError("invalid credentials for source");
    }

    const entry: AccountEntry = {
      accountId,
      source: request.source,
      userId,
      eventUrl,
      internalBaseUrl,
      credentials: { ...request.credentials },
      session,
      dispatcher,
      sendIdempotency: new SendIdempotency(this.sendIdempotencyOptions),
      token,
      running: true,
    };
    this.accounts.set(accountId, entry);
    if (request.account_token !== undefined) {
      this.accountTokens.set(accountId, request.account_token);
    } else {
      this.accountTokens.delete(accountId);
    }

    try {
      await session.start();
    } catch (error) {
      entry.running = false;
      dispatcher.close();
      this.logger.warn(
        {
          accountId,
          source: request.source,
          error: safeErrorMessage(error),
        },
        "account start failed",
      );
      throw error;
    }

    this.logger.info({ accountId, source: request.source }, "account started");
    return session.status();
  }

  async stop(accountId: string): Promise<AccountStatus> {
    // A half-finished sign-in must not outlive the account it belongs to.
    await this.clearLogins(accountId);
    const entry = this.accounts.get(accountId);
    if (entry === undefined) return disconnectedStatus(accountId);
    if (!entry.running) return entry.session.status();
    entry.running = false;
    try {
      await entry.session.stop();
    } finally {
      entry.dispatcher.close();
    }
    return entry.session.status();
  }

  status(accountId: string): AccountStatus {
    return this.accounts.get(accountId)?.session.status() ?? disconnectedStatus(accountId);
  }

  async send(accountId: string, request: SendRequest): Promise<SendResult> {
    const entry = this.requireActive(accountId);
    return entry.sendIdempotency.run(
      request.remote_id,
      request.client_id,
      () => entry.session.send(request),
    );
  }

  async edit(accountId: string, request: EditRequest): Promise<void> {
    await this.requireActive(accountId).session.edit(request);
  }

  async delete(accountId: string, request: DeleteRequest): Promise<void> {
    await this.requireActive(accountId).session.delete(request);
  }

  async leave(accountId: string, request: LeaveRequest): Promise<void> {
    await this.requireActive(accountId).session.leave(request);
  }

  async read(accountId: string, request: ReadRequest): Promise<void> {
    await this.requireActive(accountId).session.read(request);
  }

  async typing(accountId: string, request: TypingRequest): Promise<void> {
    await this.requireActive(accountId).session.typing(request);
  }

  async react(accountId: string, request: ReactRequest): Promise<void> {
    await this.requireActive(accountId).session.react(request);
  }

  async vote(accountId: string, request: VoteRequest): Promise<void> {
    await this.requireActive(accountId).session.vote(request);
  }

  async closePoll(accountId: string, request: PollCloseRequest): Promise<void> {
    await this.requireActive(accountId).session.closePoll(request);
  }

  async mute(accountId: string, request: MuteRequest): Promise<MuteResult> {
    return this.requireActive(accountId).session.mute(request);
  }

  async directorySearch(
    accountId: string,
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResponse> {
    const result = await this.requireActive(accountId).session.searchDirectory(request);
    return { status: "ok", contacts: result.contacts };
  }

  async directChat(
    accountId: string,
    request: DirectChatRequest,
  ): Promise<DirectChatResponse> {
    const result = await this.requireActive(accountId).session.resolveDirectChat(request);
    return { status: "ok", chat: result.chat, created: result.created };
  }

  /**
   * Begin an interactive sign-in. Telegram user sessions and Discord user
   * sessions expose one; the other networks use an already-issued token.
   */
  async loginStart(
    accountId: string,
    credentials: Record<string, unknown>,
    source?: Source | null,
  ): Promise<LoginResult> {
    switch (this.resolveLoginSource(accountId, credentials, source)) {
      case "telegram":
        return this.telegramLogin.start(accountId, credentials);
      case "discord":
        assertHumanDiscordAccount(credentials);
        return this.discordLogin.start(accountId, credentials);
      default:
        throw new LoginNotSupportedError();
    }
  }

  async loginVerify(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
    source?: Source | null,
  ): Promise<LoginResult> {
    switch (this.resolveLoginSource(accountId, credentials, source)) {
      case "telegram":
        return this.telegramLogin.verify(accountId, credentials, input);
      case "discord":
        return this.discordLogin.verify(accountId, credentials, input);
      default:
        throw new LoginNotSupportedError();
    }
  }

  /**
   * Start the Discord QR handshake. The code is rendered by the client; the
   * bridge only answers with the exact string Discord expects.
   */
  async loginQrStart(accountId: string, source?: Source | null): Promise<QrLoginStartResult> {
    const resolved = source ?? this.accounts.get(accountId)?.source ?? null;
    if (resolved !== "discord") {
      throw new LoginNotSupportedError("QR sign-in is only available for Discord");
    }
    const credentials = this.accounts.get(accountId)?.credentials;
    if (credentials !== undefined) assertHumanDiscordAccount(credentials);
    return this.discordQr.start(accountId);
  }

  /** Poll the QR handshake; `connected` carries the collected user token. */
  loginQrStatus(accountId: string): QrLoginStatusResult {
    return this.discordQr.status(accountId);
  }

  private resolveLoginSource(
    accountId: string,
    credentials: Record<string, unknown>,
    source: Source | null | undefined,
  ): Source | null {
    return source ?? this.accounts.get(accountId)?.source ?? inferLoginSource(credentials);
  }

  async logout(accountId: string): Promise<void> {
    await this.clearLogins(accountId);
    const entry = this.accounts.get(accountId);
    if (entry === undefined) throw new NotFoundError("account not found");
    entry.running = false;
    let failure: unknown = null;
    try {
      await entry.session.logout();
    } catch (error) {
      failure = error;
    } finally {
      entry.dispatcher.close();
      this.accounts.delete(accountId);
      this.accountTokens.delete(accountId);
    }
    this.logger.info({ accountId, source: entry.source }, "account logged out");
    if (failure !== null) throw failure;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.telegramLogin.shutdown();
    this.discordLogin.shutdown();
    this.discordQr.shutdown();
    const entries = [...this.accounts.values()];
    this.accounts.clear();
    this.accountTokens.clear();
    await Promise.all(
      entries.map(async (entry) => {
        entry.running = false;
        try {
          await entry.session.stop();
        } catch (error) {
          this.logger.debug(
            { accountId: entry.accountId, error: safeErrorMessage(error) },
            "error stopping account during shutdown",
          );
        } finally {
          entry.dispatcher.close();
        }
      }),
    );
  }

  /**
   * Accept the shared bridge token or (when the server minted one) this
   * account's token. Constant-time comparison is used for every candidate.
   */
  authorize(accountId: string | undefined, provided: string | undefined): boolean {
    if (verifyBridgeToken(provided, this.config.bridgeToken)) return true;
    if (accountId === undefined) return false;
    const accountToken = this.accountTokens.get(accountId);
    return accountToken !== undefined && verifyBridgeToken(provided, accountToken);
  }

  private requireActive(accountId: string): AccountEntry {
    const entry = this.accounts.get(accountId);
    if (entry === undefined || !entry.running) {
      throw new NotFoundError("account is not active");
    }
    return entry;
  }

  /** Drop every pending sign-in challenge held for an account. */
  private async clearLogins(accountId: string): Promise<void> {
    await this.telegramLogin.clear(accountId);
    this.discordLogin.clear(accountId);
    this.discordQr.clear(accountId);
  }

  private closeEntry(entry: AccountEntry): void {
    entry.running = false;
    entry.dispatcher.close();
    void entry.session.stop().catch(() => undefined);
  }
}

/**
 * A Discord bot token is an application credential; the human sign-in flows
 * would silently replace it with a user session, so they refuse it instead.
 */
function assertHumanDiscordAccount(credentials: Record<string, unknown>): void {
  const botToken = credentials["bot_token"];
  if (typeof botToken === "string" && botToken.trim() !== "") {
    throw new LoginNotSupportedError(
      "a Discord bot account cannot sign in as a person",
    );
  }
}

/**
 * Best-effort source detection for login bodies that omit `source` (the
 * server always sends it). Telegram user credentials and the Discord
 * username/password pair are the only interactive sets the bridge understands.
 */
function inferLoginSource(credentials: Record<string, unknown>): Source | null {
  const mode = credentials["mode"];
  const userMode = mode === undefined || mode === null || mode === "user";
  const hasTelegramFields =
    typeof credentials["phone"] === "string" &&
    typeof credentials["api_hash"] === "string" &&
    (typeof credentials["api_id"] === "number" || typeof credentials["api_id"] === "string");
  if (hasTelegramFields && userMode) {
    return "telegram";
  }
  if (
    userMode &&
    typeof credentials["username"] === "string" &&
    typeof credentials["password"] === "string"
  ) {
    return "discord";
  }
  return null;
}

/**
 * Structural equality for credential blobs. Key order is irrelevant: the
 * server re-serializes encrypted credentials, so `JSON.stringify` alone would
 * report a spurious change after a restart. A changed blob means the account
 * must be rebuilt (for example after an interactive login added `session`).
 */
function credentialsEqual(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
