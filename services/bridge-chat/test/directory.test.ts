import { afterEach, describe, expect, it, vi } from "vitest";

import { FloodWaitError } from "telegram/errors";

import type { AdapterContext } from "../src/adapters/base.js";
import { BaseChatSession } from "../src/adapters/base.js";
import { DiscordSession } from "../src/adapters/discord.js";
import { MatrixSession } from "../src/adapters/matrix.js";
import { SlackSession } from "../src/adapters/slack.js";
import { TelegramSession } from "../src/adapters/telegram.js";
import {
  GramJsUserClient,
  TelegramUserSession,
  type TelegramUserClient,
  type TelegramUserClientFactory,
  type TelegramUserDialog,
  type TelegramUserLookup,
} from "../src/adapters/telegram-user.js";
import {
  BridgeUnavailableError,
  RateLimitedError,
  UnsupportedError,
  UnsupportedSourceError,
  isRateLimitedError,
} from "../src/errors.js";
import type { LoggerLike } from "../src/events.js";
import { buildServer } from "../src/server.js";
import type { Source } from "../src/types.js";
import { parseDirectChatRequest, parseDirectorySearchQuery } from "../src/validation.js";
import { startEventCollector, testConfig, type EventCollector } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "3a1c0000-0000-4000-8000-000000000001";

const logger: LoggerLike = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
};

