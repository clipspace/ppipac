//Co-created by ai DeepSeek V4.1 Flash 1017
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AdapterContext } from "../src/adapters/base.js";
import { TelegramAdapter, TelegramSession } from "../src/adapters/telegram.js";
import {
  normalizeTelegramUserPoll,
  TelegramLoginFailure,
  type TelegramUserClient,
  type TelegramUserClientFactory,
  type TelegramUserClientOptions,
  type TelegramUserDialog,
} from "../src/adapters/telegram-user.js";
import { TelegramLoginManager } from "../src/accounts/telegram-login.js";
import type { LoggerLike } from "../src/events.js";
import { buildServer } from "../src/server.js";
import type { EventEnvelope } from "../src/types.js";
import {
  startEventCollector,
  testConfig,
  waitFor,
  type EventCollector,
} from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
const ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000101";
const OTHER_ID = "2f1c0000-0000-4000-8000-000000000102";
const RESTART_ID = "2f1c0000-0000-4000-8000-000000000103";

type LoginBehavior = "ok" | "code_invalid" | "password_required";

class FakeTelegramUserClient implements TelegramUserClient {
  connected = false;
  disconnected = false;
  behavior: LoginBehavior = "ok";
  readonly calls: string[] = [];

  async connect(): Promise<void> {
    this.connected = true;
  }
  async disconnect(): Promise<void> {
    this.disconnected = true;
  }
  async logOut(): Promise<void> {
    this.calls.push("logOut");
  }
  async getMe(): Promise<{ id: string; displayName: string | null }> {
    return { id: "4242", displayName: "Test User" };
  }
  async getDialogs(_limit: number): Promise<TelegramUserDialog[]> {
    return [
      {
        id: "1234",
        title: "Alice",
        kind: "direct",
        unreadCount: 2,
        lastMessage: {
          id: 77,
          chatId: "1234",
          senderId: "1234",
          sender: { firstName: "Alice" },
          text: "hello there",
          date: 1_700_000_000,
          out: false,
        },
        lastMessageAt: "2023-11-14T22:13:20.000Z",
      },
    ];
  }
  async getHistory(_chatId: string, _limit: number): Promise<unknown[]> {
    return [];
  }
  addHandlers(_handlers: Parameters<TelegramUserClient["addHandlers"]>[0]): void {}
  saveSession(): string {
    return "fake-session-string";
  }
  async sendCode(phone: string): Promise<{ phoneCodeHash: string }> {
    this.calls.push(`sendCode:${phone}`);
    return { phoneCodeHash: "fake-phone-code-hash" };
  }
  async signIn(_phone: string, _hash: string, _code: string): Promise<void> {
    if (this.behavior === "code_invalid") {
      throw new TelegramLoginFailure("code_invalid");
    }
    if (this.behavior === "password_required") {
      throw new TelegramLoginFailure("password_required");
    }
  }
  async checkPassword(password: string): Promise<void> {
    if (password !== "correct-horse") {
      throw new TelegramLoginFailure("password_invalid");
    }
  }
  async sendText(): Promise<{ id: string; timestamp: string }> {
    return { id: "1", timestamp: "2026-01-01T00:00:00.000Z" };
  }
  async sendMedia(): Promise<{ id: string; timestamp: string }> {
    return { id: "1", timestamp: "2026-01-01T00:00:00.000Z" };
  }
  async editText(): Promise<void> {}
  async deleteMessages(): Promise<void> {}
  async markRead(): Promise<void> {}
  async setTyping(): Promise<void> {}
  async setMute(chatId: string, muted: boolean, seconds?: number): Promise<void> {
    this.calls.push(
      seconds === undefined
        ? `setMute:${chatId}:${String(muted)}`
        : `setMute:${chatId}:${String(muted)}:${seconds}`,
    );
  }
  async setReaction(): Promise<void> {}
  async vote(): Promise<void> {}
  async downloadMedia(): Promise<null> {
    return null;
  }
}

