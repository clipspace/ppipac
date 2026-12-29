import { createHmac, timingSafeEqual } from "node:crypto";

import type { MetaConfig } from "../config.js";
import { timingSafeStringEqual } from "../auth.js";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
  UnsupportedCapabilityError,
  UnsupportedSourceError,
  safeErrorMessage,
} from "../errors.js";
import {
  EventDispatcher,
  createEventEnvelope,
  type LoggerLike,
} from "../events.js";
import { HttpServerClient, type ServerClient } from "../server-client.js";
import type {
  BridgeEventPayload,
  Capabilities,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  InstagramFeedPage,
  InstagramCommentRepliesPage,
  InstagramCommentRequest,
  InstagramCommentResult,
  InstagramCommentsPage,
  InstagramMediaLikeResult,
  InstagramMediaSaveResult,
  InstagramReelItem,
  InstagramReelsPage,
  InstagramStoriesPage,
  InstagramStoryTrayItem,
  LeaveRequest,
  MetaCredentials,
  MetaSource,
  MetaStatus,
  MuteRequest,
  MuteResult,
  PollActionResult,
  PollCloseRequest,
  ReactRequest,
  ReadRequest,
  SendRequest,
  SendResult,
  StartRequest,
  TypingRequest,
  VoteRequest,
} from "../types.js";
import { normalizeWebhookPayload } from "../meta/normalize.js";
import type { MetaAdapter, MetaSession } from "../meta/session.js";
import { FacebookMessengerAdapter } from "../meta/facebook.js";
import { InstagramMessagingAdapter } from "../meta/instagram.js";
import { MockMetaAdapter } from "../meta/mock.js";
import { InstagramUserAdapter } from "../instagram-user/session.js";
import { InstagramLoginManager } from "../instagram-user/login.js";
import type { InstagramClientFactory } from "../instagram-user/client.js";
import { FileInstagramStateStore } from "../instagram-user/state.js";
import {
  LoginNotSupportedError,
  type LoginInput,
  type LoginResult,
} from "../login.js";
import { SendIdempotency } from "../send-idempotency.js";

export interface MetaSessionManagerOptions {
  config: MetaConfig;
  logger: LoggerLike;
  server?: ServerClient;
  adapters?: Partial<Record<MetaSource, MetaAdapter>>;
  /** Adapter used for `mode: "user"` accounts; defaults to the Instagram one. */
  userAdapters?: Partial<Record<MetaSource, MetaAdapter>>;
  /** Injectable private-API client factory for sign-in and session tests. */
  instagramClientFactory?: InstagramClientFactory;
  /** Clock/TTL overrides for outbound send idempotency tests. */
  sendIdempotencyOptions?: {
    ttlMs?: number;
    maxEntries?: number;
    now?: () => number;
  };
}

interface SessionEntry {
  readonly accountId: string;
  readonly source: MetaSource;
  readonly userId: string;
  eventUrl: string;
  internalBaseUrl: string;
  readonly session: MetaSession;
  readonly dispatcher: EventDispatcher;
  readonly sendIdempotency: SendIdempotency;
  remoteIds: string[];
}

interface EntryRef {
  current: SessionEntry | null;
}