function contextFor(
  source: Source,
  credentials: Record<string, unknown>,
): AdapterContext {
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

interface CapturedCall {
  url: string;
  method: string;
  body: unknown;
}

type FetchResult = { status?: number; json?: unknown; headers?: Record<string, string> };

function stubFetch(
  route: (
    url: string,
    init: RequestInit,
    method: string,
  ) => FetchResult | undefined | Promise<FetchResult | undefined>,
): CapturedCall[] {
  const calls: CapturedCall[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: unknown, init: RequestInit = {}): Promise<Response> => {
      const url = String(input);
      const method = init.method ?? "GET";
      let body: unknown = init.body;
      if (typeof init.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      calls.push({ url, method, body });
      const result = (await route(url, init, method)) ?? {
        status: 404,
        json: { error: "not_found" },
      };
      const status = result.status ?? 200;
      return new Response(JSON.stringify(result.json ?? {}), {
        status,
        headers: { "content-type": "application/json", ...(result.headers ?? {}) },
      });
    },
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ------------------------------------------------------------------------- */
/* Validation                                                                */
/* ------------------------------------------------------------------------- */

describe("directory and direct chat validation", () => {
  it("parses directory search defaults and bounds", () => {
    expect(parseDirectorySearchQuery({})).toEqual({ q: "", limit: 20 });
    expect(parseDirectorySearchQuery({ q: "  alice ", limit: "50" })).toEqual({
      q: "alice",
      limit: 50,
    });
    expect(() => parseDirectorySearchQuery({ limit: "0" })).toThrowError(/limit/);
    expect(() => parseDirectorySearchQuery({ limit: "51" })).toThrowError(/limit/);
    expect(() => parseDirectorySearchQuery({ limit: "abc" })).toThrowError(/limit/);
    expect(() => parseDirectorySearchQuery({ q: ["a", "b"] })).toThrowError(/q/);
    expect(parseDirectorySearchQuery({ q: "a".repeat(256) }).q).toHaveLength(256);
    expect(() => parseDirectorySearchQuery({ q: "a".repeat(257) })).toThrowError(/too long/);
    expect(() => parseDirectorySearchQuery({ limit: "0" })).toThrowError(/limit/);
    expect(() => parseDirectorySearchQuery({ limit: "1.5" })).toThrowError(/limit/);
  });

  it("parses direct chat bodies and requires an identifier", () => {
    expect(
      parseDirectChatRequest({
        user_id: " U1 ",
        username: " alice ",
        title: " Alice ",
      }),
    ).toEqual({ user_id: "U1", username: "alice", title: "Alice" });
    expect(parseDirectChatRequest({ phone: "+15551234567" })).toEqual({
      phone: "+15551234567",
    });
    expect(() => parseDirectChatRequest({})).toThrowError(/one of/);
    expect(() => parseDirectChatRequest({ username: "" })).toThrowError(/one of/);
    expect(() => parseDirectChatRequest(null)).toThrowError(/JSON object/);
    expect(() => parseDirectChatRequest({ user_id: 123 })).toThrowError(/user_id/);
    expect(() =>
      parseDirectChatRequest({ phone: "+15551234567", username: "alice" }),
    ).toThrowError(/phone cannot be combined/);
  });
});

/* ------------------------------------------------------------------------- */
/* HTTP routes                                                               */
/* ------------------------------------------------------------------------- */

describe("directory and direct chat HTTP routes", () => {
  const ACCOUNT_ID = "3a1c0000-0000-4000-8000-000000000301";
  const UNKNOWN_ACCOUNT_ID = "3a1c0000-0000-4000-8000-000000000399";

  async function startMockAccount(
    app: ReturnType<typeof buildServer>,
    collector: EventCollector,
    accountId: string,
  ): Promise<void> {
    const started = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/start`,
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
  }

  it("serves directory search and direct chat creation", async () => {
    const app = buildServer(testConfig());
    const collector = await startEventCollector();
    try {
      await startMockAccount(app, collector, ACCOUNT_ID);
      const search = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=alice&limit=1`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(search.statusCode).toBe(200);
      const searchBody = search.json() as {
        status: string;
        contacts: Array<Record<string, unknown>>;
      };
      expect(searchBody.status).toBe("ok");
      expect(searchBody.contacts).toHaveLength(1);
      expect(searchBody.contacts[0]).toMatchObject({
        remote_id: "mock-telegram-direct-alice",
        user_id: "mock-telegram-alice",
        title: "Mock Alice",
        username: "alice",
        existing_chat: true,
      });

      const direct = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { username: "bob" },
      });
      expect(direct.statusCode).toBe(200);
      const directBody = direct.json() as {
        status: string;
        created: boolean;
        chat: { remote_id: string; title: string; username?: string };
      };
      expect(directBody.status).toBe("ok");
      expect(directBody.created).toBe(true);
      expect(directBody.chat.remote_id).toBe("mock-telegram-direct-bob");
      expect(directBody.chat.username).toBe("bob");

      // The returned remote_id is directly usable by the existing send route.
      const sent = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: directBody.chat.remote_id,
          kind: "text",
          text: "hello",
        },
      });
      expect(sent.statusCode).toBe(200);
      expect(sent.json()).toMatchObject({ remote_message_id: expect.any(String) });
    } finally {
      await app.close();
      await collector.close();
    }
  });

  it("returns structured errors for invalid input and unknown accounts", async () => {
    const app = buildServer(testConfig());
    const collector = await startEventCollector();
    try {
      await startMockAccount(app, collector, ACCOUNT_ID);
      const badLimit = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?limit=99`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(badLimit.statusCode).toBe(400);
      expect(badLimit.json()).toEqual({
        error: { code: "invalid_request", message: expect.any(String) },
      });

      const missingId = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: {},
      });
      expect(missingId.statusCode).toBe(400);
      expect(missingId.json().error.code).toBe("invalid_request");

      const unknown = await app.inject({
        method: "GET",
        url: `/accounts/${UNKNOWN_ACCOUNT_ID}/directory/search?q=alice`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(unknown.statusCode).toBe(404);
      expect(unknown.json().error.code).toBe("not_found");

      const unauthorized = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=alice`,
        headers: { "x-bridge-token": "wrong" },
      });
      expect(unauthorized.statusCode).toBe(401);
    } finally {
      await app.close();
      await collector.close();
    }
  });

  it("maps unsupported sources to unsupported_source", async () => {
    const accountId = "3a1c0000-0000-4000-8000-000000000302";
    const app = buildServer(testConfig({ mockBridges: true }), {
      adapters: {
        telegram: {
          source: "telegram",
          createSession: (context) =>
            new (class extends BaseChatSession {
              async start(): Promise<void> {
                this.setConnected("bot", "bot");
              }
              async stop(): Promise<void> {
                this.setDisconnected();
              }
            })(context),
        },
      },
    });
    const collector = await startEventCollector();
    try {
      await startMockAccount(app, collector, accountId);
      const search = await app.inject({
        method: "GET",
        url: `/accounts/${accountId}/directory/search?q=alice`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(search.statusCode).toBe(501);
      expect(search.json().error.code).toBe("unsupported_source");

      const direct = await app.inject({
        method: "POST",
        url: `/accounts/${accountId}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { username: "alice" },
      });
      expect(direct.statusCode).toBe(501);
      expect(direct.json().error.code).toBe("unsupported_source");
    } finally {
      await app.close();
      await collector.close();
    }
  });

  it("keeps mock directory/direct semantics and validation consistent", async () => {
    const app = buildServer(testConfig());
    const collector = await startEventCollector();
    try {
      await startMockAccount(app, collector, ACCOUNT_ID);
      const empty = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=&limit=20`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(empty.statusCode).toBe(200);
      expect(empty.json().contacts).toEqual([
        {
          remote_id: "mock-telegram-direct-alice",
          user_id: "mock-telegram-alice",
          title: "Mock Alice",
          username: "alice",
          existing_chat: true,
        },
      ]);

      const bob = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=bob`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(bob.statusCode).toBe(200);
      expect(bob.json().contacts).toEqual([
        { user_id: "mock-telegram-bob", title: "Mock Bob", username: "bob" },
      ]);

      const q256 = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=${"a".repeat(256)}`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(q256.statusCode).toBe(200);
      expect(q256.json().contacts).toEqual([]);
      const q257 = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=${"a".repeat(257)}`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(q257.statusCode).toBe(400);
      expect(q257.json().error.code).toBe("invalid_request");

      const phone = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { phone: "+15551234567" },
      });
      expect(phone.statusCode).toBe(501);
      expect(phone.json().error.code).toBe("unsupported");

      const conflictingPhone = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { phone: "+15551234567", username: "bob" },
      });
      expect(conflictingPhone.statusCode).toBe(400);
      expect(conflictingPhone.json().error.code).toBe("invalid_request");

      const malformed = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN, "content-type": "application/json" },
        payload: "{not json",
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.json().error.code).toBe("bad_request");

      const nullBody = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN, "content-type": "application/json" },
        payload: "null",
      });
      expect(nullBody.statusCode).toBe(400);
      expect(nullBody.json().error.code).toBe("invalid_request");

      const special = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { username: "alice & bob?#/x" },
      });
      expect(special.statusCode).toBe(200);
      expect(special.json().created).toBe(true);
      expect(special.json().chat.remote_id).toBe("mock-telegram-direct-alice-bob-x");
    } finally {
      await app.close();
      await collector.close();
    }
  });

  it("routes mock directory/direct calls per account", async () => {
    const APPLE = "3a1c0000-0000-4000-8000-000000000311";
    const BANANA = "3a1c0000-0000-4000-8000-000000000312";
    const app = buildServer(testConfig());
    const collector = await startEventCollector();
    const start = async (accountId: string, source: Source) => {
      const response = await app.inject({
        method: "POST",
        url: `/accounts/${accountId}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          source,
          user_id: USER_ID,
          event_url: collector.url,
          internal_base_url: collector.url,
          credentials: {},
        },
      });
      expect(response.statusCode).toBe(200);
    };
    try {
      await start(APPLE, "telegram");
      await start(BANANA, "discord");
      const appleSearch = await app.inject({
        method: "GET",
        url: `/accounts/${APPLE}/directory/search?q=bob`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(appleSearch.json().contacts[0].user_id).toBe("mock-telegram-bob");
      const bananaSearch = await app.inject({
        method: "GET",
        url: `/accounts/${BANANA}/directory/search?q=bob`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(bananaSearch.json().contacts[0].user_id).toBe("mock-discord-bob");
      const appleDirect = await app.inject({
        method: "POST",
        url: `/accounts/${APPLE}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { username: "bob" },
      });
      expect(appleDirect.json().chat.remote_id).toBe("mock-telegram-direct-bob");
      const bananaDirect = await app.inject({
        method: "POST",
        url: `/accounts/${BANANA}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { username: "bob" },
      });
      expect(bananaDirect.json().chat.remote_id).toBe("mock-discord-direct-bob");
    } finally {
      await app.close();
      await collector.close();
    }
  });

  it("maps 429/501/502 errors to consistent HTTP envelopes", async () => {
    const failing = (
      source: Source,
      error: Error,
    ) => ({
      source,
      createSession: (context: AdapterContext) =>
        new (class extends BaseChatSession {
          async start(): Promise<void> {
            this.setConnected("bot", "bot");
          }
          async stop(): Promise<void> {
            this.setDisconnected();
          }
          override async searchDirectory(): Promise<never> {
            throw error;
          }
          override async resolveDirectChat(): Promise<never> {
            throw error;
          }
        })(context),
    });
    const app = buildServer(testConfig({ mockBridges: true }), {
      adapters: {
        telegram: failing("telegram", new RateLimitedError()),
        discord: failing("discord", new UnsupportedError()),
        slack: failing("slack", new BridgeUnavailableError("timeout", 502)),
      },
    });
    const collector = await startEventCollector();
    const cases: Array<{ id: string; source: Source; status: number; code: string }> = [
      {
        id: "3a1c0000-0000-4000-8000-000000000321",
        source: "telegram",
        status: 429,
        code: "rate_limited",
      },
      {
        id: "3a1c0000-0000-4000-8000-000000000322",
        source: "discord",
        status: 501,
        code: "unsupported",
      },
      {
        id: "3a1c0000-0000-4000-8000-000000000323",
        source: "slack",
        status: 502,
        code: "bridge_unavailable",
      },
    ];
    try {
      for (const item of cases) {
        const started = await app.inject({
          method: "POST",
          url: `/accounts/${item.id}/start`,
          headers: { "x-bridge-token": TOKEN },
          payload: {
            source: item.source,
            user_id: USER_ID,
            event_url: collector.url,
            internal_base_url: collector.url,
            credentials: {},
          },
        });
        expect(started.statusCode).toBe(200);
        const search = await app.inject({
          method: "GET",
          url: `/accounts/${item.id}/directory/search?q=x`,
          headers: { "x-bridge-token": TOKEN },
        });
        expect(search.statusCode).toBe(item.status);
        expect(search.json().error.code).toBe(item.code);
        const direct = await app.inject({
          method: "POST",
          url: `/accounts/${item.id}/chats/direct`,
          headers: { "x-bridge-token": TOKEN },
          payload: { username: "bob" },
        });
        expect(direct.statusCode).toBe(item.status);
        expect(direct.json().error.code).toBe(item.code);
      }
    } finally {
      await app.close();
      await collector.close();
    }
  });
});

/* ------------------------------------------------------------------------- */
/* Discord                                                                   */
/* ------------------------------------------------------------------------- */

interface DiscordUserFixture {
  id: string;
  username: string;
  global_name?: string;
  bot?: boolean;
  avatar?: string;
}

function discordDmChannel(
  channelId: string,
  user: DiscordUserFixture,
): Record<string, unknown> {
  return {
    id: channelId,
    type: 1,
    recipients: [user],
  };
}

describe("Discord directory and direct chats", () => {
  const alice: DiscordUserFixture = {
    id: "2001",
    username: "alice",
    global_name: "Alice",
    avatar: "abc123",
  };
  const bob: DiscordUserFixture = { id: "2002", username: "bob" };
  const botUser: DiscordUserFixture = { id: "2003", username: "helper", bot: true };

  function discordRoutes(calls: CapturedCall[]): void {
    stubFetch((url, init, method) => {
      void init;
      void method;
      if (url.endsWith("/users/@me/channels") && method === "GET") {
        return { json: [discordDmChannel("dm-alice", alice), discordDmChannel("dm-group", bob)] };
      }
      if (url.endsWith("/users/@me/guilds")) {
        return { json: [{ id: "g1" }, { id: "g2" }, { id: "g3" }] };
      }
      if (url.includes("/guilds/g1/members/search")) {
        return {
          json: [
            { user: alice },
            { user: bob },
            { user: botUser },
            { user: alice },
          ],
        };
      }
      if (url.includes("/guilds/g2/members/search")) {
        return { json: [{ user: { id: "2004", username: "carol", global_name: "Carol" } }] };
      }
      if (url.includes("/guilds/g3/members/search")) {
        return { status: 403, json: { code: 50001, message: "Missing Access" } };
      }
      if (url.endsWith("/users/@me/channels") && method === "POST") {
        return {
          status: 201,
          json: discordDmChannel("dm-new-carol", {
            id: "2004",
            username: "carol",
            global_name: "Carol",
          }),
        };
      }
      if (method === "POST" && url.includes("/channels/dm-new-carol/messages")) {
        return { json: { id: "msg-1" } };
      }
      if (url.endsWith("/channels/dm-bob")) {
        return { json: discordDmChannel("dm-bob", bob) };
      }
      return undefined;
    });
    void calls;
  }

  it("searches existing DMs and guild members with filtering and limits", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") {
        return { json: [discordDmChannel("dm-alice", alice), discordDmChannel("dm-bob", bob)] };
      }
      if (url.endsWith("/users/@me/guilds")) {
        return { json: [{ id: "g1" }] };
      }
      if (url.includes("/guilds/g1/members/search")) {
        return {
          json: [{ user: alice }, { user: bob }, { user: botUser }, { user: alice }],
        };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.searchDirectory({ q: "", limit: 5 });
    expect(result.contacts).toEqual([
      {
        remote_id: "dm-alice",
        user_id: "2001",
        title: "Alice",
        username: "alice",
        avatar_url: "https://cdn.discordapp.com/avatars/2001/abc123.png?size=128",
        existing_chat: true,
      },
      {
        remote_id: "dm-bob",
        user_id: "2002",
        title: "bob",
        username: "bob",
        existing_chat: true,
      },
    ]);
    expect(calls.some((call) => call.url.includes("/guilds/"))).toBe(false);

    const searched = await session.searchDirectory({ q: "alice", limit: 5 });
    // Existing Alice matches the query; Bob comes from guild search and is
    // deduped with his existing DM; the bot is skipped.
    expect(searched.contacts.map((contact) => contact.user_id)).toEqual(["2001", "2002"]);
    expect(searched.contacts[0]).toMatchObject({
      remote_id: "dm-alice",
      existing_chat: true,
    });
    expect(searched.contacts[1]).toMatchObject({
      remote_id: "dm-bob",
      username: "bob",
      existing_chat: true,
    });

    const limited = await session.searchDirectory({ q: "alice", limit: 1 });
    expect(limited.contacts).toHaveLength(1);
    expect(limited.contacts[0]?.user_id).toBe("2001");
  });

  it("returns a guild member without remote_id when no DM exists yet", async () => {
    stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      if (url.includes("/guilds/g1/members/search")) {
        return { json: [{ user: bob }, { user: botUser }] };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.searchDirectory({ q: "bob", limit: 10 });
    expect(result.contacts).toEqual([
      { user_id: "2002", title: "bob", username: "bob" },
    ]);
  });

  it("returns existing DM for remote_id without creating a channel", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") {
        return { json: [discordDmChannel("dm-alice", alice)] };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.resolveDirectChat({ remote_id: "dm-alice" });
    expect(result).toEqual({
      chat: {
        remote_id: "dm-alice",
        title: "Alice",
        username: "alice",
        avatar_url: "https://cdn.discordapp.com/avatars/2001/abc123.png?size=128",
      },
      created: false,
    });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("resolves username and creates a DM channel whose id the send path uses", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      if (url.includes("/guilds/g1/members/search")) {
        return { json: [{ user: { id: "2004", username: "carol", global_name: "Carol" } }] };
      }
      if (url.endsWith("/users/@me/channels") && method === "POST") {
        return {
          status: 201,
          json: discordDmChannel("dm-new-carol", {
            id: "2004",
            username: "carol",
            global_name: "Carol",
          }),
        };
      }
      if (method === "POST" && url.includes("/channels/dm-new-carol/messages")) {
        return { json: { id: "msg-9" } };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.resolveDirectChat({ username: "@carol" });
    expect(result).toEqual({
      chat: { remote_id: "dm-new-carol", title: "Carol", username: "carol" },
      created: true,
    });
    const postChannel = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/users/@me/channels"),
    );
    expect(postChannel?.body).toEqual({ recipient_id: "2004" });

    const sent = await session.send({
      remote_id: result.chat.remote_id,
      kind: "text",
      text: "hi",
      media: null,
      poll: null,
      reply_to: null,
      thread_id: null,
      view_once: false,
      ephemeral: false,
    });
    expect(sent.remote_message_id).toBe("msg-9");
    expect(
      calls.some(
        (call) =>
          call.method === "POST" && call.url.includes("/channels/dm-new-carol/messages"),
      ),
    ).toBe(true);
  });

  it("treats a remote_id user id as a recipient and supports phone-only rejection", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/channels") && method === "POST") {
        return {
          status: 201,
          json: discordDmChannel("dm-bob", { id: "2002", username: "bob" }),
        };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.resolveDirectChat({ remote_id: "2002" });
    expect(result.chat.remote_id).toBe("dm-bob");
    expect(result.created).toBe(true);
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toEqual({ recipient_id: "2002" });

    await expect(
      session.resolveDirectChat({ phone: "+15551234567" }),
    ).rejects.toMatchObject({ code: "unsupported", statusCode: 501 });
    await expect(
      session.resolveDirectChat({ username: "nobody", title: "x" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("falls back gracefully when user-mode member search is forbidden", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") {
        return { json: [discordDmChannel("dm-alice", alice)] };
      }
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }, { id: "g2" }] };
      if (url.includes("/members/search")) {
        return { status: 403, json: { code: 50001, message: "Missing Access" } };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { mode: "user", user_token: "discord-user-secret" }),
    );
    const result = await session.searchDirectory({ q: "alice", limit: 10 });
    expect(result.contacts).toHaveLength(1);
    expect(result.contacts[0]?.remote_id).toBe("dm-alice");
    expect(calls.filter((call) => call.url.includes("/members/search"))).toHaveLength(1);
  });

  it("resolves an existing DM channel id from Discord when the DM list is empty", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/channels/dm-old") && method === "GET") {
        return { json: discordDmChannel("dm-old", alice) };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.resolveDirectChat({ remote_id: "dm-old" });
    expect(result.chat).toMatchObject({ remote_id: "dm-old", title: "Alice" });
    expect(result.created).toBe(false);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("reports an idempotent POST returning an already-known DM channel as created:false", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") {
        // DM channel id known from the listing, but without recipients so the
        // early cache lookup by user id cannot resolve it.
        return { json: [{ id: "dm-existing", type: 1 }] };
      }
      if (url.endsWith("/users/@me/channels") && method === "POST") {
        return { status: 200, json: discordDmChannel("dm-existing", alice) };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.resolveDirectChat({ user_id: "2001" });
    expect(result).toEqual({
      chat: {
        remote_id: "dm-existing",
        title: "Alice",
        username: "alice",
        avatar_url: "https://cdn.discordapp.com/avatars/2001/abc123.png?size=128",
      },
      created: false,
    });
    const again = await session.resolveDirectChat({ user_id: "2001" });
    expect(again.created).toBe(false);
    expect(
      calls.filter(
        (call) => call.method === "POST" && call.url.endsWith("/users/@me/channels"),
      ),
    ).toHaveLength(1);
  });

  it("maps Discord 429 to rate_limited without leaking tokens", async () => {
    stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      return { status: 429, json: { code: 0, message: "rate limited" } };
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    await expect(
      session.searchDirectory({ q: "bob", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
    try {
      await session.searchDirectory({ q: "bob2", limit: 5 });
    } catch (error) {
      expect(String(error)).not.toContain("discord-bot-secret");
    }
  });

  it("skips guild search when existing DMs already fill the limit", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") {
        return { json: [discordDmChannel("dm-alice", alice)] };
      }
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      if (url.includes("/guilds/g1/members/search")) return { json: [{ user: bob }] };
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const full = await session.searchDirectory({ q: "alice", limit: 1 });
    expect(full.contacts.map((contact) => contact.user_id)).toEqual(["2001"]);
    expect(calls.some((call) => call.url.includes("/users/@me/guilds"))).toBe(false);
    expect(calls.some((call) => call.url.includes("/members/search"))).toBe(false);

    const partial = await session.searchDirectory({ q: "alice", limit: 2 });
    expect(partial.contacts.map((contact) => contact.user_id)).toEqual(["2001", "2002"]);
    expect(calls.some((call) => call.url.includes("/users/@me/guilds"))).toBe(true);
  });

  it("finds an exact username in a later guild across fuzzy matches", async () => {
    const fuzzy = Array.from({ length: 30 }, (_, index) => ({
      user: {
        id: String(4100 + index),
        username: `target_fan_${index}`,
        global_name: "Target Fan",
      },
    }));
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) {
        return { json: [{ id: "g1" }, { id: "g2" }] };
      }
      if (url.includes("/guilds/g1/members/search")) {
        return {
          json: [
            { user: { id: "4001", username: "wrong", global_name: "target" } },
            ...fuzzy,
          ],
        };
      }
      if (url.includes("/guilds/g2/members/search")) {
        return {
          json: [
            { user: { id: "5001", username: "target", global_name: "Target Real" } },
          ],
        };
      }
      if (url.endsWith("/users/@me/channels") && method === "POST") {
        return {
          status: 201,
          json: discordDmChannel("dm-target", {
            id: "5001",
            username: "target",
            global_name: "Target Real",
          }),
        };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.resolveDirectChat({ username: "@target" });
    expect(result.chat).toMatchObject({
      remote_id: "dm-target",
      username: "target",
      title: "Target Real",
    });
    const post = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/users/@me/channels"),
    );
    expect(post?.body).toEqual({ recipient_id: "5001" });
    const firstGuild = calls.find((call) => call.url.includes("/guilds/g1/members/search"));
    expect(firstGuild?.url).toContain("limit=100");
    expect(calls.some((call) => call.url.includes("/guilds/g2/members/search"))).toBe(true);
  });

  it("skips a 404 guild and continues searching later guilds", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) {
        return { json: [{ id: "g1" }, { id: "g2" }] };
      }
      if (url.includes("/guilds/g1/members/search")) {
        return { status: 404, json: { message: "Unknown Guild" } };
      }
      if (url.includes("/guilds/g2/members/search")) return { json: [{ user: bob }] };
      if (url.endsWith("/users/@me/channels") && method === "POST") {
        return { status: 201, json: discordDmChannel("dm-bob", bob) };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const listed = await session.searchDirectory({ q: "bob", limit: 10 });
    expect(listed.contacts).toEqual([
      { user_id: "2002", title: "bob", username: "bob" },
    ]);
    expect(calls.some((call) => call.url.includes("/guilds/g2/members/search"))).toBe(true);
    const direct = await session.resolveDirectChat({ username: "bob" });
    expect(direct.chat.remote_id).toBe("dm-bob");
  });

  it("maps forbidden username lookup to bridge_unavailable instead of not_found", async () => {
    stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      if (url.includes("/guilds/g1/members/search")) {
        return { status: 403, json: { code: 50001, message: "Missing Access" } };
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    await expect(
      session.resolveDirectChat({ username: "alice" }),
    ).rejects.toMatchObject({ code: "bridge_unavailable", statusCode: 502 });
    const directory = await session.searchDirectory({ q: "alice", limit: 5 });
    expect(directory.contacts).toEqual([]);
  });

  it("maps Discord timeouts to bridge_unavailable", async () => {
    stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      if (url.includes("/guilds/g1/members/search")) {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    await expect(
      session.searchDirectory({ q: "bob", limit: 5 }),
    ).rejects.toMatchObject({ code: "bridge_unavailable", statusCode: 502 });

    stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) {
        throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      }
      return undefined;
    });
    const directSession = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    await expect(
      directSession.resolveDirectChat({ username: "bob" }),
    ).rejects.toMatchObject({ code: "bridge_unavailable", statusCode: 502 });
  });

  it("shares one deadline across guild searches instead of resetting per guild", async () => {
    let now = 1_700_000_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) {
        return { json: [{ id: "g1" }, { id: "g2" }] };
      }
      if (url.includes("/guilds/g1/members/search")) {
        now += 9_000;
        return {
          json: [{ user: { id: "6001", username: "someone_else", global_name: "Other" } }],
        };
      }
      if (url.includes("/guilds/g2/members/search")) {
        return { json: [{ user: { id: "6002", username: "target" } }] };
      }
      return undefined;
    });
    try {
      const session = new DiscordSession(
        contextFor("discord", { bot_token: "discord-bot-secret" }),
      );
      await expect(
        session.resolveDirectChat({ username: "target" }),
      ).rejects.toMatchObject({ code: "bridge_unavailable", statusCode: 502 });
      expect(calls.some((call) => call.url.includes("/guilds/g2/members/search"))).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("encodes special characters in guild member search queries", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.endsWith("/users/@me/channels") && method === "GET") return { json: [] };
      if (url.endsWith("/users/@me/guilds")) return { json: [{ id: "g1" }] };
      if (url.includes("/members/search")) return { json: [] };
      return undefined;
    });
    const session = new DiscordSession(
      contextFor("discord", { bot_token: "discord-bot-secret" }),
    );
    const result = await session.searchDirectory({ q: "alice & bob?#", limit: 5 });
    expect(result.contacts).toEqual([]);
    const search = calls.find((call) => call.url.includes("/members/search"));
    expect(search).toBeDefined();
    expect(search?.url).toContain("query=alice%20%26%20bob%3F%23");
    const parsed = new URL(search?.url ?? "");
    expect(parsed.searchParams.get("query")).toBe("alice & bob?#");
    expect(parsed.searchParams.get("limit")).toBe("5");
  });

  void discordRoutes;
});

