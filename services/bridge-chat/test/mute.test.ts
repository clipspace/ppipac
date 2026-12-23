import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { AdapterContext, BaseChatSession } from "../src/adapters/base.js";
import { BaseChatSession as BaseSession } from "../src/adapters/base.js";
import { DiscordSession } from "../src/adapters/discord.js";
import { MatrixSession } from "../src/adapters/matrix.js";
import { SlackSession } from "../src/adapters/slack.js";
import { TelegramSession } from "../src/adapters/telegram.js";
import {
  TelegramUserSession,
  telegramMuteSettings,
  type TelegramUserClient,
  type TelegramUserDialog,
} from "../src/adapters/telegram-user.js";
import type { LoggerLike } from "../src/events.js";
import { buildServer } from "../src/server.js";
import type { MuteRequest, Source } from "../src/types.js";
import { parseMuteRequest } from "../src/validation.js";
import {
  startEventCollector,
  testConfig,
  type EventCollector,
} from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "3a1c0000-0000-4000-8000-000000000001";
const ACCOUNT_ID = "3a1c0000-0000-4000-8000-000000000101";
const UNKNOWN_ACCOUNT_ID = "3a1c0000-0000-4000-8000-000000000199";

function contextFor(
  source: Source,
  credentials: Record<string, unknown>,
): AdapterContext {
  const logger: LoggerLike = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
  };
  return {
    accountId: "acc-1",
    userId: USER_ID,
    source,
    credentials,
    eventUrl: "http://127.0.0.1:9/internal/bridge/events",
    internalBaseUrl: "http://127.0.0.1:9",
    config: testConfig({ mockBridges: false }),
    logger,
    media: {
      uploadMedia: async () => null,
      fetchMedia: async () => {
        throw new Error("media is not used in these tests");
      },
    } as unknown as AdapterContext["media"],
    emit: () => undefined,
  };
}

class FakeTelegramMuteClient implements TelegramUserClient {
  readonly calls: string[] = [];
  muteError: Error | null = null;

  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async logOut(): Promise<void> {}
  async getMe(): Promise<{ id: string; displayName: string | null }> {
    return { id: "4242", displayName: "Mute User" };
  }
  async getDialogs(_limit: number): Promise<TelegramUserDialog[]> {
    return [];
  }
  async getHistory(_chatId: string, _limit: number): Promise<unknown[]> {
    return [];
  }
  addHandlers(): void {}
  saveSession(): string {
    return "fake-session";
  }
  async sendCode(): Promise<{ phoneCodeHash: string }> {
    return { phoneCodeHash: "hash" };
  }
  async signIn(): Promise<void> {}
  async checkPassword(): Promise<void> {}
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
    if (this.muteError !== null) throw this.muteError;
  }
  async setReaction(): Promise<void> {}
  async vote(): Promise<void> {}
  async downloadMedia(): Promise<null> {
    return null;
  }
}

interface CapturedCall {
  url: string;
  method: string;
  body: unknown;
}

function stubFetch(
  route: (url: string) => { status?: number; json?: unknown } | undefined,
): CapturedCall[] {
  const calls: CapturedCall[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: unknown, init: RequestInit = {}): Promise<Response> => {
      let body: unknown = init.body;
      if (typeof init.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      calls.push({
        url: String(input),
        method: init.method ?? "GET",
        body,
      });
      const result = route(String(input)) ?? {
        status: 404,
        json: { errcode: "M_NOT_FOUND" },
      };
      const status = result.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers(),
        json: async () => result.json ?? null,
      } as unknown as Response;
    },
  );
  return calls;
}

class DefaultMuteSession extends BaseSession {
  async start(): Promise<void> {}
  async stop(): Promise<void> {}
}

