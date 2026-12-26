import type { SnapchatBridgeConfig } from "../config.js";
import { verifyBridgeToken } from "../auth.js";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
  safeErrorMessage,
} from "../errors.js";
import {
  EventDispatcher,
  createEventEnvelope,
  type LoggerLike,
} from "../events.js";
import { HttpMediaClient, type MediaClient } from "../media.js";
import {
  loginStartResult,
  verifySnapchatLogin,
  type LoginResult,
  type VerifyLoginOptions,
  type VerifyLoginOutcome,
} from "../login.js";
import type {
  AccountStatus,
  BridgeEventDataMap,
  BridgeEventType,
  DirectChatRequest,
  DirectChatResponse,
  DirectorySearchRequest,
  DirectorySearchResponse,
  ReadRequest,
  SendRequest,
  SendResult,
  SnapchatCredentials,
  StartAccountRequest,
  TypingRequest,
} from "../types.js";
import { SNAPCHAT_CAPABILITIES } from "../types.js";
import {
  originOf,
  parseAllowedOrigins,
  requireAllowedServerUrl,
  type ServerUrlPolicy,
} from "../url-policy.js";
import type { BrowserDriver } from "../snapchat/browser.js";
import { PlaywrightBrowserDriver } from "../snapchat/chromium.js";
import {
  SnapchatWebSession,
  disconnectedStatus,
  type SessionEmit,
  type SnapchatSession,
} from "../snapchat/session.js";

export interface SessionFactoryOptions {
  accountId: string;
  userId: string;
  eventUrl: string;
  internalBaseUrl: string;
  credentials: SnapchatCredentials;
  config: SnapchatBridgeConfig;
  logger: LoggerLike;
  media: MediaClient;
  driver: BrowserDriver;
  emit: SessionEmit;
}

export type SnapchatSessionFactory = (
  options: SessionFactoryOptions,
) => SnapchatSession;

export interface SnapchatSessionManagerOptions {
  config: SnapchatBridgeConfig;
  logger: LoggerLike;
  media?: MediaClient;
  driver?: BrowserDriver;
  sessionFactory?: SnapchatSessionFactory;
  loginVerifier?: (options: VerifyLoginOptions) => Promise<VerifyLoginOutcome>;
}

interface AccountEntry {
  readonly accountId: string;
  readonly userId: string;
  readonly eventUrl: string;
  readonly internalBaseUrl: string;
  readonly credentials: SnapchatCredentials;
  readonly session: SnapchatSession;
  readonly dispatcher: EventDispatcher;
  readonly token: string;
}

interface EntryRef {
  current: AccountEntry | null;
}

function credentialsEqual(left: SnapchatCredentials, right: SnapchatCredentials): boolean {
  // Credentials stay in memory; this comparison is never logged.
  return canonicalJson(left) === canonicalJson(right);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0),
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Owns one headless Chromium page per Snapchat account. Credentials arrive
 * only in the start request, live only in memory, and are never written to
 * disk or logged. Start/stop/logout are serialized per account.
 */
export class SnapchatSessionManager {
  private readonly config: SnapchatBridgeConfig;
  private readonly logger: LoggerLike;
  private readonly media: MediaClient;
  private readonly driver: BrowserDriver;
  private readonly sessionFactory: SnapchatSessionFactory;
  private readonly loginVerifier: (options: VerifyLoginOptions) => Promise<VerifyLoginOutcome>;
  private readonly urlPolicy: ServerUrlPolicy;
  private readonly accounts = new Map<string, AccountEntry>();
  /** Accounts created before browser sign-in: no cookies yet, no browser. */
  private readonly pendingLogin = new Map<string, AccountStatus>();
  private readonly accountTokens = new Map<string, string>();
  private readonly locks = new Map<string, Promise<void>>();
  private readonly loginLocks = new Map<string, Promise<void>>();
  private loginActive = 0;
  private readonly loginWaiters: Array<() => void> = [];
  private shuttingDown = false;