/* ------------------------------------------------------------------------- */
/* Slack                                                                     */
/* ------------------------------------------------------------------------- */

describe("Slack directory and direct chats", () => {
  const slackUsers = [
    {
      id: "U1",
      name: "alice",
      real_name: "Alice Real",
      is_bot: false,
      deleted: false,
      profile: {
        display_name: "Alice A",
        real_name: "Alice Real",
        email: "alice@example.com",
        image_72: "https://cdn.slack.com/u1.png",
      },
    },
    {
      id: "U2",
      name: "bob",
      real_name: "Bob",
      is_bot: false,
      deleted: false,
      profile: { display_name: "Bob B", real_name: "Bob" },
    },
    {
      id: "U3",
      name: "helper",
      is_bot: true,
      deleted: false,
      profile: { display_name: "Helper Bot" },
    },
    {
      id: "U4",
      name: "gone",
      is_bot: false,
      deleted: true,
      profile: { display_name: "Gone" },
    },
  ];

  it("lists users, filters bots/deleted, maps existing DMs, paginates and limits", async () => {
    const calls = stubFetch((url, _init, method) => {
      void method;
      if (url.endsWith("/users.list")) {
        const init = _init;
        const body = JSON.parse(String(init.body ?? "{}")) as { cursor?: string };
        if (body.cursor === "page2") {
          return { json: { ok: true, members: slackUsers.slice(2), response_metadata: {} } };
        }
        return {
          json: {
            ok: true,
            members: slackUsers.slice(0, 2),
            response_metadata: { next_cursor: "page2" },
          },
        };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [{ id: "D1", user: "U1", is_im: true }],
            response_metadata: {},
          },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const result = await session.searchDirectory({ q: "alice", limit: 10 });
    expect(result.contacts).toEqual([
      {
        remote_id: "D1",
        user_id: "U1",
        title: "Alice A",
        username: "alice",
        avatar_url: "https://cdn.slack.com/u1.png",
        existing_chat: true,
      },
    ]);
    expect(calls.filter((call) => call.url.endsWith("/users.list"))).toHaveLength(2);
    // Cached: second search within TTL does not re-list users.
    const cached = await session.searchDirectory({ q: "bob", limit: 10 });
    expect(cached.contacts).toEqual([
      { user_id: "U2", title: "Bob B", username: "bob" },
    ]);
    expect(calls.filter((call) => call.url.endsWith("/users.list"))).toHaveLength(2);
    const limited = await session.searchDirectory({ q: "", limit: 1 });
    expect(limited.contacts).toHaveLength(1);
    expect(limited.contacts[0]?.remote_id).toBe("D1");
    expect((await session.searchDirectory({ q: "zzz", limit: 10 })).contacts).toEqual([]);
  });

  it("prioritizes existing DM peers beyond the first user page and result limit", async () => {
    stubFetch((url, init) => {
      if (url.endsWith("/users.list")) {
        const body = JSON.parse(String(init.body ?? "{}")) as { cursor?: string };
        if (body.cursor === "page2") {
          return {
            json: {
              ok: true,
              members: [
                {
                  id: "U9",
                  name: "zoe",
                  is_bot: false,
                  deleted: false,
                  profile: { display_name: "Zoe" },
                },
              ],
              response_metadata: {},
            },
          };
        }
        return {
          json: {
            ok: true,
            members: [
              {
                id: "U8",
                name: "aaron",
                is_bot: false,
                deleted: false,
                profile: { display_name: "Aaron" },
              },
            ],
            response_metadata: { next_cursor: "page2" },
          },
        };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [
              { id: "D9", user: "U9", is_im: true },
              { id: "D10", user: "U10", is_im: true },
            ],
            response_metadata: {},
          },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const limited = await session.searchDirectory({ q: "o", limit: 1 });
    expect(limited.contacts).toEqual([
      {
        remote_id: "D9",
        user_id: "U9",
        title: "Zoe",
        username: "zoe",
        existing_chat: true,
      },
    ]);
    // A DM peer merged from conversations.list but missing from users.list is
    // still matched by its fallback id and sorted ahead of non-DM users.
    const fallback = await session.searchDirectory({ q: "u10", limit: 1 });
    expect(fallback.contacts).toEqual([
      {
        remote_id: "D10",
        user_id: "U10",
        title: "U10",
        existing_chat: true,
      },
    ]);
  });

  it("empty query returns only existing IM peers", async () => {
    stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [{ id: "D1", user: "U1", is_im: true }],
            response_metadata: {},
          },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const result = await session.searchDirectory({ q: "", limit: 20 });
    expect(result.contacts.map((contact) => contact.user_id)).toEqual(["U1"]);
    expect(result.contacts[0]?.existing_chat).toBe(true);
  });

  it("opens a DM for a new user and uses the channel id for sends", async () => {
    const calls = stubFetch((url, _init, method) => {
      void method;
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return { json: { ok: true, channels: [], response_metadata: {} } };
      }
      if (url.endsWith("/conversations.open")) {
        return { json: { ok: true, channel: { id: "D2" } } };
      }
      if (url.endsWith("/chat.postMessage")) {
        return { json: { ok: true, ts: "1700000000.000100" } };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const result = await session.resolveDirectChat({ username: "@bob" });
    expect(result).toEqual({
      chat: { remote_id: "D2", title: "Bob B", username: "bob" },
      created: true,
    });
    const open = calls.find((call) => call.url.endsWith("/conversations.open"));
    expect(open?.body).toEqual({ users: ["U2"] });

    const sent = await session.send({
      remote_id: result.chat.remote_id,
      kind: "text",
      text: "hi",
      media: null,
      poll: null,
      reply_to: null,
      thread_id: null,
      view_once: false,
      ephemeral: false,
    });
    expect(sent.remote_message_id).toBe("1700000000.000100");
    const post = calls.find((call) => call.url.endsWith("/chat.postMessage"));
    expect(post?.body).toMatchObject({ channel: "D2", text: "hi" });
  });

  it("returns an existing DM channel without opening a new one", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [{ id: "D1", user: "U1", is_im: true }],
            response_metadata: {},
          },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const result = await session.resolveDirectChat({ user_id: "U1" });
    expect(result.created).toBe(false);
    expect(result.chat.remote_id).toBe("D1");
    expect(calls.some((call) => call.url.endsWith("/conversations.open"))).toBe(false);
  });

  it("resolves email through users.lookupByEmail", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: [], response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return { json: { ok: true, channels: [], response_metadata: {} } };
      }
      if (url.endsWith("/users.lookupByEmail")) {
        return { json: { ok: true, user: slackUsers[0] } };
      }
      if (url.endsWith("/conversations.open")) {
        return { json: { ok: true, channel: { id: "D9" } } };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const result = await session.resolveDirectChat({ username: "alice@example.com" });
    expect(result.chat.remote_id).toBe("D9");
    expect(calls.some((call) => call.url.endsWith("/users.lookupByEmail"))).toBe(true);
  });

  it("maps Slack rate limits and rejects phone lookup", async () => {
    stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { status: 429, json: { ok: false, error: "ratelimited" } };
      }
      if (url.endsWith("/conversations.list")) {
        return { json: { ok: true, channels: [], response_metadata: {} } };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    await expect(
      session.searchDirectory({ q: "alice", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });

    stubFetch(() => ({ json: { ok: true, channels: [], response_metadata: {} } }));
    const phoneSession = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    await expect(
      phoneSession.resolveDirectChat({ phone: "+15551234567" }),
    ).rejects.toMatchObject({ code: "unsupported", statusCode: 501 });
  });

  it("verifies remote_id and lets username take precedence", async () => {
    const calls = stubFetch((url, init) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return { json: { ok: true, channels: [], response_metadata: {} } };
      }
      if (url.endsWith("/conversations.info")) {
        const body = JSON.parse(String(init.body ?? "{}")) as { channel?: string };
        if (body.channel === "D9") {
          return { json: { ok: true, channel: { id: "D9", is_im: true, user: "U2" } } };
        }
        return { json: { ok: false, error: "channel_not_found" } };
      }
      if (url.endsWith("/conversations.open")) {
        return { json: { ok: true, channel: { id: "D2" } } };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    await expect(
      session.resolveDirectChat({ remote_id: "D999" }),
    ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });
    expect(calls.some((call) => call.url.endsWith("/conversations.open"))).toBe(false);

    const viaUsername = await session.resolveDirectChat({
      username: "@bob",
      remote_id: "D999",
    });
    expect(viaUsername).toEqual({
      chat: { remote_id: "D2", title: "Bob B", username: "bob" },
      created: true,
    });
    const open = calls.find((call) => call.url.endsWith("/conversations.open"));
    expect(open?.body).toEqual({ users: ["U2"] });

    const verified = await session.resolveDirectChat({ remote_id: "D9" });
    expect(verified).toEqual({
      chat: { remote_id: "D9", title: "Bob B", username: "bob" },
      created: false,
    });
    expect(
      calls.filter((call) => call.url.endsWith("/conversations.open")),
    ).toHaveLength(1);
  });

  it("rejects a verified remote_id belonging to a different user when username wins", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [{ id: "D1", user: "U1", is_im: true }],
            response_metadata: {},
          },
        };
      }
      if (url.endsWith("/conversations.open")) {
        return { json: { ok: true, channel: { id: "D2" } } };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const resolved = await session.resolveDirectChat({
      username: "bob",
      remote_id: "D1",
    });
    expect(resolved.chat.remote_id).toBe("D2");
    expect(resolved.created).toBe(true);
    expect(calls.some((call) => call.url.endsWith("/conversations.open"))).toBe(true);
  });

  it("does not treat one opened DM as a complete IM cache", async () => {
    let imListAvailable = false;
    let listCalls = 0;
    stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        listCalls += 1;
        if (!imListAvailable) {
          return { status: 500, json: { ok: false, error: "internal_error" } };
        }
        return {
          json: {
            ok: true,
            channels: [
              { id: "D1", user: "U1", is_im: true },
              { id: "D2", user: "U2", is_im: true },
            ],
            response_metadata: {},
          },
        };
      }
      if (url.endsWith("/conversations.open")) {
        return { json: { ok: true, channel: { id: "D2" } } };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const resolved = await session.resolveDirectChat({ username: "bob" });
    expect(resolved.chat.remote_id).toBe("D2");
    expect(listCalls).toBe(1);
    imListAvailable = true;
    const searched = await session.searchDirectory({ q: "", limit: 20 });
    expect(listCalls).toBe(2);
    expect(searched.contacts.map((contact) => contact.user_id)).toEqual(["U1", "U2"]);
  });

  it("does not cache a failed conversations.list as an empty result", async () => {
    let available = false;
    let listCalls = 0;
    stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        listCalls += 1;
        if (!available) return { status: 500, json: { ok: false, error: "internal_error" } };
        return {
          json: {
            ok: true,
            channels: [{ id: "D1", user: "U1", is_im: true }],
            response_metadata: {},
          },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    expect((await session.searchDirectory({ q: "", limit: 20 })).contacts).toEqual([]);
    available = true;
    const retried = await session.searchDirectory({ q: "", limit: 20 });
    expect(listCalls).toBe(2);
    expect(retried.contacts.map((contact) => contact.user_id)).toEqual(["U1"]);
  });

  it("skips deleted and bot users from IM placeholders", async () => {
    stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return { json: { ok: true, members: slackUsers, response_metadata: {} } };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [
              { id: "D1", user: "U1", is_im: true },
              { id: "D3", user: "U3", is_im: true },
              { id: "D4", user: "U4", is_im: true },
              { id: "D10", user: "U10", is_im: true },
            ],
            response_metadata: {},
          },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    const empty = await session.searchDirectory({ q: "", limit: 20 });
    expect(empty.contacts.map((contact) => contact.user_id)).toEqual(["U1", "U10"]);
    expect((await session.searchDirectory({ q: "gone", limit: 20 })).contacts).toEqual([]);
    expect((await session.searchDirectory({ q: "helper", limit: 20 })).contacts).toEqual([]);
    const fallback = await session.searchDirectory({ q: "u10", limit: 20 });
    expect(fallback.contacts).toEqual([
      { remote_id: "D10", user_id: "U10", title: "U10", existing_chat: true },
    ]);
  });

  it("enforces the Slack user cache TTL on empty queries and profile lookups", async () => {
    let now = 1_700_000_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    let usersCalls = 0;
    let usersListFails = false;
    let usersInfoCalls = 0;
    const member = (display: string) => ({
      id: "U1",
      name: "alice",
      real_name: "Alice",
      is_bot: false,
      deleted: false,
      profile: {
        display_name: display,
        real_name: display,
        email: "alice@example.com",
        image_72: "https://cdn.slack.com/u1.png",
      },
    });
    stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        if (usersListFails) return { status: 403, json: { ok: false, error: "missing_scope" } };
        usersCalls += 1;
        return {
          json: {
            ok: true,
            members: [member(usersCalls === 1 ? "Old Alice" : "New Alice")],
            response_metadata: {},
          },
        };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: {
            ok: true,
            channels: [{ id: "D1", user: "U1", is_im: true }],
            response_metadata: {},
          },
        };
      }
      if (url.endsWith("/conversations.info")) {
        return { json: { ok: true, channel: { id: "D9", is_im: true, user: "U1" } } };
      }
      if (url.endsWith("/users.info")) {
        usersInfoCalls += 1;
        return { json: { ok: true, user: member("Fresh Alice") } };
      }
      return undefined;
    });
    try {
      const session = new SlackSession(
        contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
      );
      const first = await session.searchDirectory({ q: "", limit: 5 });
      expect(first.contacts[0]?.title).toBe("Old Alice");
      expect(usersCalls).toBe(1);
      now += 60_001;
      const second = await session.searchDirectory({ q: "", limit: 5 });
      expect(second.contacts[0]?.title).toBe("New Alice");
      expect(usersCalls).toBe(2);

      now += 60_001;
      usersListFails = true;
      const profile = await session.resolveDirectChat({ remote_id: "D9" });
      expect(profile.chat.title).toBe("Fresh Alice");
      expect(usersInfoCalls).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("caps Slack user and IM pages and refetches an incomplete IM list", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/users.list")) {
        return {
          json: { ok: true, members: [], response_metadata: { next_cursor: "more" } },
        };
      }
      if (url.endsWith("/conversations.list")) {
        return {
          json: { ok: true, channels: [], response_metadata: { next_cursor: "more" } },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    await session.searchDirectory({ q: "alice", limit: 5 });
    expect(calls.filter((call) => call.url.endsWith("/users.list"))).toHaveLength(5);
    expect(calls.filter((call) => call.url.endsWith("/conversations.list"))).toHaveLength(3);
    await session.searchDirectory({ q: "alice", limit: 5 });
    expect(calls.filter((call) => call.url.endsWith("/users.list"))).toHaveLength(5);
    expect(calls.filter((call) => call.url.endsWith("/conversations.list"))).toHaveLength(6);
  });

  it("maps Slack Retry-After 429 and ratelimited payloads to rate_limited", async () => {
    stubFetch((url) => {
      if (url.endsWith("/conversations.list")) {
        return {
          status: 429,
          headers: { "retry-after": "1" },
          json: { ok: false, error: "ratelimited" },
        };
      }
      return undefined;
    });
    const session = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    await expect(
      session.searchDirectory({ q: "alice", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });

    stubFetch((url) => {
      if (url.endsWith("/conversations.list")) {
        return { json: { ok: true, channels: [], response_metadata: {} } };
      }
      if (url.endsWith("/users.list")) {
        return { status: 200, json: { ok: false, error: "ratelimited" } };
      }
      return undefined;
    });
    const lambdaSession = new SlackSession(
      contextFor("slack", { bot_token: "xoxb-secret", app_token: "xapp-secret" }),
    );
    await expect(
      lambdaSession.searchDirectory({ q: "alice", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
  });
});

/* ------------------------------------------------------------------------- */
/* Matrix                                                                    */
/* ------------------------------------------------------------------------- */

describe("Matrix directory and direct chats", () => {
  interface MatrixTestSession extends MatrixSession {
    handleSync(sync: unknown): Promise<void>;
  }

  async function seededMatrixSession(): Promise<MatrixTestSession> {
    const session = new MatrixSession(
      contextFor("matrix", {
        homeserver_url: "https://matrix.example.org",
        access_token: "matrix-secret",
      }),
    ) as MatrixTestSession;
    await session.handleSync({
      account_data: {
        events: [
          {
            type: "m.direct",
            content: {
              "@alice:example.org": ["!dm-alice:example.org"],
            },
          },
        ],
      },
      rooms: {
        join: {
          "!dm-alice:example.org": {
            state: { events: [{ type: "m.room.name", content: { name: "Alice DM" } }] },
            timeline: { events: [] },
            ephemeral: { events: [] },
          },
        },
      },
    });
    return session;
  }

  it("searches the user directory and attaches existing DM room ids", async () => {
    const calls = stubFetch((url, init) => {
      if (url.includes("/_matrix/client/v3/profile/")) {
        return { json: { displayname: "Alice Matrix" } };
      }
      if (url.endsWith("/_matrix/client/v3/user_directory/search")) {
        const body = JSON.parse(String(init.body ?? "{}")) as { search_term: string };
        expect(body.search_term).toBe("ali");
        return {
          json: {
            results: [
              { user_id: "@alice:example.org", display_name: "Alice Matrix" },
              { user_id: "@bob:example.org", display_name: "Bob" },
            ],
            limited: false,
          },
        };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    const result = await session.searchDirectory({ q: "ali", limit: 10 });
    expect(result.contacts).toEqual([
      {
        remote_id: "!dm-alice:example.org",
        user_id: "@alice:example.org",
        title: "Alice Matrix",
        username: "@alice:example.org",
        existing_chat: true,
      },
      {
        user_id: "@bob:example.org",
        title: "Bob",
        username: "@bob:example.org",
      },
    ]);
    const directoryCallsBefore = calls.filter((call) =>
      call.url.endsWith("/user_directory/search"),
    ).length;
    const limited = await session.searchDirectory({ q: "ali", limit: 1 });
    expect(limited.contacts).toHaveLength(1);
    expect(
      calls.filter((call) => call.url.endsWith("/user_directory/search")).length,
    ).toBe(directoryCallsBefore);
  });

  it("empty query returns m.direct peers and survives a disabled user directory", async () => {
    stubFetch((url) => {
      if (url.includes("/profile/")) return { json: { displayname: "Alice Matrix" } };
      if (url.endsWith("/user_directory/search")) {
        return { status: 404, json: { errcode: "M_UNRECOGNIZED" } };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    const empty = await session.searchDirectory({ q: "", limit: 5 });
    expect(empty.contacts).toEqual([
      {
        remote_id: "!dm-alice:example.org",
        user_id: "@alice:example.org",
        title: "Alice Matrix",
        username: "@alice:example.org",
        existing_chat: true,
      },
    ]);

    const fallback = await session.searchDirectory({ q: "alice", limit: 5 });
    expect(fallback.contacts.map((contact) => contact.user_id)).toEqual([
      "@alice:example.org",
    ]);
  });

  it("returns an existing DM room for a user or room id without createRoom", async () => {
    const calls = stubFetch((url) => {
      if (url.includes("/profile/")) return { json: { displayname: "Alice Matrix" } };
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    const byUser = await session.resolveDirectChat({ user_id: "@alice:example.org" });
    expect(byUser).toEqual({
      chat: {
        remote_id: "!dm-alice:example.org",
        title: "Alice Matrix",
        username: "@alice:example.org",
      },
      created: false,
    });
    const byRoom = await session.resolveDirectChat({ remote_id: "!dm-alice:example.org" });
    expect(byRoom.chat.remote_id).toBe("!dm-alice:example.org");
    expect(byRoom.created).toBe(false);
    expect(calls.some((call) => call.url.endsWith("/createRoom"))).toBe(false);
  });

  it("creates a direct room and returns the room id the send path uses", async () => {
    const calls = stubFetch((url, _init, method) => {
      if (url.includes("/profile/")) return { json: { displayname: "New Person" } };
      if (url.endsWith("/_matrix/client/v3/createRoom")) {
        return { json: { room_id: "!newroom:example.org" } };
      }
      if (method === "PUT" && url.includes("/rooms/!newroom%3Aexample.org/send/")) {
        return { json: { event_id: "$event1" } };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    const result = await session.resolveDirectChat({ user_id: "@new:example.org" });
    expect(result).toEqual({
      chat: {
        remote_id: "!newroom:example.org",
        title: "New Person",
        username: "@new:example.org",
      },
      created: true,
    });
    const create = calls.find((call) => call.url.endsWith("/createRoom"));
    expect(create?.body).toEqual({
      is_direct: true,
      invite: ["@new:example.org"],
      preset: "trusted_private_chat",
    });

    const sent = await session.send({
      remote_id: result.chat.remote_id,
      kind: "text",
      text: "hi",
      media: null,
      poll: null,
      reply_to: null,
      thread_id: null,
      view_once: false,
      ephemeral: false,
    });
    expect(sent.remote_message_id).toBe("$event1");
    expect(
      calls.some(
        (call) =>
          call.method === "PUT" &&
          call.url.includes("/rooms/!newroom%3Aexample.org/send/m.room.message/"),
      ),
    ).toBe(true);
  });

  it("refreshes m.direct account data before creating a duplicate room", async () => {
    const calls = stubFetch((url) => {
      if (url.includes("/account_data/m.direct")) {
        return { json: { "@existing:example.org": ["!existing-room:example.org"] } };
      }
      if (url.includes("/profile/")) return { json: { displayname: "Existing Person" } };
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    (session as unknown as { ownUserId: string }).ownUserId = "@me:example.org";
    const result = await session.resolveDirectChat({
      user_id: "@existing:example.org",
    });
    expect(result).toEqual({
      chat: {
        remote_id: "!existing-room:example.org",
        title: "Existing Person",
        username: "@existing:example.org",
      },
      created: false,
    });
    expect(calls.some((call) => call.url.endsWith("/createRoom"))).toBe(false);
  });

  it("resolves localpart usernames through the directory and maps rate limits", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/user_directory/search")) {
        return {
          json: {
            results: [{ user_id: "@carol:example.org", display_name: "Carol" }],
            limited: false,
          },
        };
      }
      if (url.includes("/profile/")) return { json: { displayname: "Carol" } };
      if (url.endsWith("/createRoom")) return { json: { room_id: "!carol:example.org" } };
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    const result = await session.resolveDirectChat({ username: "carol" });
    expect(result.chat.remote_id).toBe("!carol:example.org");
    expect(result.created).toBe(true);

    stubFetch((url) => {
      if (url.endsWith("/user_directory/search")) {
        return { status: 429, json: { errcode: "M_LIMIT_EXCEEDED" } };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const limited = await seededMatrixSession();
    await expect(
      limited.searchDirectory({ q: "carol", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
    void calls;
  });

  it("skips invalid MXIDs in directory results and rejects invalid direct inputs", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/user_directory/search")) {
        return {
          json: {
            results: [
              { user_id: "alice", display_name: "Spoof Plain" },
              { user_id: "@bob", display_name: "No Colon" },
              { user_id: "@:example.org", display_name: "No Localpart" },
              { user_id: "@valid:example.org", display_name: "Valid" },
            ],
            limited: false,
          },
        };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    const result = await session.searchDirectory({ q: "valid", limit: 10 });
    expect(result.contacts).toEqual([
      {
        user_id: "@valid:example.org",
        title: "Valid",
        username: "@valid:example.org",
      },
    ]);
    expect(
      calls.some((call) => call.url.includes("/profile/alice") || call.url.includes("/profile/@bob")),
    ).toBe(false);

    const directCalls = stubFetch((url) => {
      if (url.endsWith("/user_directory/search")) {
        return {
          json: {
            results: [{ user_id: "alice", display_name: "Spoof Plain" }],
            limited: false,
          },
        };
      }
      if (url.includes("/profile/")) return { json: { displayname: "Spoof" } };
      if (url.endsWith("/createRoom")) return { json: { room_id: "!bad:example.org" } };
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const directSession = await seededMatrixSession();
    await expect(
      directSession.resolveDirectChat({ user_id: "alice" }),
    ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });
    await expect(
      directSession.resolveDirectChat({ username: "ali" }),
    ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });
    expect(
      directCalls.some(
        (call) => call.url.includes("/profile/") || call.url.endsWith("/createRoom"),
      ),
    ).toBe(false);
  });

  it("honors is_direct member state for invite-only rooms and pending sync invites", async () => {
    const calls = stubFetch((url) => {
      if (url.includes("/profile/")) return { json: { displayname: "Peer" } };
      if (url.endsWith("/createRoom")) return { json: { room_id: "!new:example.org" } };
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    (session as unknown as { ownUserId: string }).ownUserId = "@me:example.org";
    await session.handleSync({
      rooms: {
        invite: {
          "!invited-dm:example.org": {
            invite_state: {
              events: [
                {
                  type: "m.room.join_rules",
                  content: { join_rule: "invite" },
                },
                {
                  type: "m.room.member",
                  state_key: "@me:example.org",
                  sender: "@inviter:example.org",
                  content: { membership: "invite", is_direct: true },
                },
              ],
            },
          },
          "!private-room:example.org": {
            invite_state: {
              events: [
                { type: "m.room.join_rules", content: { join_rule: "invite" } },
                {
                  type: "m.room.member",
                  state_key: "@me:example.org",
                  sender: "@stranger:example.org",
                  content: { membership: "invite" },
                },
              ],
            },
          },
        },
        join: {
          "!pending-peer:example.org": {
            state: {
              events: [
                { type: "m.room.join_rules", content: { join_rule: "invite" } },
                {
                  type: "m.room.member",
                  state_key: "@peer:example.org",
                  sender: "@me:example.org",
                  content: { membership: "invite", is_direct: true },
                },
              ],
            },
            timeline: { events: [] },
            ephemeral: { events: [] },
          },
        },
      },
    });

    const directory = await session.searchDirectory({ q: "", limit: 10 });
    expect(directory.contacts.map((contact) => contact.user_id)).toEqual([
      "@alice:example.org",
      "@inviter:example.org",
      "@peer:example.org",
    ]);

    const inviter = await session.resolveDirectChat({ user_id: "@inviter:example.org" });
    expect(inviter.chat.remote_id).toBe("!invited-dm:example.org");
    expect(inviter.created).toBe(false);
    const peer = await session.resolveDirectChat({ user_id: "@peer:example.org" });
    expect(peer.chat.remote_id).toBe("!pending-peer:example.org");
    expect(peer.created).toBe(false);
    expect(calls.some((call) => call.url.endsWith("/createRoom"))).toBe(false);
    const stranger = await session.resolveDirectChat({ user_id: "@stranger:example.org" });
    expect(stranger.chat.remote_id).toBe("!new:example.org");
    expect(stranger.created).toBe(true);
  });

  it("coalesces concurrent direct-chat resolves into one createRoom call", async () => {
    let createCalls = 0;
    const calls = stubFetch(async (url) => {
      if (url.includes("/profile/")) return { json: { displayname: "Race Person" } };
      if (url.includes("/account_data/m.direct")) {
        return { status: 404, json: { errcode: "M_NOT_FOUND" } };
      }
      if (url.endsWith("/createRoom")) {
        createCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return { json: { room_id: "!race:example.org" } };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    (session as unknown as { ownUserId: string }).ownUserId = "@me:example.org";
    const [first, second] = await Promise.all([
      session.resolveDirectChat({ user_id: "@race:example.org" }),
      session.resolveDirectChat({ user_id: "@race:example.org" }),
    ]);
    expect(first.chat.remote_id).toBe("!race:example.org");
    expect(second.chat.remote_id).toBe("!race:example.org");
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(createCalls).toBe(1);
    expect(calls.filter((call) => call.url.endsWith("/createRoom"))).toHaveLength(1);
  });

  it("fails closed when the m.direct refresh fails instead of creating a duplicate", async () => {
    let createCalls = 0;
    stubFetch((url) => {
      if (url.includes("/profile/")) return { json: { displayname: "Person" } };
      if (url.includes("/account_data/m.direct")) {
        return { status: 500, json: { errcode: "M_UNKNOWN" } };
      }
      if (url.endsWith("/createRoom")) {
        createCalls += 1;
        return { json: { room_id: "!dup:example.org" } };
      }
      return { status: 404, json: { errcode: "M_NOT_FOUND" } };
    });
    const session = await seededMatrixSession();
    (session as unknown as { ownUserId: string }).ownUserId = "@me:example.org";
    await expect(
      session.resolveDirectChat({ user_id: "@fresh:example.org" }),
    ).rejects.toMatchObject({ code: "bridge_unavailable", statusCode: 502 });
    expect(createCalls).toBe(0);
  });

  it("rejects phone lookup", async () => {
    stubFetch(() => ({ status: 404, json: { errcode: "M_NOT_FOUND" } }));
    const session = await seededMatrixSession();
    await expect(
      session.resolveDirectChat({ phone: "+15551234567" }),
    ).rejects.toMatchObject({ code: "unsupported", statusCode: 501 });
  });
});

/* ------------------------------------------------------------------------- */
/* Telegram user                                                             */
/* ------------------------------------------------------------------------- */

class DirectoryTelegramUserClient implements TelegramUserClient {
  readonly dialogs: TelegramUserDialog[] = [
    {
      id: "1234",
      title: "Alice TG",
      kind: "direct",
      unreadCount: 0,
      lastMessage: null,
      lastMessageAt: null,
      username: "alice_tg",
      phone: "+15550001111",
    },
    {
      id: "-100999",
      title: "Group",
      kind: "group",
      unreadCount: 0,
      lastMessage: null,
      lastMessageAt: null,
    },
  ];
  searchResult: TelegramUserLookup[] = [
    { id: "5678", title: "Bob TG", username: "bob_tg" },
    { id: "7777", title: "Bot", bot: true },
  ];
  resolveResult: TelegramUserLookup | null = null;
  resolveInputs: Array<{ id?: string; username?: string; phone?: string }> = [];
  searchError: unknown = null;
  sent = 0;

  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async logOut(): Promise<void> {}
  async getMe(): Promise<{ id: string; displayName: string | null }> {
    return { id: "4242", displayName: "Me" };
  }
  async getDialogs(limit: number): Promise<TelegramUserDialog[]> {
    return this.dialogs.slice(0, limit);
  }
  async getHistory(): Promise<unknown[]> {
    return [];
  }
  addHandlers(): void {}
  saveSession(): string {
    return "fake";
  }
  async sendCode(): Promise<{ phoneCodeHash: string }> {
    return { phoneCodeHash: "h" };
  }
  async signIn(): Promise<void> {}
  async checkPassword(): Promise<void> {}
  async sendText(): Promise<{ id: string; timestamp: string }> {
    this.sent += 1;
    return { id: "1", timestamp: "2026-01-01T00:00:00.000Z" };
  }
  async sendMedia(): Promise<{ id: string; timestamp: string }> {
    this.sent += 1;
    return { id: "1", timestamp: "2026-01-01T00:00:00.000Z" };
  }
  async editText(): Promise<void> {}
  async deleteMessages(): Promise<void> {}
  async markRead(): Promise<void> {}
  async setTyping(): Promise<void> {}
  async setMute(): Promise<void> {}
  async setReaction(): Promise<void> {}
  async vote(): Promise<void> {}
  async downloadMedia(): Promise<null> {
    return null;
  }
  async searchDirectory(query: string, limit: number): Promise<TelegramUserLookup[]> {
    if (this.searchError !== null) throw this.searchError;
    void query;
    return this.searchResult.slice(0, limit);
  }
  async resolveDirectoryUser(input: {
    id?: string;
    username?: string;
    phone?: string;
  }): Promise<TelegramUserLookup | null> {
    this.resolveInputs.push(input);
    return this.resolveResult;
  }
}

function telegramUserCredentials(): Record<string, unknown> {
  return {
    mode: "user",
    phone: "+15551234567",
    api_id: 123456,
    api_hash: "hash",
    session: "session-string",
  };
}

function telegramUserSession(client: DirectoryTelegramUserClient): TelegramUserSession {
  const factory: TelegramUserClientFactory = () => client;
  return new TelegramUserSession(
    contextFor("telegram", telegramUserCredentials()),
    { clientFactory: factory },
  );
}

describe("Telegram user directory and direct chats", () => {
  it("returns cached direct dialogs, merges search results, skips bots, limits", async () => {
    const client = new DirectoryTelegramUserClient();
    const session = telegramUserSession(client);
    await session.start();

    const empty = await session.searchDirectory({ q: "", limit: 10 });
    expect(empty.contacts).toEqual([
      {
        remote_id: "1234",
        user_id: "1234",
        title: "Alice TG",
        username: "alice_tg",
        phone: "+15550001111",
        existing_chat: true,
      },
    ]);

    const shared = await session.searchDirectory({ q: "a", limit: 10 });
    expect(shared.contacts.map((contact) => contact.user_id)).toEqual(["1234", "5678"]);
    expect(shared.contacts[0]?.existing_chat).toBe(true);
    expect(shared.contacts[1]).toEqual({
      remote_id: "5678",
      user_id: "5678",
      title: "Bob TG",
      username: "bob_tg",
    });

    const limited = await session.searchDirectory({ q: "a", limit: 1 });
    expect(limited.contacts.map((contact) => contact.user_id)).toEqual(["1234"]);
    await session.stop();
  });

  it("resolves existing dialogs and new users/phones without sending messages", async () => {
    const client = new DirectoryTelegramUserClient();
    const session = telegramUserSession(client);
    await session.start();

    const existing = await session.resolveDirectChat({ user_id: "1234" });
    expect(existing).toEqual({
      chat: {
        remote_id: "1234",
        title: "Alice TG",
        username: "alice_tg",
        phone: "+15550001111",
      },
      created: false,
    });

    client.resolveResult = { id: "5678", title: "Bob TG", username: "bob_tg" };
    const byUsername = await session.resolveDirectChat({ username: "bob_tg" });
    expect(byUsername).toEqual({
      chat: { remote_id: "5678", title: "Bob TG", username: "bob_tg" },
      created: true,
    });
    expect(client.resolveInputs.at(-1)).toEqual({ username: "bob_tg" });

    client.resolveResult = {
      id: "9999",
      title: "Phone Person",
      phone: "+15552223333",
    };
    const byPhone = await session.resolveDirectChat({ phone: "+15552223333" });
    expect(byPhone.chat.remote_id).toBe("9999");
    expect(byPhone.chat.phone).toBe("+15552223333");
    expect(client.resolveInputs.at(-1)).toEqual({ phone: "+15552223333" });
    expect(client.sent).toBe(0);
    await session.stop();
  });

  it("maps unknown users to not_found and FloodWait to rate_limited", async () => {
    const client = new DirectoryTelegramUserClient();
    const session = telegramUserSession(client);
    await session.start();
    client.resolveResult = null;
    await expect(
      session.resolveDirectChat({ username: "missing" }),
    ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });

    client.searchError = Object.assign(new Error("FLOOD_WAIT_5"), {
      errorMessage: "FLOOD_WAIT_5",
    });
    await expect(
      session.searchDirectory({ q: "bob", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
    await session.stop();
  });

  it("classifies Telegram RPC lookup errors without masking auth failures as not_found", async () => {
    const rpcError = (code: string): Error =>
      Object.assign(new Error(code), { errorMessage: code });
    const gramClient = (overrides: {
      invoke?: () => Promise<unknown>;
      getEntity?: () => Promise<unknown>;
    }): GramJsUserClient => {
      const client = new GramJsUserClient({ apiId: 123456, apiHash: "hash", session: "" });
      const inner = (client as unknown as {
        client: {
          invoke: () => Promise<unknown>;
          getEntity: () => Promise<unknown>;
        };
      }).client;
      if (overrides.invoke !== undefined) inner.invoke = overrides.invoke;
      if (overrides.getEntity !== undefined) inner.getEntity = overrides.getEntity;
      return client;
    };

    for (const code of [
      "USERNAME_NOT_OCCUPIED",
      "USERNAME_INVALID",
      "PHONE_NOT_OCCUPIED",
      "PHONE_INVALID",
      "USER_ID_INVALID",
      "PEER_ID_INVALID",
    ]) {
      const client = gramClient({
        invoke: async () => {
          throw rpcError(code);
        },
      });
      expect(await client.resolveDirectoryUser({ username: "missing" })).toBeNull();
    }
    const entityClient = gramClient({
      getEntity: async () => {
        throw new Error("Could not find the input entity for 999");
      },
    });
    expect(await entityClient.resolveDirectoryUser({ id: "999" })).toBeNull();

    for (const code of [
      "AUTH_KEY_UNREGISTERED",
      "AUTH_KEY_INVALID",
      "USER_DEACTIVATED",
      "USER_DEACTIVATED_BAN",
      "SESSION_REVOKED",
      "USER_BANNED_IN_CHANNEL",
      "CHAT_WRITE_FORBIDDEN",
      "USER_PRIVACY_RESTRICTED",
    ]) {
      const client = gramClient({
        invoke: async () => {
          throw rpcError(code);
        },
      });
      await expect(
        client.resolveDirectoryUser({ username: "alice" }),
      ).rejects.toMatchObject({ statusCode: 502, upstreamCode: code });
    }
    const limited = gramClient({
      invoke: async () => {
        throw rpcError("FLOOD_WAIT_5");
      },
    });
    await expect(
      limited.resolveDirectoryUser({ username: "alice" }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });

    const authClient = gramClient({
      invoke: async () => {
        throw rpcError("AUTH_KEY_UNREGISTERED");
      },
    });
    authClient.connect = async () => {};
    authClient.disconnect = async () => {};
    authClient.getMe = async () => ({ id: "4242", displayName: "Me" });
    authClient.getDialogs = async () => [];
    authClient.addHandlers = () => {};
    const session = new TelegramUserSession(
      contextFor("telegram", telegramUserCredentials()),
      { clientFactory: () => authClient },
    );
    await session.start();
    await expect(
      session.resolveDirectChat({ username: "alice" }),
    ).rejects.toMatchObject({ statusCode: 502 });
    await session.stop();
  });

  it("filters self, bots and deleted users in GramJS lookups and rejects self/bot resolves", async () => {
    const gramClient = (overrides: {
      invoke?: (request: unknown) => Promise<unknown>;
      getEntity?: (id: unknown) => Promise<unknown>;
    }): GramJsUserClient => {
      const client = new GramJsUserClient({ apiId: 123456, apiHash: "hash", session: "" });
      const inner = (client as unknown as {
        client: {
          getMe: () => Promise<unknown>;
          invoke: (request: unknown) => Promise<unknown>;
          getEntity: (id: unknown) => Promise<unknown>;
        };
      }).client;
      inner.getMe = async () => ({ id: 4242, firstName: "Me" });
      if (overrides.invoke !== undefined) inner.invoke = overrides.invoke;
      if (overrides.getEntity !== undefined) inner.getEntity = overrides.getEntity;
      return client;
    };

    const searchClient = gramClient({
      invoke: async (request) => {
        const className = (request as { className?: string }).className;
        if (className !== "contacts.Search") return {};
        return {
          users: [
            { id: 4242, firstName: "Me", self: true },
            { id: 7777, firstName: "Bot", bot: true },
            { id: 8888, firstName: "Deleted", deleted: true },
            { id: 5678, firstName: "Bob", username: "bob" },
          ],
        };
      },
    });
    await searchClient.getMe();
    const found = await searchClient.searchDirectory("bob", 10);
    expect(found.map((user) => user.id)).toEqual(["5678"]);

    const botResolved = gramClient({
      invoke: async () => ({
        peer: { userId: 7777 },
        users: [{ id: 7777, firstName: "Bot", bot: true }],
      }),
    });
    await botResolved.getMe();
    expect(await botResolved.resolveDirectoryUser({ username: "somebot" })).toBeNull();

    const deletedResolved = gramClient({
      invoke: async () => ({
        peer: { userId: 8888 },
        users: [{ id: 8888, firstName: "Gone", deleted: true }],
      }),
    });
    await deletedResolved.getMe();
    expect(await deletedResolved.resolveDirectoryUser({ username: "gone" })).toBeNull();

    const selfByName = gramClient({
      invoke: async () => ({
        peer: { userId: 4242 },
        users: [{ id: 4242, firstName: "Me" }],
      }),
    });
    await selfByName.getMe();
    await expect(
      selfByName.resolveDirectoryUser({ username: "me" }),
    ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });

    const selfById = gramClient({
      getEntity: async () => {
        throw new Error("getEntity must not be called for self");
      },
    });
    await selfById.getMe();
    await expect(
      selfById.resolveDirectoryUser({ id: "4242" }),
    ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });

    const botEntity = gramClient({
      getEntity: async () => ({
        id: 7777,
        className: "User",
        firstName: "Bot",
        bot: true,
      }),
    });
    expect(await botEntity.resolveDirectoryUser({ id: "7777" })).toBeNull();
    const deletedEntity = gramClient({
      getEntity: async () => ({
        id: 8888,
        className: "User",
        firstName: "Gone",
        deleted: true,
      }),
    });
    expect(await deletedEntity.resolveDirectoryUser({ id: "8888" })).toBeNull();
  });

  it("rejects bot and self targets from directory lookups in the session", async () => {
    const client = new DirectoryTelegramUserClient();
    client.searchResult = [
      { id: "4242", title: "Me" },
      { id: "7777", title: "Bot", bot: true },
      { id: "5678", title: "Bob" },
    ];
    const session = telegramUserSession(client);
    await session.start();
    const searched = await session.searchDirectory({ q: "nobody", limit: 10 });
    expect(searched.contacts.map((contact) => contact.user_id)).toEqual(["5678"]);

    client.resolveResult = { id: "7777", title: "Bot", bot: true };
    await expect(
      session.resolveDirectChat({ username: "somebot" }),
    ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
    client.resolveResult = { id: "4242", title: "Me" };
    await expect(
      session.resolveDirectChat({ user_id: "4242" }),
    ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
    await session.stop();
  });

  it("maps real GramJS FloodWaitError shapes to rate_limited", async () => {
    const flood = new FloodWaitError({ capture: 17 });
    expect(flood.code).toBe(420);
    expect(isRateLimitedError(flood)).toBe(true);
    expect(isRateLimitedError({ errorMessage: "FLOOD", seconds: 30, code: 420 })).toBe(true);
    expect(isRateLimitedError({ errorMessage: "FLOOD", seconds: 30 })).toBe(true);
    expect(
      isRateLimitedError({
        name: "FloodWaitError",
        seconds: 30,
        message: "A wait of 30 seconds is required",
      }),
    ).toBe(true);
    expect(isRateLimitedError({ message: "FLOOD_WAIT_12" })).toBe(true);
    expect(isRateLimitedError(new Error("flood"))).toBe(false);

    const client = new GramJsUserClient({ apiId: 123456, apiHash: "hash", session: "" });
    const inner = (client as unknown as {
      client: { invoke: (request: unknown) => Promise<unknown> };
    }).client;
    inner.invoke = async () => {
      throw new FloodWaitError({ capture: 7 });
    };
    await expect(
      client.resolveDirectoryUser({ username: "alice" }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });

    const sessionClient = new DirectoryTelegramUserClient();
    sessionClient.searchError = new FloodWaitError({ capture: 5 });
    const session = telegramUserSession(sessionClient);
    await session.start();
    await expect(
      session.searchDirectory({ q: "bob", limit: 5 }),
    ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
    await session.stop();
  });

  it("works with test doubles that do not implement the optional lookup methods", async () => {
    const legacy = new DirectoryTelegramUserClient();
    (legacy as unknown as { searchDirectory?: unknown }).searchDirectory = undefined;
    (legacy as unknown as { resolveDirectoryUser?: unknown }).resolveDirectoryUser = undefined;
    const session = telegramUserSession(legacy);
    await session.start();
    const result = await session.searchDirectory({ q: "alice", limit: 5 });
    expect(result.contacts[0]?.remote_id).toBe("1234");
    const direct = await session.resolveDirectChat({ remote_id: "1234" });
    expect(direct).toEqual({
      chat: {
        remote_id: "1234",
        title: "Alice TG",
        username: "alice_tg",
        phone: "+15550001111",
      },
      created: false,
    });
    const minimal = await session.resolveDirectChat({
      remote_id: "8080",
      title: "Server Known",
    });
    expect(minimal.chat).toEqual({ remote_id: "8080", title: "Server Known" });
    await session.stop();
  });
});

/* ------------------------------------------------------------------------- */
/* Telegram bot                                                              */
/* ------------------------------------------------------------------------- */

describe("Telegram bot directory and direct chats", () => {
  function botMessage(chatId: number, firstName: string, username?: string): unknown {
    return {
      message_id: 1,
      date: 1_700_000_000,
      chat: {
        id: chatId,
        type: "private",
        first_name: firstName,
        ...(username === undefined ? {} : { username }),
      },
      from: { id: chatId, first_name: firstName },
      text: "hi",
    };
  }

  function seedChat(session: TelegramSession, message: unknown): void {
    void (session as unknown as { handleMessage(raw: unknown): Promise<void> }).handleMessage(
      message,
    );
  }

  it("searches observed direct chats and resolves known chat ids", async () => {
    stubFetch((url) => {
      if (url.includes("/botsecret-token/sendMessage")) return { json: { ok: true, result: { message_id: 9 } } };
      return { json: { ok: true, result: [] } };
    });
    const session = new TelegramSession(
      contextFor("telegram", { bot_token: "secret-token" }),
    );
    seedChat(session, botMessage(501, "Bob", "bob_bot_chat"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const empty = await session.searchDirectory({ q: "", limit: 10 });
    expect(empty.contacts).toEqual([
      {
        remote_id: "501",
        user_id: "501",
        title: "bob_bot_chat",
        username: "bob_bot_chat",
        existing_chat: true,
      },
    ]);
    const filtered = await session.searchDirectory({ q: "zzz", limit: 10 });
    expect(filtered.contacts).toEqual([]);

    const known = await session.resolveDirectChat({ remote_id: "501" });
    expect(known).toEqual({
      chat: { remote_id: "501", title: "bob_bot_chat", username: "bob_bot_chat" },
      created: false,
    });
    const byUsername = await session.resolveDirectChat({ username: "@bob_bot_chat" });
    expect(byUsername.chat.remote_id).toBe("501");

    await expect(
      session.resolveDirectChat({ username: "new_person" }),
    ).rejects.toMatchObject({ code: "unsupported_source", statusCode: 501 });
    await expect(
      session.resolveDirectChat({ phone: "+15550001111" }),
    ).rejects.toMatchObject({ code: "unsupported_source", statusCode: 501 });
    await expect(
      session.resolveDirectChat({ remote_id: "999" }),
    ).rejects.toMatchObject({ code: "unsupported_source", statusCode: 501 });
  });

  it("returns no directory entries before any chat is observed", async () => {
    const session = new TelegramSession(
      contextFor("telegram", { bot_token: "secret-token" }),
    );
    expect((await session.searchDirectory({ q: "", limit: 20 })).contacts).toEqual([]);
  });
});

/* ------------------------------------------------------------------------- */
/* Error helper behavior                                                     */
/* ------------------------------------------------------------------------- */

describe("error envelopes", () => {
  it("exposes rate_limited and unsupported_source as bridge errors", () => {
    expect(new RateLimitedError().statusCode).toBe(429);
    expect(new RateLimitedError().code).toBe("rate_limited");
    expect(new UnsupportedSourceError().statusCode).toBe(501);
    expect(new UnsupportedSourceError().code).toBe("unsupported_source");
  });
});