describe("parseMuteRequest", () => {
  it("accepts all three modes and preserves optional seconds", () => {
    expect(parseMuteRequest({ chat_id: "c1", mode: "all" })).toEqual({
      chat_id: "c1",
      mode: "all",
    });
    expect(parseMuteRequest({ chat_id: "c1", mode: "mentions" })).toEqual({
      chat_id: "c1",
      mode: "mentions",
    });
    expect(parseMuteRequest({ chat_id: "c1", mode: "none", seconds: 3600 })).toEqual({
      chat_id: "c1",
      mode: "none",
      seconds: 3600,
    });
    // mentions defaults to muted=true, so a duration is accepted and later
    // declined without mutation by adapters that lack mentions-only support.
    expect(
      parseMuteRequest({ chat_id: "c1", mode: "mentions", seconds: 3600 }),
    ).toEqual({ chat_id: "c1", mode: "mentions", seconds: 3600 });
  });

  it("tolerates the legacy muted/seconds shape and lets mode win", () => {
    expect(parseMuteRequest({ chat_id: "c1", muted: true })).toEqual({
      chat_id: "c1",
      mode: "none",
    });
    expect(parseMuteRequest({ chat_id: "c1", muted: false })).toEqual({
      chat_id: "c1",
      mode: "all",
    });
    expect(
      parseMuteRequest({ chat_id: "c1", muted: true, seconds: 600 }),
    ).toEqual({ chat_id: "c1", mode: "none", seconds: 600 });
    expect(
      parseMuteRequest({ chat_id: "c1", muted: false, mode: "none", seconds: 60 }),
    ).toEqual({ chat_id: "c1", mode: "none", seconds: 60 });
    expect(
      parseMuteRequest({ chat_id: "c1", muted: true, mode: "all" }),
    ).toEqual({ chat_id: "c1", mode: "all" });
  });

  it("rejects invalid modes, bodies, muted values, and durations", () => {
    const bad: unknown[] = [
      { chat_id: "c1" },
      { chat_id: "", mode: "none" },
      { chat_id: "c1", mode: "loud" },
      { chat_id: "c1", mode: "none", muted: "yes" },
      { chat_id: "c1", mode: "none", muted: null },
      { chat_id: "c1", muted: "yes" },
      { chat_id: "c1", mode: "none", seconds: 0 },
      { chat_id: "c1", mode: "none", seconds: -1 },
      { chat_id: "c1", mode: "none", seconds: 1.5 },
      { chat_id: "c1", mode: "none", seconds: Number.NaN },
      { chat_id: "c1", mode: "none", seconds: Number.POSITIVE_INFINITY },
      { chat_id: "c1", mode: "none", seconds: "3600" },
      { chat_id: "c1", mode: "none", seconds: null },
      { chat_id: "c1", mode: "all", seconds: 3600 },
      { chat_id: "c1", muted: false, seconds: 3600 },
      { chat_id: "c1", muted: false, mode: "mentions", seconds: 3600 },
      null,
    ];
    for (const body of bad) {
      expect(() => parseMuteRequest(body), JSON.stringify(body)).toThrow();
    }
    expect(() => parseMuteRequest({ chat_id: "c1" })).toThrow(/muted/);
    expect(() => parseMuteRequest({ chat_id: "", mode: "none" })).toThrow(/chat_id/);
    expect(() => parseMuteRequest({ chat_id: "c1", mode: "loud" })).toThrow(/mode/);
    expect(() =>
      parseMuteRequest({ chat_id: "c1", mode: "none", seconds: 0 }),
    ).toThrow(/seconds/);
    expect(() => parseMuteRequest(null)).toThrow(/JSON object/);
  });
});

