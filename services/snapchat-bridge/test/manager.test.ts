import { describe, expect, it } from "vitest";

import { SnapchatSessionManager } from "../src/accounts/manager.js";
import { parseCredentials } from "../src/cookies.js";
import { BadRequestError, BridgeUnavailableError, NotFoundError } from "../src/errors.js";
import { loginStartResult, type LoginResult, type VerifyLoginOptions } from "../src/login.js";
import type {
  AccountStatus,
  SendRequest,
  StartAccountRequest,
} from "../src/types.js";
import type {
  SessionEmitOptions,
  SnapchatSession,
} from "../src/snapchat/session.js";
import {
  ACCOUNT_ID,
  FakeMediaClient,
  SECOND_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  sampleCredentials,
  startEventCollector,
  testConfig,
  testLogger,
  waitFor,
} from "./helpers.js";

class FakeSession implements SnapchatSession {
  readonly events: string[];
  startCalls = 0;
  stopCalls = 0;
  logoutCalls = 0;
  stopOptions: Array<{ reportConnection?: boolean } | undefined> = [];
  sendRequests: SendRequest[] = [];
  readRequests = 0;
  typingRequests = 0;
  statusValue: AccountStatus;
  startGate: Promise<void> | null = null;
  startFailure: unknown = null;
  emit: ((type: string, data: unknown, options?: SessionEmitOptions) => void) | null =
    null;

  constructor(accountId: string) {
    this.events = [];
    this.statusValue = {
      account_id: accountId,
      source: "snapchat",
      state: "disconnected",
      connected: false,
      remote_account_id: null,
      display_name: null,
      last_error: null,
      capabilities: {
        text: true,
        media: true,
        attachments: true,
        reactions: false,
        replies: true,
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
      },
      updated_at: new Date().toISOString(),
    };
  }

  async start(): Promise<void> {
    this.startCalls += 1;
    this.events.push("start-begin");
    if (this.startGate !== null) await this.startGate;
    if (this.startFailure !== null) throw this.startFailure;
    this.statusValue = {
      ...this.statusValue,
      state: "connected",
      connected: true,
      remote_account_id: "remote-1",
      display_name: "Snap Tester",
    };
    this.events.push("start-end");
    this.emit?.("connection", { state: "connected" });
  }

  async stop(options?: { reportConnection?: boolean }): Promise<void> {
    this.stopCalls += 1;
    this.stopOptions.push(options);
    this.events.push("stop");
    this.statusValue = {
      ...this.statusValue,
      state: "disconnected",
      connected: false,
    };
    if (options?.reportConnection !== false) {
      this.emit?.("connection", { state: "disconnected" });
    }
  }

  async logout(): Promise<void> {
    this.logoutCalls += 1;
    this.events.push("logout");
    this.statusValue = { ...this.statusValue, state: "disconnected", connected: false };
  }

  status(): AccountStatus {
    return this.statusValue;
  }

  async send(request: SendRequest) {
    this.sendRequests.push(request);
    return { remote_message_id: "remote-msg-1", timestamp: new Date().toISOString() };
  }

  async read(): Promise<void> {
    this.readRequests += 1;
  }

  async typing(): Promise<void> {
    this.typingRequests += 1;
  }

  async searchDirectory() {
    return [{ remote_id: "conv-1", title: "Alice", existing_chat: true }];
  }

  async resolveDirectChat() {
    return { chat: { remote_id: "conv-1", title: "Alice" }, created: false };
  }
}

function startRequest(
  overrides: Partial<StartAccountRequest> = {},
): StartAccountRequest {
  return {
    source: "snapchat",
    user_id: USER_ID,
    event_url: "http://127.0.0.1:9/internal/bridge/events",
    internal_base_url: "http://127.0.0.1:9",
    credentials: parseCredentials(sampleCredentials()),
    ...overrides,
  };
}