  constructor(options: SnapchatSessionManagerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.media =
      options.media ??
      new HttpMediaClient({
        token: options.config.bridgeToken,
        timeoutMs: options.config.serverRequestTimeoutMs,
        maxBytes: options.config.maxMediaBytes,
      });
    this.driver =
      options.driver ??
      new PlaywrightBrowserDriver(options.config.chromiumExecutablePath);
    this.loginVerifier = options.loginVerifier ?? verifySnapchatLogin;
    this.sessionFactory =
      options.sessionFactory ??
      ((sessionOptions) =>
        new SnapchatWebSession({
          accountId: sessionOptions.accountId,
          internalBaseUrl: sessionOptions.internalBaseUrl,
          credentials: sessionOptions.credentials,
          config: sessionOptions.config,
          logger: sessionOptions.logger,
          media: sessionOptions.media,
          driver: sessionOptions.driver,
          emit: sessionOptions.emit,
        }));
    this.urlPolicy = {
      allowedOrigins: parseAllowedOrigins(options.config.allowedOrigins),
      allowLoopback: options.config.allowLoopbackServerUrls,
    };
  }

  /** Accept the shared bridge token or the per-account token minted by the server. */
  authorize(accountId: string | undefined, provided: string | undefined): boolean {
    if (verifyBridgeToken(provided, this.config.bridgeToken)) return true;
    if (accountId === undefined) return false;
    const token = this.accountTokens.get(accountId);
    return token !== undefined && verifyBridgeToken(provided, token);
  }

  async start(
    accountId: string,
    request: StartAccountRequest,
    authToken?: string,
  ): Promise<AccountStatus> {
    return this.withLock(accountId, () =>
      this.startLocked(accountId, request, authToken),
    );
  }

  private async startLocked(
    accountId: string,
    request: StartAccountRequest,
    authToken?: string,
  ): Promise<AccountStatus> {
    if (this.shuttingDown) {
      throw new NotFoundError("bridge is shutting down");
    }
    const userId = request.user_id;
    if (userId === undefined || userId === "") {
      throw new BadRequestError("start request is missing user_id");
    }
    const eventUrl = requireAllowedServerUrl(request.event_url, this.urlPolicy);
    const internalBaseUrl = requireAllowedServerUrl(
      request.internal_base_url,
      this.urlPolicy,
    );
    if (request.source !== "snapchat") {
      throw new BadRequestError("source must be snapchat");
    }
    const sharedAuth =
      authToken === undefined ||
      verifyBridgeToken(authToken, this.config.bridgeToken);
    let token: string;
    if (sharedAuth) {
      token = request.account_token ?? this.config.bridgeToken;
    } else {
      // An account-token caller must never cause the shared bridge token to
      // be attached to outbound requests. It can only keep its own token.
      if (
        request.account_token !== undefined &&
        request.account_token !== authToken
      ) {
        throw new UnauthorizedError(
          "an account token cannot change this account's token",
        );
      }
      token = authToken ?? "";
    }

    const existing = this.accounts.get(accountId);
    if (existing !== undefined) {
      const status = existing.session.status();
      const sameToken = existing.token === token;
      const sameCredentials = credentialsEqual(
        existing.credentials,
        request.credentials,
      );
      if (sameToken && sameCredentials && status.state === "connected") {
        if (originOf(existing.eventUrl) !== originOf(eventUrl)) {
          throw new BadRequestError(
            "cannot change event_url origin for a running account",
          );
        }
        if (originOf(existing.internalBaseUrl) !== originOf(internalBaseUrl)) {
          throw new BadRequestError(
            "cannot change internal_base_url origin for a running account",
          );
        }
        this.logger.info({ accountId }, "Snapchat account start is idempotent");
        return status;
      }
      await this.detach(existing, false);
      if (this.shuttingDown) {
        throw new NotFoundError("bridge is shutting down");
      }
    }

    this.pendingLogin.delete(accountId);
    if (request.credentials.cookies.length === 0) {
      const pending: AccountStatus = {
        account_id: accountId,
        source: "snapchat",
        state: "connecting",
        connected: false,
        remote_account_id: null,
        display_name: null,
        last_error: null,
        capabilities: { ...SNAPCHAT_CAPABILITIES },
        updated_at: new Date().toISOString(),
      };
      this.pendingLogin.set(accountId, pending);
      if (token === this.config.bridgeToken || token === "") {
        this.accountTokens.delete(accountId);
      } else {
        this.accountTokens.set(accountId, token);
      }
      this.logger.info(
        { accountId },
        "Snapchat account has no cookies yet; waiting for browser sign-in",
      );
      return pending;
    }

    const dispatcher = new EventDispatcher({
      token,
      retryAttempts: this.config.eventRetryAttempts,
      concurrency: this.config.eventConcurrency,
      queueLimit: this.config.eventQueueLimit,
      maxBytes: this.config.eventMaxBytes,
      requestTimeoutMs: this.config.eventRequestTimeoutMs,
      logger: this.logger,
    });
    const entryRef: EntryRef = { current: null };
    const emit: SessionEmit = (type, data, options) => {
      const entry = entryRef.current;
      if (entry === null) return false;
      const envelope = createEventEnvelope({
        userId: entry.userId,
        accountId,
        source: "snapchat",
        type: type as BridgeEventType,
        data: data as BridgeEventDataMap[BridgeEventType],
        ...(options?.eventId === undefined ? {} : { eventId: options.eventId }),
        ...(options?.timestamp === undefined ? {} : { timestamp: options.timestamp }),
      });
      return entry.dispatcher.enqueue(entry.eventUrl, envelope);
    };
    const accountMedia =
      token === this.config.bridgeToken
        ? this.media
        : new HttpMediaClient({
            token,
            timeoutMs: this.config.serverRequestTimeoutMs,
            maxBytes: this.config.maxMediaBytes,
          });
    const session = this.sessionFactory({
      accountId,
      userId,
      eventUrl,
      internalBaseUrl,
      credentials: request.credentials,
      config: this.config,
      logger: this.logger,
      media: accountMedia,
      driver: this.driver,
      emit,
    });
    const entry: AccountEntry = {
      accountId,
      userId,
      eventUrl,
      internalBaseUrl,
      credentials: request.credentials,
      session,
      dispatcher,
      token,
    };
    entryRef.current = entry;
    this.accounts.set(accountId, entry);
    if (request.account_token !== undefined) {
      this.accountTokens.set(accountId, request.account_token);
    } else {
      this.accountTokens.delete(accountId);
    }

    try {
      await session.start();
    } catch (error) {
      entryRef.current = null;
      // Let a just-enqueued connection:error event reach the server; the
      // dispatcher request timeout bounds this even when the server is down.
      await dispatcher.drain(500, 2_500);
      dispatcher.close();
      if (this.accounts.get(accountId) === entry) {
        this.accounts.delete(accountId);
      }
      this.accountTokens.delete(accountId);
      try {
        await session.stop({ reportConnection: false });
      } catch {
        // ignore cleanup failure
      }
      this.logger.warn(
        { accountId, error: safeErrorMessage(error) },
        "Snapchat account start failed",
      );
      throw error;
    }
    this.logger.info({ accountId, remoteUserId: session.status().remote_account_id }, "Snapchat account started");
    return session.status();
  }