function credentialsEqual(
  left: MetaCredentials,
  right: MetaCredentials,
): boolean {
  // Tokens stay in memory; this comparison is never logged.
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * A running Instagram session may have rotated its serialized cookie state
 * since the server last persisted it. Starting the same account with an older
 * stored blob must not tear down the healthy session and resurrect old
 * cookies; the bridge keeps pushing its latest state to the server.
 */
function credentialsEqualIgnoringSession(
  left: MetaCredentials,
  right: MetaCredentials,
): boolean {
  return (
    JSON.stringify({ ...left, session: null, credentials_version: 0 }) ===
    JSON.stringify({ ...right, session: null, credentials_version: 0 })
  );
}

export function disconnectedStatus(
  source: MetaSource | null,
  capabilities: Capabilities | null = null,
): MetaStatus {
  return {
    state: "disconnected",
    connected: false,
    source,
    remote_account_id: null,
    display_name: null,
    last_error: null,
    capabilities,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Owns one Meta session per ppipac account. Credentials only live in memory
 * for the lifetime of the started session and are never written to disk.
 */
export class MetaSessionManager {
  private readonly config: MetaConfig;
  private readonly logger: LoggerLike;
  private readonly server: ServerClient;
  private readonly adapters: Record<MetaSource, MetaAdapter>;
  private readonly userAdapters: Partial<Record<MetaSource, MetaAdapter>>;
  private readonly instagramLogin: InstagramLoginManager;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly remoteIndex = new Map<string, string>();
  private readonly sendIdempotencyOptions: {
    ttlMs?: number;
    maxEntries?: number;
    now?: () => number;
  };
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | null = null;

  constructor(options: MetaSessionManagerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.sendIdempotencyOptions = options.sendIdempotencyOptions ?? {};
    this.server =
      options.server ??
      new HttpServerClient({
        token: options.config.bridgeToken,
        timeoutMs: options.config.serverRequestTimeoutMs,
      });

    const mock = options.config.mockBridges;
    this.adapters = {
      facebook:
        options.adapters?.facebook ??
        (mock
          ? new MockMetaAdapter("facebook")
          : new FacebookMessengerAdapter()),
      instagram:
        options.adapters?.instagram ??
        (mock
          ? new MockMetaAdapter("instagram")
          : new InstagramMessagingAdapter()),
    };
    const instagramStateStore =
      this.config.stateDir === ""
        ? undefined
        : new FileInstagramStateStore(this.config.stateDir);
    this.userAdapters = {
      instagram:
        options.userAdapters?.instagram ??
        (mock
          ? new MockMetaAdapter("instagram")
          : new InstagramUserAdapter({
              ...(options.instagramClientFactory === undefined
                ? {}
                : { clientFactory: options.instagramClientFactory }),
              ...(instagramStateStore === undefined
                ? {}
                : { stateStore: instagramStateStore }),
            })),
    };
    this.instagramLogin = new InstagramLoginManager({
      logger: this.logger,
      requestTimeoutMs: this.config.instagramRequestTimeoutMs,
      ...(options.instagramClientFactory === undefined
        ? {}
        : { clientFactory: options.instagramClientFactory }),
    });
  }

  private adapterFor(source: MetaSource, mode: MetaCredentials["mode"]): MetaAdapter {
    if (mode === "user") {
      const adapter = this.userAdapters[source];
      if (adapter !== undefined) return adapter;
      throw new LoginNotSupportedError(
        `${source} has no user-session adapter in this build`,
      );
    }
    return this.adapters[source];
  }

  async start(
    accountId: string,
    request: StartRequest,
  ): Promise<MetaStatus> {
    if (this.shuttingDown) {
      throw new NotFoundError("bridge is shutting down");
    }

    // Validate the owner id before touching an existing session, so a bad
    // start can neither leave a dispatcher behind nor reuse a stale one.
    const userId = request.user_id;
    if (userId === undefined || userId === null || userId === "") {
      throw new BadRequestError("start request is missing user_id");
    }

    const existing = this.sessions.get(accountId);
    if (existing !== undefined) {
      const status = existing.session.status();
      const currentCredentials = existing.session.credentials();
      const sameCredentials = credentialsEqual(
        currentCredentials,
        request.credentials,
      );
      const sameUserSessionIdentity =
        existing.source === "instagram" &&
        currentCredentials.mode === "user" &&
        request.credentials.mode === "user" &&
        currentCredentials.session !== null &&
        request.credentials.session !== null &&
        credentialsEqualIgnoringSession(currentCredentials, request.credentials);
      // A connected session may have pushed a fresher rotated-session blob to
      // the server (higher version) or the server may still be sending the
      // version we started from. Neither should tear down a healthy session.
      // Only a genuinely newer login (higher credentials generation) confirms
      // a deliberate re-login and must replace the old session.
      const incomingIsNewerLogin =
        request.credentials.credentials_version >
        currentCredentials.credentials_version;
      if (
        status.state === "connected" &&
        existing.source === request.source &&
        existing.internalBaseUrl === request.internal_base_url &&
        (sameCredentials ||
          (sameUserSessionIdentity && !incomingIsNewerLogin))
      ) {
        existing.eventUrl = request.event_url;
        return status;
      }
      // Replacing a session is an internal restart, not a user disconnect.
      await this.detach(existing, true, false);
    }

    const adapter = this.adapterFor(request.source, request.credentials.mode);
    if (adapter === undefined) {
      throw new BadRequestError(`unsupported Meta source: ${request.source}`);
    }

    const dispatcher = new EventDispatcher({
      token: this.config.bridgeToken,
      retryAttempts: this.config.eventRetryAttempts,
      concurrency: this.config.eventConcurrency,
      queueLimit: this.config.eventQueueLimit,
      requestTimeoutMs: this.config.eventRequestTimeoutMs,
      logger: this.logger,
    });

    const entryRef: EntryRef = { current: null };
    const session = adapter.createSession({
      accountId,
      userId,
      source: request.source,
      eventUrl: request.event_url,
      internalBaseUrl: request.internal_base_url,
      credentials: request.credentials,
      config: this.config,
      logger: this.logger,
      server: this.server,
      callbacks: {
        onEvent: (event) => this.handleAdapterEvent(entryRef, event),
        onStatus: () => {
          // `status()` is authoritative; the manager indexes after start.
        },
      },
    });

    const entry: SessionEntry = {
      accountId,
      source: request.source,
      userId,
      eventUrl: request.event_url,
      internalBaseUrl: request.internal_base_url,
      session,
      dispatcher,
      sendIdempotency: new SendIdempotency(this.sendIdempotencyOptions),
      remoteIds: [],
    };
    entryRef.current = entry;
    this.sessions.set(accountId, entry);

    try {
      await session.start();
    } catch (error) {
      await this.detach(entry, true, false);
      throw error;
    }

    try {
      this.indexEntry(entry);
    } catch (error) {
      await this.detach(entry, true, false);
      throw error;
    }
    this.logger.info(
      {
        accountId,
        source: request.source,
        adapter: adapter.name,
        state: session.status().state,
      },
      "Meta account session start requested",
    );
    return session.status();
  }

  async stop(accountId: string): Promise<MetaStatus> {
    const entry = this.sessions.get(accountId);
    if (entry === undefined) return disconnectedStatus(null);
    const status = await this.detach(entry, true);
    this.logger.info({ accountId }, "Meta account session stopped");
    return status;
  }

  async logout(accountId: string): Promise<MetaStatus> {
    this.instagramLogin.clear(accountId);
    const entry = this.sessions.get(accountId);
    if (entry === undefined) return disconnectedStatus(null);

    let failure: unknown = null;
    try {
      await entry.session.logout();
    } catch (error) {
      failure = error;
    }
    const status = await this.detach(entry, false);
    this.logger.info({ accountId }, "Meta account logged out");
    if (failure !== null) throw failure;
    return status;
  }

  status(accountId: string): MetaStatus {
    const entry = this.sessions.get(accountId);
    return entry === undefined
      ? disconnectedStatus(null)
      : entry.session.status();
  }

  async send(accountId: string, request: SendRequest): Promise<SendResult> {
    const entry = this.requireEntry(accountId);
    return entry.sendIdempotency.run(
      request.remote_id,
      request.client_id,
      () => entry.session.send(request),
    );
  }

  async edit(accountId: string, request: EditRequest): Promise<void> {
    await this.requireEntry(accountId).session.edit(request);
  }

  async delete(accountId: string, request: DeleteRequest): Promise<void> {
    await this.requireEntry(accountId).session.delete(request);
  }

  async leave(accountId: string, request: LeaveRequest): Promise<void> {
    await this.requireEntry(accountId).session.leave(request);
  }

  async read(accountId: string, request: ReadRequest): Promise<void> {
    await this.requireEntry(accountId).session.read(request);
  }

  async typing(accountId: string, request: TypingRequest): Promise<void> {
    await this.requireEntry(accountId).session.typing(request);
  }

  async mute(accountId: string, request: MuteRequest): Promise<MuteResult> {
    return this.requireEntry(accountId).session.mute(request);
  }

  async react(accountId: string, request: ReactRequest): Promise<void> {
    await this.requireEntry(accountId).session.react(request);
  }

  async vote(
    accountId: string,
    request: VoteRequest,
  ): Promise<PollActionResult> {
    return this.requireEntry(accountId).session.vote(request);
  }

  async closePoll(
    accountId: string,
    request: PollCloseRequest,
  ): Promise<PollActionResult> {
    return this.requireEntry(accountId).session.closePoll(request);
  }

  async fullProfilePicture(
    accountId: string,
    remoteId: string,
  ): Promise<string | null> {
    const { session } = this.requireEntry(accountId);
    return session.fullProfilePicture === undefined
      ? session.profilePicture(remoteId)
      : session.fullProfilePicture(remoteId);
  }

  async profilePicture(
    accountId: string,
    remoteId: string,
  ): Promise<string | null> {
    return this.requireEntry(accountId).session.profilePicture(remoteId);
  }

  async searchDirectory(
    accountId: string,
    query: string,
    limit: number,
  ): Promise<DirectoryContact[]> {
    return this.requireEntry(accountId).session.searchDirectory(query, limit);
  }

  async resolveDirectChat(
    accountId: string,
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    return this.requireEntry(accountId).session.resolveDirectChat(request);
  }

  async instagramFeed(
    accountId: string,
    cursor: string | null,
  ): Promise<InstagramFeedPage> {
    const entry = this.requireBrowseEntry(accountId);
    return entry.session.instagramFeed!(cursor);
  }

  async instagramReels(
    accountId: string,
    cursor: string | null,
  ): Promise<InstagramReelsPage> {
    const entry = this.requireBrowseEntry(accountId);
    return entry.session.instagramReels!(cursor);
  }

  async instagramMedia(
    accountId: string,
    shortcode: string,
  ): Promise<InstagramReelItem> {
    const entry = this.requireBrowseEntry(accountId);
    return entry.session.instagramMedia!(shortcode);
  }

  async instagramStories(accountId: string): Promise<InstagramStoriesPage> {
    const entry = this.requireBrowseEntry(accountId);
    return entry.session.instagramStories!();
  }

  async instagramUserStory(
    accountId: string,
    userPk: string,
  ): Promise<InstagramStoryTrayItem | null> {
    const entry = this.requireBrowseEntry(accountId);
    return entry.session.instagramUserStory!(userPk);
  }

  async likeInstagramMedia(
    accountId: string,
    mediaIdOrPk: string,
    liked: boolean,
  ): Promise<InstagramMediaLikeResult> {
    const entry = this.requireInstagramMediaActionEntry(accountId);
    return entry.session.likeMedia!(mediaIdOrPk, liked);
  }

  async saveInstagramMedia(
    accountId: string,
    mediaIdOrPk: string,
    saved: boolean,
  ): Promise<InstagramMediaSaveResult> {
    const entry = this.requireInstagramMediaActionEntry(accountId);
    return entry.session.saveMedia!(mediaIdOrPk, saved);
  }

  async instagramComments(
    accountId: string,
    mediaIdOrPk: string,
    cursor: string | null,
  ): Promise<InstagramCommentsPage> {
    return this.instagramAction(accountId, "mediaComments")(mediaIdOrPk, cursor);
  }

  async instagramCommentReplies(
    accountId: string,
    mediaIdOrPk: string,
    commentId: string,
    cursor: string | null,
  ): Promise<InstagramCommentRepliesPage> {
    return this.instagramAction(accountId, "mediaCommentReplies")(
      mediaIdOrPk,
      commentId,
      cursor,
    );
  }

  async postInstagramComment(
    accountId: string,
    request: InstagramCommentRequest,
  ): Promise<InstagramCommentResult> {
    return this.instagramAction(accountId, "postMediaComment")(request);
  }

  async markInstagramReelsSeen(
    accountId: string,
    mediaIds: string[],
  ): Promise<void> {
    return this.instagramAction(accountId, "markReelsSeen")(mediaIds);
  }

  /** A bound optional media action, or the same errors as like/save. */
  private instagramAction<
    K extends
      | "mediaComments"
      | "mediaCommentReplies"
      | "postMediaComment"
      | "markReelsSeen",
  >(accountId: string, name: K): NonNullable<MetaSession[K]> {
    const { session } = this.requireInstagramMediaActionEntry(accountId);
    const action = (session as MetaSession)[name];
    if (typeof action !== "function") {
      throw new UnsupportedSourceError(
        "Instagram feed actions require a personal Instagram session.",
      );
    }
    return action.bind(session) as NonNullable<MetaSession[K]>;
  }

  private requireInstagramMediaActionEntry(accountId: string): SessionEntry & {
    session: MetaSession & {
      likeMedia: NonNullable<MetaSession["likeMedia"]>;
      saveMedia: NonNullable<MetaSession["saveMedia"]>;
    };
  } {
    const entry = this.sessions.get(accountId);
    if (entry === undefined) {
      throw new UnauthorizedError(
        "Instagram account is not connected. Sign in again to browse.",
      );
    }
    if (
      entry.source !== "instagram" ||
      typeof entry.session.likeMedia !== "function" ||
      typeof entry.session.saveMedia !== "function"
    ) {
      throw new UnsupportedSourceError(
        "Instagram feed actions require a personal Instagram session.",
      );
    }
    return entry as SessionEntry & {
      session: MetaSession & {
        likeMedia: NonNullable<MetaSession["likeMedia"]>;
        saveMedia: NonNullable<MetaSession["saveMedia"]>;
      };
    };
  }

  private requireBrowseEntry(accountId: string): SessionEntry & {
    session: MetaSession & {
      instagramFeed: NonNullable<MetaSession["instagramFeed"]>;
      instagramReels: NonNullable<MetaSession["instagramReels"]>;
      instagramMedia: NonNullable<MetaSession["instagramMedia"]>;
      instagramStories: NonNullable<MetaSession["instagramStories"]>;
      instagramUserStory: NonNullable<MetaSession["instagramUserStory"]>;
    };
  } {
    const entry = this.sessions.get(accountId);
    if (entry === undefined) {
      throw new UnauthorizedError(
        "Instagram account is not connected. Sign in again to browse.",
      );
    }
    if (
      entry.source !== "instagram" ||
      typeof entry.session.instagramFeed !== "function" ||
      typeof entry.session.instagramReels !== "function" ||
      typeof entry.session.instagramMedia !== "function" ||
      typeof entry.session.instagramStories !== "function" ||
      typeof entry.session.instagramUserStory !== "function"
    ) {
      throw new UnsupportedCapabilityError(
        "Instagram browsing requires a personal Instagram session.",
      );
    }
    return entry as SessionEntry & {
      session: MetaSession & {
        instagramFeed: NonNullable<MetaSession["instagramFeed"]>;
        instagramReels: NonNullable<MetaSession["instagramReels"]>;
        instagramMedia: NonNullable<MetaSession["instagramMedia"]>;
        instagramStories: NonNullable<MetaSession["instagramStories"]>;
        instagramUserStory: NonNullable<MetaSession["instagramUserStory"]>;
      };
    };
  }

  /**
   * Interactive sign-in. Instagram user sessions expose a username/password
   * conversation (with 2FA); Graph accounts and Facebook do not.
   */
  async loginStart(
    accountId: string,
    credentials: Record<string, unknown>,
    source: MetaSource,
  ): Promise<LoginResult> {
    this.requireUserLogin(source, credentials);
    return this.instagramLogin.start(accountId, credentials);
  }

  async loginVerify(
    accountId: string,
    credentials: Record<string, unknown>,
    input: LoginInput,
    source: MetaSource,
  ): Promise<LoginResult> {
    this.requireUserLogin(source, credentials);
    return this.instagramLogin.verify(accountId, credentials, input);
  }

  private requireUserLogin(
    source: MetaSource,
    credentials: Record<string, unknown>,
  ): void {
    if (source !== "instagram") throw new LoginNotSupportedError();
    if (credentials["mode"] !== "user") {
      throw new LoginNotSupportedError("interactive login requires user mode");
    }
  }

  verifyWebhookToken(token: string | undefined): boolean {
    if (token === undefined || token === "") return false;
    for (const entry of this.sessions.values()) {
      const expected = entry.session.credentials().verify_token;
      if (timingSafeStringEqual(token, expected)) return true;
    }
    return false;
  }

  /**
   * Verify `X-Hub-Signature-256` over the exact raw body and return the account
   * ids whose app secret produced the signature. The caller MUST route only to
   * accounts in this set: a valid signature for tenant A's app must never be
   * accepted for a payload that claims tenant B's page/IG id.
   */
  verifySignature(
    rawBody: Buffer,
    header: string | undefined,
  ): Set<string> {
    const signed = new Set<string>();
    if (header === undefined || rawBody.length === 0) return signed;
    const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
    if (match === null) return signed;
    const providedHex = match[1];
    if (providedHex === undefined) return signed;
    const provided = Buffer.from(providedHex, "hex");
    if (provided.length !== 32) return signed;

    for (const entry of this.sessions.values()) {
      const secret = entry.session.credentials().app_secret;
      if (secret === "") continue;
      const expected = createHmac("sha256", secret)
        .update(rawBody)
        .digest();
      if (timingSafeEqual(provided, expected)) {
        signed.add(entry.accountId);
      }
    }
    return signed;
  }

  async handleWebhook(
    payload: unknown,
    signedAccountIds: ReadonlySet<string>,
  ): Promise<{
    processed: number;
    ignored: number;
  }> {
    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new BadRequestError("webhook payload must be an object");
    }
    const object = (payload as Record<string, unknown>)["object"];
    let source: MetaSource;
    if (object === "page") {
      source = "facebook";
    } else if (object === "instagram") {
      source = "instagram";
    } else {
      throw new BadRequestError("unsupported Meta webhook object");
    }

    const entries = normalizeWebhookPayload(payload, source);
    let processed = 0;
    let ignored = 0;

    for (const normalized of entries) {
      const accountId = this.remoteIndex.get(
        `${source}:${normalized.remote_id}`,
      );
      if (accountId === undefined) {
        ignored += 1;
        continue;
      }
      const entry = this.sessions.get(accountId);
      if (entry === undefined || !signedAccountIds.has(accountId)) {
        // Never trust the payload's claimed page/IG id on its own.
        ignored += 1;
        continue;
      }
      try {
        await entry.session.handleWebhookEntry(normalized);
        processed += 1;
      } catch (error) {
        this.logger.warn(
          {
            accountId,
            source,
            error: safeErrorMessage(error),
          },
          "failed to process Meta webhook entry",
        );
        ignored += 1;
      }
    }

    return { processed, ignored };
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.instagramLogin.shutdown();
    if (this.shutdownPromise !== null) return this.shutdownPromise;
    this.shutdownPromise = (async () => {
      const entries = [...this.sessions.values()];
      this.sessions.clear();
      this.remoteIndex.clear();
      await Promise.all(
        entries.map(async (entry) => {
          // Close the event listener first so even a stray status event from
          // stop() cannot be POSTed, and abort any in-flight delivery.
          entry.dispatcher.close({ abortInFlight: true });
          try {
            await entry.session.stop({ reportConnection: false });
          } catch (error) {
            this.logger.debug(
              { accountId: entry.accountId, error: safeErrorMessage(error) },
              "error while stopping Meta session during shutdown",
            );
          }
        }),
      );
    })();
    return this.shutdownPromise;
  }

  private requireEntry(accountId: string): SessionEntry {
    const entry = this.sessions.get(accountId);
    if (entry === undefined) {
      throw new NotFoundError("Meta account session is not active");
    }
    return entry;
  }

  private handleAdapterEvent(
    entryRef: EntryRef,
    event: BridgeEventPayload,
  ): void {
    const entry = entryRef.current;
    if (entry === undefined || entry === null) return;
    const envelope = createEventEnvelope(
      entry.accountId,
      entry.userId,
      entry.source,
      event.type,
      event.data as never,
    );
    entry.dispatcher.enqueue(entry.eventUrl, envelope);
  }

  private indexEntry(entry: SessionEntry): void {
    this.unindexEntry(entry);
    const credentials = entry.session.credentials();
    // User sessions are authenticated by their own account, not by a Page/IG
    // id that Meta routes webhooks to.
    if (credentials.mode === "user") {
      entry.remoteIds = [];
      return;
    }
    // Exactly one account may own a page/IG id. Do not silently shadow an
    // existing account with the same id.
    const ids =
      entry.source === "facebook"
        ? [credentials.page_id]
        : [credentials.ig_user_id];
    const keys: string[] = [];
    for (const id of ids) {
      if (id === null || id === "") continue;
      const key = `${entry.source}:${id}`;
      const existing = this.remoteIndex.get(key);
      if (existing !== undefined && existing !== entry.accountId) {
        throw new BadRequestError(
          "this Page/Instagram id is already connected to another account",
        );
      }
      keys.push(key);
    }
    for (const key of keys) {
      this.remoteIndex.set(key, entry.accountId);
    }
    entry.remoteIds = keys.map((key) => key.slice(entry.source.length + 1));
  }

  private unindexEntry(entry: SessionEntry): void {
    for (const id of entry.remoteIds) {
      const key = `${entry.source}:${id}`;
      if (this.remoteIndex.get(key) === entry.accountId) {
        this.remoteIndex.delete(key);
      }
    }
    entry.remoteIds = [];
  }

  private async detach(
    entry: SessionEntry,
    stopSession: boolean,
    reportConnection = true,
  ): Promise<MetaStatus> {
    const status = stopSession
      ? await this.stopSession(entry, reportConnection)
      : entry.session.status();
    this.unindexEntry(entry);
    entry.dispatcher.close();
    if (this.sessions.get(entry.accountId) === entry) {
      this.sessions.delete(entry.accountId);
    }
    return status;
  }

  private async stopSession(
    entry: SessionEntry,
    reportConnection: boolean,
  ): Promise<MetaStatus> {
    try {
      await entry.session.stop({ reportConnection });
    } catch (error) {
      this.logger.debug(
        { accountId: entry.accountId, error: safeErrorMessage(error) },
        "error while stopping Meta session",
      );
    }
    return entry.session.status();
  }
}