function makeManager(options: {
  sessions?: FakeSession[];
  config?: ReturnType<typeof testConfig>;
  verifier?: (options: VerifyLoginOptions) => Promise<{ result: LoginResult; credentials: null; remoteUserId: null; displayName: null }>;
} = {}) {
  const sessions: FakeSession[] = options.sessions ?? [];
  const media = new FakeMediaClient();
  const config = options.config ?? testConfig();
  const logger = testLogger();
  const manager = new SnapchatSessionManager({
    config,
    logger,
    media,
    driver: {
      async launch() {
        throw new Error("driver should not be used directly in manager tests");
      },
    },
    sessionFactory: (sessionOptions) => {
      const session = new FakeSession(sessionOptions.accountId);
      session.emit = sessionOptions.emit;
      sessions.push(session);
      return session;
    },
    ...(options.verifier !== undefined
      ? { loginVerifier: options.verifier }
      : {}),
  });
  return { manager, sessions, media, config, logger };
}

describe("SnapchatSessionManager", () => {
  it("starts, returns status, and is idempotent for identical credentials", async () => {
    const { manager, sessions } = makeManager();
    const status = await manager.start(ACCOUNT_ID, startRequest());
    expect(status).toMatchObject({
      account_id: ACCOUNT_ID,
      source: "snapchat",
      state: "connected",
      connected: true,
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.startCalls).toBe(1);
    const again = await manager.start(ACCOUNT_ID, startRequest());
    expect(again.state).toBe("connected");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.startCalls).toBe(1);
    expect(manager.status(ACCOUNT_ID).state).toBe("connected");
    await manager.shutdown();
  });

  it("returns connecting without launching a session for the empty pre-login credential blob", async () => {
    const { manager, sessions } = makeManager();
    const pending = await manager.start(
      ACCOUNT_ID,
      startRequest({
        credentials: {
          cookies: [],
          user_agent: "UA",
          storage_state: null,
        },
      }),
    );
    expect(pending).toMatchObject({
      account_id: ACCOUNT_ID,
      source: "snapchat",
      state: "connecting",
      connected: false,
    });
    expect(sessions).toHaveLength(0);
    expect(manager.status(ACCOUNT_ID).state).toBe("connecting");
    const stopped = await manager.stop(ACCOUNT_ID);
    expect(stopped.state).toBe("disconnected");
    expect(manager.status(ACCOUNT_ID).state).toBe("disconnected");
    await manager.shutdown();
  });

  it("replaces the session when credentials change", async () => {
    const { manager, sessions } = makeManager();
    await manager.start(ACCOUNT_ID, startRequest());
    const changed = startRequest({
      credentials: parseCredentials(
        sampleCredentials({
          cookies: [
            {
              name: "__Host-sc-a-auth-session",
              value: "rotated-session",
              domain: "accounts.snapchat.com",
              path: "/",
              httpOnly: true,
              secure: true,
              sameSite: "Lax",
            },
          ],
        }),
      ),
    });
    await manager.start(ACCOUNT_ID, changed);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]?.stopCalls).toBe(1);
    expect(sessions[0]?.stopOptions[0]).toEqual({ reportConnection: false });
    expect(sessions[1]?.startCalls).toBe(1);
    await manager.shutdown();
  });

  it("rejects start without user_id and disallowed event URLs", async () => {
    const { manager, sessions } = makeManager();
    await expect(
      manager.start(ACCOUNT_ID, startRequest({ user_id: undefined })),
    ).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      manager.start(
        ACCOUNT_ID,
        startRequest({ event_url: "https://attacker.example/events" }),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(sessions).toHaveLength(0);
  });

  it("cleans up when the session throws during start", async () => {
    const sessions: FakeSession[] = [];
    const { manager } = makeManager({ sessions });
    // Intercept session creation via a custom factory wrapper would be easier
    // with a helper that injects startFailure; construct a manager directly.
    const failingManager = new SnapchatSessionManager({
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        session.startFailure = new BridgeUnavailableError("Snapchat Web failed to start");
        sessions.push(session);
        return session;
      },
    });
    await expect(failingManager.start(ACCOUNT_ID, startRequest())).rejects.toBeInstanceOf(
      BridgeUnavailableError,
    );
    expect(failingManager.status(ACCOUNT_ID)).toMatchObject({
      state: "disconnected",
      connected: false,
    });
    expect(sessions[0]?.stopCalls).toBe(1);
    expect(sessions[0]?.stopOptions[0]).toEqual({ reportConnection: false });
    await manager.shutdown();
    await failingManager.shutdown();
  });

  it("serializes concurrent start and stop with a per-account lock", async () => {
    const sessions: FakeSession[] = [];
    let releaseStart!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const manager = new SnapchatSessionManager({
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        session.startGate = gate;
        sessions.push(session);
        return session;
      },
    });
    const starting = manager.start(ACCOUNT_ID, startRequest());
    await waitFor(() => sessions.length === 1 && sessions[0]?.events[0] === "start-begin");
    const stopping = manager.stop(ACCOUNT_ID);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sessions[0]?.events).toEqual(["start-begin"]);
    releaseStart();
    await starting;
    const stopped = await stopping;
    expect(stopped.state).toBe("disconnected");
    expect(sessions[0]?.events).toEqual(["start-begin", "start-end", "stop"]);
    await manager.shutdown();
  });

  it("supports per-account tokens for auth and outbound events, watching headers", async () => {
    const collector = await startEventCollector();
    const manager = new SnapchatSessionManager({
      config: testConfig({ allowedOrigins: ["http://127.0.0.1:9"] }),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        return session;
      },
    });
    try {
      const accountToken = "account-token-12345";
      await manager.start(ACCOUNT_ID, {
        ...startRequest(),
        event_url: collector.url,
        account_token: accountToken,
      });
      await waitFor(() => collector.events.length > 0);
      expect(collector.headers[0]?.["x-bridge-token"]).toBe(accountToken);
      expect(collector.headers[0]?.["authorization"]).toBe(`Bearer ${accountToken}`);
      expect(collector.events[0]).toMatchObject({
        type: "connection",
        user_id: USER_ID,
        account_id: ACCOUNT_ID,
        source: "snapchat",
        data: { state: "connected" },
      });
      expect(manager.authorize(ACCOUNT_ID, accountToken)).toBe(true);
      expect(manager.authorize(SECOND_ACCOUNT_ID, accountToken)).toBe(false);
      expect(manager.authorize(ACCOUNT_ID, TOKEN)).toBe(true);
      expect(manager.authorize(ACCOUNT_ID, "wrong-token")).toBe(false);
      await manager.stop(ACCOUNT_ID);
      expect(manager.authorize(ACCOUNT_ID, accountToken)).toBe(false);
    } finally {
      await manager.shutdown();
      await collector.close();
    }
  });

  it("does not let an account token escalate to the shared token on restart", async () => {
    const collector = await startEventCollector();
    const manager = new SnapchatSessionManager({
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        return session;
      },
    });
    try {
      const accountToken = "account-token-esc-1";
      await manager.start(ACCOUNT_ID, {
        ...startRequest(),
        event_url: collector.url,
        account_token: accountToken,
      });
      await waitFor(() => collector.events.length >= 1);
      expect(collector.headers[0]?.["x-bridge-token"]).toBe(accountToken);

      // Restart with changed credentials, authenticated by the account token
      // and omitting account_token: the outbound token must stay scoped.
      await manager.start(
        ACCOUNT_ID,
        {
          ...startRequest({
            credentials: parseCredentials(
              sampleCredentials({
                cookies: [
                  {
                    name: "__Host-sc-a-auth-session",
                    value: "rotated-token-check",
                    domain: "accounts.snapchat.com",
                    path: "/",
                    httpOnly: true,
                    secure: true,
                    sameSite: "Lax",
                  },
                ],
              }),
            ),
          }),
          event_url: collector.url,
        },
        accountToken,
      );
      await waitFor(() => collector.events.length >= 2);
      expect(collector.headers[1]?.["x-bridge-token"]).toBe(accountToken);
      expect(collector.headers[1]?.["authorization"]).toBe(`Bearer ${accountToken}`);

      // An account-token caller also cannot rotate the account token itself.
      await expect(
        manager.start(
          ACCOUNT_ID,
          {
            ...startRequest(),
            event_url: collector.url,
            account_token: "attacker-token-123",
          },
          accountToken,
        ),
      ).rejects.toMatchObject({ code: "unauthorized" });
    } finally {
      await manager.shutdown();
      await collector.close();
    }
  });

  it("delivers connection: disconnected before closing the dispatcher on stop", async () => {
    const collector = await startEventCollector();
    const manager = new SnapchatSessionManager({
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        return session;
      },
    });
    try {
      await manager.start(ACCOUNT_ID, {
        ...startRequest(),
        event_url: collector.url,
      });
      await waitFor(() => collector.events.length >= 1);
      await manager.stop(ACCOUNT_ID);
      await waitFor(() =>
        collector.events.some(
          (event) =>
            typeof event === "object" &&
            event !== null &&
            (event as { type?: string }).type === "connection" &&
            (event as { data?: { state?: string } }).data?.state === "disconnected",
        ),
      );
    } finally {
      await manager.shutdown();
      await collector.close();
    }
  });

  it("routes send, read, typing, directory, direct chat, logout, and stop", async () => {
    const { manager, sessions } = makeManager();
    await manager.start(ACCOUNT_ID, startRequest());
    const session = sessions[0];
    if (session === undefined) throw new Error("missing session");
    const sendResult = await manager.send(ACCOUNT_ID, {
      remote_id: "conv-1",
      kind: "text",
      text: "hi",
      media: null,
      reply_to: null,
      view_once: false,
      ephemeral: false,
    });
    expect(sendResult.remote_message_id).toBe("remote-msg-1");
    expect(session.sendRequests).toHaveLength(1);
    await manager.read(ACCOUNT_ID, {
      remote_id: "conv-1",
      message_remote_ids: ["1"],
    });
    expect(session.readRequests).toBe(1);
    await manager.typing(ACCOUNT_ID, { remote_id: "conv-1", is_typing: true });
    expect(session.typingRequests).toBe(1);
    expect(await manager.directorySearch(ACCOUNT_ID, { q: "alice", limit: 5 })).toEqual({
      status: "ok",
      contacts: [{ remote_id: "conv-1", title: "Alice", existing_chat: true }],
    });
    expect(await manager.directChat(ACCOUNT_ID, { username: "alice" })).toEqual({
      status: "ok",
      chat: { remote_id: "conv-1", title: "Alice" },
      created: false,
    });
    const stopped = await manager.stop(ACCOUNT_ID);
    expect(stopped.state).toBe("disconnected");
    expect(session.events).toContain("stop");
    await expect(
      manager.send(ACCOUNT_ID, {
        remote_id: "conv-1",
        kind: "text",
        text: "hi",
        media: null,
        reply_to: null,
        view_once: false,
        ephemeral: false,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // read/typing remain harmless no-ops on an inactive account.
    await manager.read(ACCOUNT_ID, { remote_id: "conv-1" });
    await manager.typing(ACCOUNT_ID, { remote_id: "conv-1", is_typing: false });
    expect(session.readRequests).toBe(1);
    expect(session.typingRequests).toBe(1);
    await manager.shutdown();
  });

  it("logs out and shuts down all sessions without reporting disconnect events", async () => {
    const { manager, sessions } = makeManager();
    await manager.start(ACCOUNT_ID, startRequest());
    await manager.start(SECOND_ACCOUNT_ID, startRequest());
    const loggedOut = await manager.logout(ACCOUNT_ID);
    expect(loggedOut.state).toBe("disconnected");
    expect(sessions[0]?.logoutCalls).toBe(1);
    expect(manager.status(ACCOUNT_ID).state).toBe("disconnected");
    await manager.shutdown();
    expect(sessions[1]?.stopCalls).toBe(1);
    expect(sessions[1]?.stopOptions[0]).toEqual({ reportConnection: false });
  });

  it("bounds concurrent login verifications globally and serializes per account", async () => {
    let active = 0;
    let maxActive = 0;
    let started = 0;
    const releases: Array<() => void> = [];
    const outcome = {
      result: {
        state: "connected" as const,
        detail: "ok",
        credentials: { cookies: [], user_agent: "UA" },
      },
      credentials: null,
      remoteUserId: null,
      displayName: null,
    };
    const manager = new SnapchatSessionManager({
      config: testConfig({ snapchatMaxConcurrentLogins: 1 }),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      loginVerifier: async () => {
        started += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => {
          releases.push(resolve);
        });
        active -= 1;
        return outcome;
      },
    });
    const first = manager.loginVerify(ACCOUNT_ID, {});
    const second = manager.loginVerify(SECOND_ACCOUNT_ID, {});
    await waitFor(() => started === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toBe(1);
    releases.shift()?.();
    await waitFor(() => started === 2);
    releases.shift()?.();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(maxActive).toBe(1);
    await manager.shutdown();

    // Same account is also serialized even when global slots exist.
    let sameStarted = 0;
    const sameReleases: Array<() => void> = [];
    const manager2 = new SnapchatSessionManager({
      config: testConfig({ snapchatMaxConcurrentLogins: 4 }),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      loginVerifier: async () => {
        sameStarted += 1;
        await new Promise<void>((resolve) => {
          sameReleases.push(resolve);
        });
        return outcome;
      },
    });
    const a = manager2.loginVerify(ACCOUNT_ID, {});
    const b = manager2.loginVerify(ACCOUNT_ID, {});
    await waitFor(() => sameStarted === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sameStarted).toBe(1);
    sameReleases.shift()?.();
    await waitFor(() => sameStarted === 2);
    sameReleases.shift()?.();
    await Promise.all([a, b]);
    await manager2.shutdown();
  });

  it("drains before closing the dispatcher on logout so flushed receipts deliver", async () => {
    const collector = await startEventCollector();
    const manager = new SnapchatSessionManager({
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        const originalLogout = session.logout.bind(session);
        session.logout = async () => {
          await originalLogout();
          // Mirrors SnapchatWebSession.logout() flushing a pending receipt.
          session.emit?.("receipt", {
            chat_remote_id: "conv-1",
            message_remote_ids: ["flushed-receipt-1"],
            status: "sent",
            timestamp: new Date().toISOString(),
          });
        };
        return session;
      },
    });
    try {
      await manager.start(ACCOUNT_ID, {
        ...startRequest(),
        event_url: collector.url,
      });
      await waitFor(() => collector.events.length >= 1);
      const status = await manager.logout(ACCOUNT_ID);
      expect(status.state).toBe("disconnected");
      expect(
        collector.events.some(
          (event) =>
            typeof event === "object" &&
            event !== null &&
            (event as { type?: string }).type === "receipt" &&
            (event as { data?: { message_remote_ids?: string[] } }).data
              ?.message_remote_ids?.[0] === "flushed-receipt-1",
        ),
      ).toBe(true);
    } finally {
      await manager.shutdown();
      await collector.close();
    }
  });

  it("shutdown waits for in-progress account operations instead of clearing locks early", async () => {
    const sessions: FakeSession[] = [];
    let releaseStart!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const manager = new SnapchatSessionManager({
      config: testConfig(),
      logger: testLogger(),
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("unused");
        },
      },
      sessionFactory: (sessionOptions) => {
        const session = new FakeSession(sessionOptions.accountId);
        session.emit = sessionOptions.emit;
        session.startGate = gate;
        sessions.push(session);
        return session;
      },
    });
    const starting = manager.start(ACCOUNT_ID, startRequest());
    await waitFor(() => sessions.length === 1 && sessions[0]?.events[0] === "start-begin");
    let shutdownDone = false;
    const shutdown = manager.shutdown().then(() => {
      shutdownDone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(shutdownDone).toBe(false);
    expect(sessions[0]?.stopCalls).toBe(1);
    releaseStart();
    await Promise.allSettled([starting, shutdown]);
    expect(shutdownDone).toBe(true);
    expect(manager.status(ACCOUNT_ID).state).toBe("disconnected");
  });

  it("returns browser_required from login/start and delegates login/verify", async () => {
    const calls: VerifyLoginOptions[] = [];
    const { manager } = makeManager({
      verifier: async (options) => {
        calls.push(options);
        return {
          result: {
            state: "connected",
            detail: "Signed in to Snapchat Web.",
            credentials: { cookies: [], user_agent: "UA", storage_state: { cookies: [], origins: [] } },
          },
          credentials: null,
          remoteUserId: null,
          displayName: null,
        };
      },
    });
    const started = await manager.loginStart(ACCOUNT_ID, {});
    expect(started).toEqual(loginStartResult());
    const verified = await manager.loginVerify(ACCOUNT_ID, { cookies: [] });
    expect(verified.state).toBe("connected");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.accountId).toBe(ACCOUNT_ID);
    expect(calls[0]?.rawCredentials).toEqual({ cookies: [] });
    await manager.shutdown();
  });
});