  async stop(accountId: string): Promise<AccountStatus> {
    return this.withLock(accountId, async () => {
      if (this.pendingLogin.delete(accountId)) {
        this.accountTokens.delete(accountId);
        return disconnectedStatus(accountId);
      }
      const entry = this.accounts.get(accountId);
      if (entry === undefined) return disconnectedStatus(accountId);
      return this.detach(entry, true);
    });
  }

  async logout(accountId: string): Promise<AccountStatus> {
    return this.withLock(accountId, async () => {
      if (this.pendingLogin.delete(accountId)) {
        this.accountTokens.delete(accountId);
        return disconnectedStatus(accountId);
      }
      const entry = this.accounts.get(accountId);
      if (entry === undefined) return disconnectedStatus(accountId);
      let failure: unknown = null;
      try {
        await entry.session.logout();
      } catch (error) {
        failure = error;
      } finally {
        // session.logout() may flush a pending local sent receipt into the
        // dispatcher queue; drain before closing so it is not dropped.
        await entry.dispatcher.drain(500, 2_500);
        entry.dispatcher.close();
        if (this.accounts.get(accountId) === entry) {
          this.accounts.delete(accountId);
        }
        this.accountTokens.delete(accountId);
      }
      this.logger.info({ accountId }, "Snapchat account logged out");
      if (failure !== null) throw failure;
      return entry.session.status();
    });
  }

  status(accountId: string): AccountStatus {
    const entry = this.accounts.get(accountId);
    if (entry !== undefined) return entry.session.status();
    const pending = this.pendingLogin.get(accountId);
    if (pending !== undefined) return pending;
    return disconnectedStatus(accountId);
  }

  async send(accountId: string, request: SendRequest): Promise<SendResult> {
    return this.requireEntry(accountId).session.send(request);
  }