describe("telegram user mute", () => {
  it("builds notify settings for indefinite mute, bounded mute, and unmute", () => {
    const muted = telegramMuteSettings(true);
    const unmuted = telegramMuteSettings(false);
    expect(muted.muteUntil).toBe(2_147_483_647);
    expect(unmuted.muteUntil).toBe(0);
    expect(telegramMuteSettings(true, 3_600, 1_000_000).muteUntil).toBe(1_003_600);
    expect(telegramMuteSettings(false, 3_600, 1_000_000).muteUntil).toBe(0);
    expect(() => telegramMuteSettings(true, 0, 1_000_000)).toThrow(/seconds/);
    expect(() => telegramMuteSettings(true, 2_147_483_647, 1_000_000)).toThrow(
      /out of range/,
    );
  });

  it("applies mute/unmute via the client and declines mentions-only", async () => {
    const client = new FakeTelegramMuteClient();
    const session = new TelegramUserSession(
      contextFor("telegram", {
        mode: "user",
        phone: "+15551234567",
        api_id: 123456,
        api_hash: "secret",
        session: "stored",
      }),
      { clientFactory: () => client },
    );
    await session.start();
    try {
      const muted = await session.mute({ chat_id: "1234", mode: "none" });
      expect(muted).toEqual({ applied: true, platform_mode: "none" });
      const bounded = await session.mute({
        chat_id: "1234",
        mode: "none",
        seconds: 3_600,
      });
      expect(bounded).toEqual({ applied: true, platform_mode: "none" });
      const unmuted = await session.mute({ chat_id: "1234", mode: "all" });
      expect(unmuted).toEqual({ applied: true, platform_mode: "all" });
      const mentions = await session.mute({
        chat_id: "1234",
        mode: "mentions",
        seconds: 600,
      });
      expect(mentions).toEqual({
        applied: false,
        reason: "mentions_only_unsupported",
      });
      expect(client.calls).toEqual([
        "setMute:1234:true",
        "setMute:1234:true:3600",
        "setMute:1234:false",
      ]);
    } finally {
      await session.stop();
    }
  });

  it("propagates client errors", async () => {
    const client = new FakeTelegramMuteClient();
    client.muteError = new Error("CHAT_WRITE_FORBIDDEN");
    const session = new TelegramUserSession(
      contextFor("telegram", {
        mode: "user",
        phone: "+15551234567",
        api_id: 123456,
        api_hash: "secret",
        session: "stored",
      }),
      { clientFactory: () => client },
    );
    await session.start();
    try {
      await expect(session.mute({ chat_id: "1234", mode: "none" })).rejects.toThrow(
        "CHAT_WRITE_FORBIDDEN",
      );
    } finally {
      await session.stop();
    }
  });

  it("rejects mute when the session is not connected", async () => {
    const session = new TelegramUserSession(
      contextFor("telegram", {
        mode: "user",
        phone: "+15551234567",
        api_id: 123456,
        api_hash: "secret",
      }),
    );
    await expect(session.mute({ chat_id: "1234", mode: "none" })).rejects.toThrow(
      /not connected/,
    );
  });
});