class FakeFactory implements TelegramUserClientFactory {
  next = new FakeTelegramUserClient();
  readonly options: TelegramUserClientOptions[] = [];
  readonly clients: FakeTelegramUserClient[] = [];

  create = (options: TelegramUserClientOptions): TelegramUserClient => {
    this.options.push(options);
    const client = this.next;
    this.clients.push(client);
    // Each session owns its own connection; the old one is stopped while the
    // replacement starts after an interactive login.
    this.next = new FakeTelegramUserClient();
    return client;
  };

  // A callable object is easier to pass to the manager than a bound method.
  bind(): TelegramUserClientFactory {
    return (options) => this.create(options);
  }
}

let app: ReturnType<typeof buildServer>;
let collector: EventCollector;
let factory: FakeFactory;

function authHeaders(): Record<string, string> {
  return { "x-bridge-token": TOKEN };
}

function userCredentials(): Record<string, unknown> {
  return {
    mode: "user",
    phone: "+15551234567",
    api_id: 123456,
    api_hash: "super-secret-api-hash",
  };
}

function events(accountId: string, type: EventEnvelope["type"]): EventEnvelope[] {
  return collector.events.filter(
    (event) => event.account_id === accountId && event.type === type,
  );
}

beforeAll(async () => {
  factory = new FakeFactory();
  app = buildServer(testConfig({ mockBridges: false }), {
    telegramUserClientFactory: factory.bind(),
  });
  collector = await startEventCollector();
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

beforeEach(() => {
  factory.next = new FakeTelegramUserClient();
  factory.options.length = 0;
  factory.clients.length = 0;
});

describe("telegram adapter mode selection", () => {
  it("keeps bot mode on the Bot API session and never asks for MTProto", () => {
    let called = false;
    const adapter = new TelegramAdapter({
      userClientFactory: () => {
        called = true;
        throw new Error("must not be used in bot mode");
      },
    });
    const context = {
      credentials: { bot_token: "123:bot-token" },
    } as AdapterContext;
    const session = adapter.createSession(context);
    expect(session).toBeInstanceOf(TelegramSession);
    expect(called).toBe(false);
  });

  it("uses the user session when credentials.mode is user", () => {
    const adapter = new TelegramAdapter({ userClientFactory: factory.bind() });
    const context = {
      credentials: userCredentials(),
    } as AdapterContext;
    expect(adapter.createSession(context).constructor.name).toBe("TelegramUserSession");
  });

  it("sends plain text without treating the absent poll field as a poll", async () => {
    const adapter = new TelegramAdapter({ userClientFactory: factory.bind() });
    const logger: LoggerLike = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
    };
    const context = {
      accountId: ACCOUNT_ID,
      userId: USER_ID,
      source: "telegram",
      credentials: { ...userCredentials(), session: "stored-session" },
      eventUrl: "http://127.0.0.1:9/events",
      internalBaseUrl: "http://127.0.0.1:9",
      config: testConfig(),
      logger,
      media: { uploadMedia: async () => null } as unknown as AdapterContext["media"],
      emit: () => undefined,
    } as AdapterContext;
    const session = adapter.createSession(context);
    await session.start();
    try {
      const result = await session.send({ remote_id: "1234", kind: "text", text: "hi" });
      expect(result.remote_message_id).toBe("1");
    } finally {
      await session.stop();
    }
  });

  it("normalizes poll option text from TextWithEntities", () => {
    const poll = normalizeTelegramUserPoll({
      poll: {
        poll: {
          id: 7,
          question: "Lunch?",
          answers: [
            { text: { text: "Pizza" }, option: Buffer.from([1]) },
            { text: { text: "Sushi" }, option: Buffer.from([2]) },
          ],
        },
        results: {
          results: [
            { option: Buffer.from([1]), voters: 3 },
            { option: Buffer.from([2]), voters: 1 },
          ],
        },
      },
    });
    expect(poll).not.toBeNull();
    expect(poll?.question).toBe("Lunch?");
    expect(poll?.options.map((option) => option.text)).toEqual(["Pizza", "Sushi"]);
    expect(poll?.totals.map((total) => total.count)).toEqual([3, 1]);
  });
});

describe("telegram user-session start", () => {
  it("reports connecting/login required instead of failing without a session", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${OTHER_ID}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        user_id: USER_ID,
        event_url: collector.url,
        internal_base_url: "http://127.0.0.1:9",
        credentials: userCredentials(),
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      state: "connecting",
      connected: false,
      last_error: "login required",
    });
    expect(factory.options).toHaveLength(0);
    await waitFor(() => events(OTHER_ID, "connection").length >= 1);
    expect(events(OTHER_ID, "connection").at(-1)?.data).toMatchObject({
      state: "connecting",
      last_error: "login required",
    });
    expect(JSON.stringify(response.json())).not.toContain("super-secret-api-hash");

    await app.inject({
      method: "POST",
      url: `/accounts/${OTHER_ID}/stop`,
      headers: authHeaders(),
    });
  });

  it("rebuilds the session when a completed login adds the session key", async () => {
    const started = await app.inject({
      method: "POST",
      url: `/accounts/${RESTART_ID}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        user_id: USER_ID,
        event_url: collector.url,
        internal_base_url: "http://127.0.0.1:9",
        credentials: userCredentials(),
      },
    });
    expect(started.statusCode).toBe(200);
    expect(started.json()).toMatchObject({
      state: "connecting",
      last_error: "login required",
    });
    expect(factory.options).toHaveLength(0);

    // The server persists the session blob from login/verify and starts the
    // account again with the same id. The manager must not answer this with
    // the stale `connecting` status from the session it built before login.
    const loggedIn = await app.inject({
      method: "POST",
      url: `/accounts/${RESTART_ID}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        user_id: USER_ID,
        event_url: collector.url,
        internal_base_url: "http://127.0.0.1:9",
        credentials: { ...userCredentials(), session: "stored-session" },
      },
    });
    expect(loggedIn.statusCode).toBe(200);
    expect(loggedIn.json()).toMatchObject({
      state: "connected",
      connected: true,
      remote_account_id: "4242",
    });
    expect(factory.options).toHaveLength(1);
    expect(factory.options[0]).toMatchObject({ session: "stored-session" });
    await waitFor(() => events(RESTART_ID, "chat").length >= 1);
    expect(events(RESTART_ID, "chat")[0]?.data).toMatchObject({ remote_id: "1234" });

    await app.inject({
      method: "POST",
      url: `/accounts/${RESTART_ID}/stop`,
      headers: authHeaders(),
    });
  });

  it("connects and pushes dialogs plus recent messages when a session exists", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        user_id: USER_ID,
        event_url: collector.url,
        internal_base_url: "http://127.0.0.1:9",
        credentials: { ...userCredentials(), session: "stored-session" },
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      state: "connected",
      remote_account_id: "4242",
      display_name: "Test User",
    });
    await waitFor(() => events(ACCOUNT_ID, "chat").length >= 1);
    expect(events(ACCOUNT_ID, "chat")[0]?.data).toMatchObject({
      remote_id: "1234",
      title: "Alice",
      kind: "direct",
      unread_count: 2,
    });
    await waitFor(() => events(ACCOUNT_ID, "message").length >= 1);
    expect(events(ACCOUNT_ID, "message")[0]?.data).toMatchObject({
      message: {
        remote_id: "77",
        text: "hello there",
        historical: true,
        direction: "incoming",
      },
    });

    await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/stop`,
      headers: authHeaders(),
    });
  });
});

describe("telegram interactive login", () => {
  it("requests a code and returns code_sent", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/start`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials() },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ state: "code_sent" });
    expect(factory.options).toHaveLength(1);
    expect(factory.options[0]).toMatchObject({ apiId: 123456, apiHash: "super-secret-api-hash" });
    expect(factory.clients[0]?.connected).toBe(true);
    expect(JSON.stringify(response.json())).not.toContain("+15551234567");
    expect(JSON.stringify(response.json())).not.toContain("super-secret-api-hash");
  });

  it("returns code_invalid for a wrong code and keeps the pending client", async () => {
    factory.next.behavior = "code_invalid";
    await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/start`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials() },
    });
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/verify`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials(), code: "00000" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ state: "code_invalid" });
    expect(factory.clients[0]?.disconnected).toBe(false);
  });

  it("asks for the two-step password, then returns the full credential blob", async () => {
    factory.next.behavior = "password_required";
    const started = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/start`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials() },
    });
    expect(started.json()).toMatchObject({ state: "code_sent" });

    const codeStep = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/verify`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials(), code: "12345" },
    });
    expect(codeStep.statusCode).toBe(200);
    expect(codeStep.json()).toMatchObject({ state: "password_required" });

    const wrongPassword = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/verify`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials(), password: "wrong" },
    });
    expect(wrongPassword.json()).toMatchObject({ state: "code_invalid" });

    const connected = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/verify`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        credentials: userCredentials(),
        password: "correct-horse",
      },
    });
    expect(connected.statusCode).toBe(200);
    const body = connected.json() as {
      state: string;
      detail: string;
      credentials: Record<string, unknown>;
    };
    expect(body.state).toBe("connected");
    expect(body.credentials).toMatchObject({
      mode: "user",
      phone: "+15551234567",
      api_id: 123456,
      api_hash: "super-secret-api-hash",
      session: "fake-session-string",
    });
    expect(factory.clients[0]?.disconnected).toBe(true);
    expect(JSON.stringify(body)).not.toContain("correct-horse");
    expect(JSON.stringify(body)).not.toContain("fake-phone-code-hash");
  });

  it("rejects login for a non-interactive source with login_not_supported", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${OTHER_ID}/login/start`,
      headers: authHeaders(),
      payload: {
        source: "discord",
        credentials: { bot_token: "discord-bot-token" },
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "login_not_supported" } });
  });

  it("rejects verify when no login is pending", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${OTHER_ID}/login/verify`,
      headers: authHeaders(),
      payload: { source: "telegram", credentials: userCredentials(), code: "12345" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ state: "error" });
  });

  it("never writes credentials, codes, or passwords into logs", async () => {
    const lines: string[] = [];
    const logger: LoggerLike = {
      debug: (obj, message) => lines.push(`${JSON.stringify(obj)} ${message ?? ""}`),
      info: (obj, message) => lines.push(`${JSON.stringify(obj)} ${message ?? ""}`),
      warn: (obj, message) => lines.push(`${JSON.stringify(obj)} ${message ?? ""}`),
      error: (obj, message) => lines.push(`${JSON.stringify(obj)} ${message ?? ""}`),
    };
    const loginFactory = new FakeFactory();
    const client = new FakeTelegramUserClient();
    client.behavior = "password_required";
    loginFactory.next = client;
    const login = new TelegramLoginManager({
      clientFactory: loginFactory.bind(),
      logger,
    });

    await login.start(OTHER_ID, userCredentials());
    await login.verify(OTHER_ID, userCredentials(), { code: "12345" });
    await login.verify(OTHER_ID, userCredentials(), { password: "correct-horse" });

    const log = lines.join("\n");
    expect(log).toContain("telegram user login completed");
    expect(log).not.toContain("super-secret-api-hash");
    expect(log).not.toContain("+15551234567");
    expect(log).not.toContain("12345");
    expect(log).not.toContain("correct-horse");
    expect(log).not.toContain("fake-session-string");
  });
});