  /** Deliberately a no-op: ppipac never marks Snapchat messages read/viewed. */
  async read(accountId: string, request: ReadRequest): Promise<void> {
    const entry = this.accounts.get(accountId);
    if (entry !== undefined) await entry.session.read(request);
  }

  /** Deliberately a no-op: no Snapchat typing indicator is sent. */
  async typing(accountId: string, request: TypingRequest): Promise<void> {
    const entry = this.accounts.get(accountId);
    if (entry !== undefined) await entry.session.typing(request);
  }

  async directorySearch(
    accountId: string,
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResponse> {
    const contacts = await this.requireEntry(accountId).session.searchDirectory(request);
    return { status: "ok", contacts };
  }

  async directChat(
    accountId: string,
    request: DirectChatRequest,
  ): Promise<DirectChatResponse> {
    const result = await this.requireEntry(accountId).session.resolveDirectChat(request);
    return { status: "ok", chat: result.chat, created: result.created };
  }

  async loginStart(
    _accountId: string,
    _credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    return loginStartResult();
  }

  async loginVerify(
    accountId: string,
    credentials: Record<string, unknown>,
  ): Promise<LoginResult> {
    return this.withLoginLock(accountId, async () => {
      const release = await this.acquireLoginSlot();
      try {
        const outcome = await this.loginVerifier({
          accountId,
          rawCredentials: credentials,
          driver: this.driver,
          config: this.config,
          logger: this.logger,
        });
        return outcome.result;
      } finally {
        release();
      }
    });
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const entries = [...this.accounts.values()];
    this.accounts.clear();
    this.pendingLogin.clear();
    this.accountTokens.clear();
    const pendingLocks = [...this.locks.values(), ...this.loginLocks.values()];
    await Promise.all(
      entries.map(async (entry) => {
        entry.dispatcher.close({ abortInFlight: true });
        try {
          await entry.session.stop({ reportConnection: false });
        } catch (error) {
          this.logger.debug(
            { accountId: entry.accountId, error: safeErrorMessage(error) },
            "error stopping Snapchat session during shutdown",
          );
        }
      }),
    );
    // Wait for in-progress start/stop/login operations to observe shuttingDown
    // instead of dropping their lock state while they are still running.
    await Promise.allSettled(pendingLocks);
    this.locks.clear();
    this.loginLocks.clear();
  }

  private async acquireLoginSlot(): Promise<() => void> {
    const limit = Math.max(1, this.config.snapchatMaxConcurrentLogins);
    if (this.loginActive < limit) {
      this.loginActive += 1;
    } else {
      await new Promise<void>((resolve) => {
        this.loginWaiters.push(resolve);
      });
      // The releasing caller transferred its slot; active count is unchanged.
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.loginWaiters.shift();
      if (next !== undefined) {
        next();
      } else {
        this.loginActive = Math.max(0, this.loginActive - 1);
      }
    };
  }

  private withLoginLock<T>(accountId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.loginLocks.get(accountId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.loginLocks.set(accountId, tail);
    return (async () => {
      await previous;
      try {
        return await task();
      } finally {
        release();
        if (this.loginLocks.get(accountId) === tail) {
          this.loginLocks.delete(accountId);
        }
      }
    })();
  }

  private requireEntry(accountId: string): AccountEntry {
    const entry = this.accounts.get(accountId);
    if (entry === undefined) {
      throw new NotFoundError("Snapchat account is not active");
    }
    return entry;
  }

  private async detach(
    entry: AccountEntry,
    reportConnection: boolean,
  ): Promise<AccountStatus> {
    if (this.accounts.get(entry.accountId) === entry) {
      this.accounts.delete(entry.accountId);
      this.accountTokens.delete(entry.accountId);
    }
    try {
      await entry.session.stop({ reportConnection });
    } catch (error) {
      this.logger.debug(
        { accountId: entry.accountId, error: safeErrorMessage(error) },
        "error stopping Snapchat session",
      );
    } finally {
      await entry.dispatcher.drain(500, 2_500);
      entry.dispatcher.close();
    }
    return entry.session.status();
  }

  private withLock<T>(accountId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(accountId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.locks.set(accountId, tail);
    return (async () => {
      await previous;
      try {
        return await task();
      } finally {
        release();
        if (this.locks.get(accountId) === tail) {
          this.locks.delete(accountId);
        }
      }
    })();
  }
}