describe("matrix mute", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function matrixContext(): AdapterContext {
    return contextFor("matrix", {
      homeserver_url: "https://hs.example",
      access_token: "syt_bot_token",
    });
  }

  it("sets a room-scoped dont_notify push rule for mode none", async () => {
    const calls = stubFetch(() => ({ json: {} }));
    const session = new MatrixSession(matrixContext());
    const result = await session.mute({ chat_id: "!room:example.org", mode: "none" });
    expect(result).toEqual({ applied: true, platform_mode: "none" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "PUT",
      url:
        "https://hs.example/_matrix/client/v3/pushrules/global/room/" +
        encodeURIComponent("!room:example.org"),
      body: { actions: ["dont_notify"] },
    });
  });

  it("removes the room rule for mode all, tolerating an absent rule", async () => {
    const calls = stubFetch(() => ({}));
    const session = new MatrixSession(matrixContext());
    const result = await session.mute({ chat_id: "!room:example.org", mode: "all" });
    expect(result).toEqual({ applied: true, platform_mode: "all" });
    expect(calls[0]).toMatchObject({
      method: "DELETE",
      url:
        "https://hs.example/_matrix/client/v3/pushrules/global/room/" +
        encodeURIComponent("!room:example.org"),
    });

    stubFetch(() => ({ status: 404, json: { errcode: "M_NOT_FOUND" } }));
    const missing = await session.mute({ chat_id: "!room:example.org", mode: "all" });
    expect(missing).toEqual({ applied: true, platform_mode: "all" });
  });

  it("declines mentions-only without issuing a request", async () => {
    const calls = stubFetch(() => ({}));
    const session = new MatrixSession(matrixContext());
    const result = await session.mute({
      chat_id: "!room:example.org",
      mode: "mentions",
    });
    expect(result).toEqual({
      applied: false,
      reason: "mentions_only_unsupported",
    });
    expect(calls).toHaveLength(0);
  });

  it("declines bounded mutes without mutating the room", async () => {
    const calls = stubFetch(() => ({}));
    const session = new MatrixSession(matrixContext());
    const result = await session.mute({
      chat_id: "!room:example.org",
      mode: "none",
      seconds: 3600,
    });
    expect(result).toEqual({
      applied: false,
      reason: "duration_unsupported",
    });
    expect(calls).toHaveLength(0);
  });

  it("propagates homeserver failures", async () => {
    stubFetch(() => ({ status: 500, json: { errcode: "M_UNKNOWN" } }));
    const session = new MatrixSession(matrixContext());
    await expect(
      session.mute({ chat_id: "!room:example.org", mode: "none" }),
    ).rejects.toThrow(/matrix API error/);
  });

  it("propagates non-404 failures while unmuting", async () => {
    stubFetch(() => ({ status: 500, json: { errcode: "M_UNKNOWN" } }));
    const session = new MatrixSession(matrixContext());
    await expect(
      session.mute({ chat_id: "!room:example.org", mode: "all" }),
    ).rejects.toThrow(/HTTP 500/);
  });
});

describe("unsupported adapters return local fallback", () => {
  it("telegram bot reports unsupported_bot_api", async () => {
    const session = new TelegramSession(
      contextFor("telegram", { bot_token: "123:bot-token" }),
    );
    expect(await session.mute({ chat_id: "1", mode: "none" })).toEqual({
      applied: false,
      reason: "unsupported_bot_api",
    });
  });

  it("discord and slack report unsupported_api", async () => {
    const discord = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-token" }),
    );
    expect(await discord.mute({ chat_id: "C1", mode: "none" })).toEqual({
      applied: false,
      reason: "unsupported_api",
    });
    const slack = new SlackSession(
      contextFor("slack", {
        bot_token: "xoxb-bot-token",
        app_token: "xapp-app-token",
      }),
    );
    expect(await slack.mute({ chat_id: "C1", mode: "none" })).toEqual({
      applied: false,
      reason: "unsupported_api",
    });
  });

  it("base session default reports unsupported_source", async () => {
    const session: BaseChatSession = new DefaultMuteSession(
      contextFor("discord", {}),
    );
    expect(await session.mute({ chat_id: "C1", mode: "mentions" })).toEqual({
      applied: false,
      reason: "unsupported_source",
    });
  });
});

describe("mute HTTP route", () => {
  let app: ReturnType<typeof buildServer>;
  let collector: EventCollector;

  beforeAll(async () => {
    app = buildServer(testConfig());
    collector = await startEventCollector();
    const started = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "telegram",
        user_id: USER_ID,
        event_url: collector.url,
        internal_base_url: collector.url,
        credentials: {},
      },
    });
    expect(started.statusCode).toBe(200);
  });

  afterAll(async () => {
    await app?.close();
    await collector?.close();
  });

  function callMute(accountId: string, payload: unknown, token = TOKEN) {
    return app.inject({
      method: "POST",
      url: `/accounts/${accountId}/chats/mute`,
      headers: { "x-bridge-token": token },
      payload: payload as Record<string, unknown>,
    });
  }

  it("routes new modes and legacy muted shapes", async () => {
    for (const mode of ["all", "mentions", "none"] as const) {
      const response = await callMute(ACCOUNT_ID, {
        chat_id: "mock-telegram-chat",
        mode,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: "ok",
        applied: true,
        platform_mode: mode,
      });
    }
    const legacyMuted = await callMute(ACCOUNT_ID, {
      chat_id: "mock-telegram-chat",
      muted: true,
      seconds: 600,
    });
    expect(legacyMuted.statusCode).toBe(200);
    expect(legacyMuted.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "none",
    });

    const legacyUnmuted = await callMute(ACCOUNT_ID, {
      chat_id: "mock-telegram-chat",
      muted: false,
    });
    expect(legacyUnmuted.statusCode).toBe(200);
    expect(legacyUnmuted.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "all",
    });
  });

  it("rejects malformed requests and unknown accounts", async () => {
    const badMode = await callMute(ACCOUNT_ID, {
      chat_id: "c1",
      mode: "sometimes",
    });
    expect(badMode.statusCode).toBe(400);
    expect(badMode.json().error.code).toBe("bad_request");

    for (const payload of [
      { chat_id: "c1", mode: "none", muted: "yes" },
      { chat_id: "c1", mode: "none", seconds: 0 },
      { chat_id: "c1", mode: "none", seconds: 0.4 },
      { chat_id: "c1", mode: "none", seconds: -5 },
      { chat_id: "c1", mode: "all", seconds: 600 },
      { chat_id: "c1", muted: false, seconds: 600 },
    ]) {
      const response = await callMute(ACCOUNT_ID, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json().error.code).toBe("bad_request");
    }

    const missingChat = await callMute(ACCOUNT_ID, { mode: "all" });
    expect(missingChat.statusCode).toBe(400);

    const missingMode = await callMute(ACCOUNT_ID, { chat_id: "c1" });
    expect(missingMode.statusCode).toBe(400);

    const badAccount = await callMute("not-a-uuid", { chat_id: "c1", mode: "all" });
    expect(badAccount.statusCode).toBe(400);

    const unknown = await callMute(UNKNOWN_ACCOUNT_ID, {
      chat_id: "c1",
      mode: "all",
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe("not_found");

    const unauthorized = await callMute(
      ACCOUNT_ID,
      { chat_id: "c1", mode: "all" },
      "wrong-token",
    );
    expect(unauthorized.statusCode).toBe(401);
  });

  it("passes parsed mute requests through a custom adapter", async () => {
    const seen: MuteRequest[] = [];
    const customApp = buildServer(testConfig({ mockBridges: true }), {
      adapters: {
        telegram: {
          source: "telegram",
          createSession: (context) => {
            const session = new (class extends BaseSession {
              async start(): Promise<void> {
                this.setConnected("bot", "bot");
              }
              async stop(): Promise<void> {
                this.setDisconnected();
              }
              override async mute(request: MuteRequest) {
                seen.push(request);
                return { applied: false, reason: "custom_fallback" };
              }
            })(context);
            return session;
          },
        },
      },
    });
    const localCollector = await startEventCollector();
    const accountId = "3a1c0000-0000-4000-8000-000000000102";
    try {
      const started = await customApp.inject({
        method: "POST",
        url: `/accounts/${accountId}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          source: "telegram",
          user_id: USER_ID,
          event_url: localCollector.url,
          internal_base_url: localCollector.url,
          credentials: {},
        },
      });
      expect(started.statusCode).toBe(200);
      const response = await customApp.inject({
        method: "POST",
        url: `/accounts/${accountId}/chats/mute`,
        headers: { "x-bridge-token": TOKEN },
        payload: { chat_id: "c9", muted: true, seconds: 120 },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: "ok",
        applied: false,
        reason: "custom_fallback",
      });
      expect(seen).toEqual([{ chat_id: "c9", mode: "none", seconds: 120 }]);
    } finally {
      await customApp.close();
      await localCollector.close();
    }
  });
});
