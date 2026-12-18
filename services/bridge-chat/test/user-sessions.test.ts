//Co-created by ai DeepSeek V4.1 Flash 1017
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdapterContext } from "../src/adapters/base.js";
import { DiscordSession, discordChatKind } from "../src/adapters/discord.js";
import { MatrixSession } from "../src/adapters/matrix.js";
import { SlackSession } from "../src/adapters/slack.js";
import type { LoggerLike } from "../src/events.js";
import type { Source } from "../src/types.js";
import { testConfig, waitFor } from "./helpers.js";

interface FakeSocketState {
  sockets: Array<{
    url: string;
    readyState: number;
    sent: string[];
    emit: (event: string, ...args: unknown[]) => void;
    close: () => void;
  }>;
}

const wsState = vi.hoisted((): FakeSocketState => ({ sockets: [] }));

vi.mock("ws", () => {
  class FakeWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    readyState = 1;
    readonly sent: string[] = [];
    private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

    constructor(readonly url: string) {
      wsState.sockets.push(this as unknown as FakeSocketState["sockets"][number]);
    }

    on(event: string, listener: (...args: unknown[]) => void): this {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
      return this;
    }

    send(data: string): void {
      this.sent.push(data);
    }

    close(): void {
      if (this.readyState === FakeWebSocket.CLOSED) return;
      this.readyState = FakeWebSocket.CLOSED;
      this.emit("close");
    }

    emit(event: string, ...args: unknown[]): void {
      for (const listener of this.listeners.get(event) ?? []) listener(...args);
    }
  }
  return { default: FakeWebSocket, WebSocket: FakeWebSocket };
});

interface RouteResult {
  status?: number;
  json?: unknown;
}

interface CapturedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function installFetch(route: (url: string) => RouteResult | undefined): CapturedCall[] {
  const calls: CapturedCall[] = [];
  const impl = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    let body: unknown = init.body;
    if (typeof init.body === "string" && init.body.trimStart().startsWith("{")) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, method: init.method ?? "GET", headers, body });
    const result = route(url) ?? { status: 404, json: { ok: false, error: "not_found" } };
    const status = result.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(),
      json: async () => result.json ?? null,
    } as unknown as Response;
  };
  vi.stubGlobal("fetch", impl);
  return calls;
}

interface CapturedEvent {
  type: string;
  data: Record<string, unknown>;
}

function makeContext(
  source: Source,
  credentials: Record<string, unknown>,
): { context: AdapterContext; events: CapturedEvent[] } {
  const events: CapturedEvent[] = [];
  const logger: LoggerLike = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
  };
  const context: AdapterContext = {
    accountId: "acc-1",
    userId: "user-1",
    source,
    credentials,
    eventUrl: "http://127.0.0.1:9/internal/bridge/events",
    internalBaseUrl: "http://127.0.0.1:9",
    config: testConfig(),
    logger,
    media: {
      uploadMedia: async () => null,
      fetchMedia: async () => {
        throw new Error("media is not used in these tests");
      },
    } as unknown as AdapterContext["media"],
    emit: ((type: string, data: unknown) => {
      events.push({ type, data: data as Record<string, unknown> });
    }) as AdapterContext["emit"],
  };
  return { context, events };
}

function messageEvents(events: CapturedEvent[]): CapturedEvent[] {
  return events.filter((event) => event.type === "message");
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  wsState.sockets.length = 0;
});

describe("slack user sessions", () => {
  it("keeps bot mode on the app token and Socket Mode", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/auth.test")) {
        return { json: { ok: true, user_id: "U0BOT", bot_id: "B1", user: "ppipac", team: "acme" } };
      }
      if (url.endsWith("/apps.connections.open")) {
        return { json: { ok: true, url: "wss://socket-mode.example" } };
      }
      return undefined;
    });
    const { context } = makeContext("slack", {
      bot_token: "xoxb-bot-token",
      app_token: "xapp-app-token",
    });
    const session = new SlackSession(context);
    await session.start();
    try {
      const auth = calls.find((call) => call.url.endsWith("/auth.test"));
      expect(auth?.headers.authorization).toBe("Bearer xoxb-bot-token");
      expect(auth?.headers.cookie).toBeUndefined();
      expect(calls.some((call) => call.url.endsWith("/apps.connections.open"))).toBe(true);
      expect(session.status().state).toBe("connected");
      expect(session.status().remote_account_id).toBe("U0BOT");
    } finally {
      await session.stop();
    }
  });

  it("sends the d cookie and xoxc token on Web API calls", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/chat.postMessage")) return { json: { ok: true, ts: "1700.0001" } };
      return undefined;
    });
    const { context } = makeContext("slack", {
      mode: "user",
      user_token: "xoxc-user-secret",
      cookie: "d=web-session-cookie",
    });
    const session = new SlackSession(context);
    const result = await session.send({ remote_id: "C1", text: "hello" });

    expect(result.remote_message_id).toBe("1700.0001");
    const post = calls.find((call) => call.url.endsWith("/chat.postMessage"));
    expect(post?.headers.authorization).toBe("Bearer xoxc-user-secret");
    expect(post?.headers.cookie).toBe("d=web-session-cookie");
    expect(post?.url).toBe("https://slack.com/api/chat.postMessage");
    expect(JSON.stringify(session.status())).not.toContain("xoxc-user-secret");
    expect(JSON.stringify(session.status())).not.toContain("web-session-cookie");
  });

  it("maps RTM frames to the same events as Socket Mode", async () => {
    installFetch((url) => {
      if (url.endsWith("/auth.test")) {
        return { json: { ok: true, user_id: "U0USER", user: "alice", team: "acme" } };
      }
      if (url.endsWith("/rtm.connect")) return { json: { ok: true, url: "wss://rtm.example" } };
      if (url.endsWith("/conversations.info")) {
        return { json: { ok: true, channel: { name: "general", is_im: false } } };
      }
      if (url.endsWith("/users.info")) {
        return { json: { ok: true, user: { real_name: "Bob", profile: { display_name: "Bob" } } } };
      }
      return undefined;
    });
    const { context, events } = makeContext("slack", {
      mode: "user",
      user_token: "xoxc-user-secret",
      cookie: "web-session-cookie",
    });
    const session = new SlackSession(context);
    await session.start();
    try {
      await waitFor(() => wsState.sockets.length > 0);
      const socket = wsState.sockets[0];
      expect(socket?.url).toBe("wss://rtm.example");
      socket?.emit("message", JSON.stringify({ type: "hello" }));
      socket?.emit(
        "message",
        JSON.stringify({
          type: "message",
          channel: "C1",
          channel_type: "channel",
          user: "U2",
          text: "hi from rtm",
          ts: "1700000000.000100",
        }),
      );
      await waitFor(() => messageEvents(events).length === 1);
      expect(messageEvents(events)[0]?.data).toMatchObject({
        chat: { remote_id: "C1", title: "general", kind: "channel" },
        message: {
          remote_id: "1700000000.000100",
          sender_remote_id: "U2",
          sender_name: "Bob",
          text: "hi from rtm",
          direction: "incoming",
        },
      });
    } finally {
      await session.stop();
    }
  });

  it("falls back to bounded polling and emits an unseen message only once", async () => {
    const polled = {
      type: "message",
      channel: "C1",
      user: "U2",
      text: "polled message",
      ts: "1700000000.000200",
    };
    const calls = installFetch((url) => {
      if (url.endsWith("/auth.test")) {
        return { json: { ok: true, user_id: "U0USER", user: "alice", team: "acme" } };
      }
      if (url.endsWith("/rtm.connect")) {
        return { json: { ok: false, error: "unknown_method" } };
      }
      if (url.endsWith("/conversations.list")) {
        return { json: { ok: true, channels: [{ id: "C1", name: "general" }], response_metadata: { next_cursor: "" } } };
      }
      if (url.endsWith("/conversations.history")) {
        // Slack returns newest-first and this fake deliberately repeats the
        // same message on every poll to prove deduplication works.
        return { json: { ok: true, messages: [polled] } };
      }
      if (url.endsWith("/conversations.info")) {
        return { json: { ok: true, channel: { name: "general", is_im: false } } };
      }
      if (url.endsWith("/users.info")) {
        return { json: { ok: true, user: { real_name: "Bob", profile: { display_name: "Bob" } } } };
      }
      return undefined;
    });
    const { context, events } = makeContext("slack", {
      mode: "user",
      user_token: "xoxc-user-secret",
      cookie: "web-session-cookie",
      poll_interval_ms: 20,
    });
    const session = new SlackSession(context);
    await session.start();
    try {
      await waitFor(() => messageEvents(events).length >= 1);
      await sleep(120);
      expect(messageEvents(events)).toHaveLength(1);
      expect(messageEvents(events)[0]?.data).toMatchObject({
        message: { remote_id: polled.ts, text: "polled message", sender_remote_id: "U2" },
      });
      const historyCalls = calls.filter((call) => call.url.endsWith("/conversations.history"));
      expect(historyCalls.length).toBeGreaterThanOrEqual(2);
      // Falling back is a normal state, not an account error.
      expect(session.status().state).toBe("connected");
      expect(session.status().last_error).toBeNull();
    } finally {
      await session.stop();
    }
  });
});

describe("discord user sessions", () => {
  it("uses a bare Authorization header for user tokens", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/channels/C1/messages")) return { json: { id: "m1" } };
      return undefined;
    });
    const { context } = makeContext("discord", {
      mode: "user",
      user_token: "discord-user-token",
    });
    const session = new DiscordSession(context);
    const result = await session.send({ remote_id: "C1", text: "hello" });
    expect(result.remote_message_id).toBe("m1");

    const post = calls.find((call) => call.url.endsWith("/channels/C1/messages"));
    expect(post?.headers.authorization).toBe("discord-user-token");
    expect(post?.headers.authorization?.startsWith("Bot ")).toBe(false);
    expect(post?.headers["user-agent"]).toMatch(/^Mozilla\/5\.0/);
    expect(JSON.stringify(session.status())).not.toContain("discord-user-token");
  });

  it("keeps the Bot prefix in bot mode", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/channels/C1/messages")) return { json: { id: "m2" } };
      return undefined;
    });
    const { context } = makeContext("discord", { bot_token: "discord-bot-token" });
    const session = new DiscordSession(context);
    const result = await session.send({ remote_id: "C1", text: "hello" });
    expect(result.remote_message_id).toBe("m2");

    const post = calls.find((call) => call.url.endsWith("/channels/C1/messages"));
    expect(post?.headers.authorization).toBe("Bot discord-bot-token");
    expect(post?.headers["user-agent"]).toBe("ppipac-bridge-chat/0.1");
  });

  it("leaves a group DM by deleting its channel and refuses a guild channel", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/channels/GDM1")) {
        return {
          json: {
            id: "GDM1",
            type: 3,
            name: null,
            recipients: [{ id: "1", username: "a" }, { id: "2", username: "b" }],
          },
        };
      }
      if (url.endsWith("/channels/GUILD1")) {
        return { json: { id: "GUILD1", type: 0, name: "general" } };
      }
      if (url.endsWith("/channels/DM1")) {
        return { json: { id: "DM1", type: 1, name: null } };
      }
      return undefined;
    });
    const { context } = makeContext("discord", {
      mode: "user",
      user_token: "discord-user-token",
    });
    const session = new DiscordSession(context);

    expect(discordChatKind(3)).toBe("group");
    expect(discordChatKind(1)).toBe("direct");

    await session.leave({ remote_id: "GDM1" });
    const deleteCall = calls.find(
      (call) => call.method === "DELETE" && call.url.endsWith("/channels/GDM1"),
    );
    expect(deleteCall).toBeDefined();

    await expect(session.leave({ remote_id: "GUILD1" })).rejects.toThrow(
      "Discord can only leave a group DM; leaving a server is not supported here.",
    );
    await expect(session.leave({ remote_id: "DM1" })).rejects.toThrow(
      /group DM/,
    );
    expect(
      calls.some(
        (call) =>
          call.method === "DELETE" &&
          (call.url.endsWith("/channels/GUILD1") || call.url.endsWith("/channels/DM1")),
      ),
    ).toBe(false);
  });
});

describe("matrix user sessions", () => {
  it("logs in with username and password, then uses the session token", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/_matrix/client/v3/login")) {
        return { json: { access_token: "syt_user_session", user_id: "@alice:hs.example" } };
      }
      if (url.includes("/_matrix/client/v3/sync")) return { json: { next_batch: "n1", rooms: {} } };
      return undefined;
    });
    const { context } = makeContext("matrix", {
      mode: "user",
      homeserver_url: "https://hs.example",
      username: "alice",
      password: "hunter2-secret",
    });
    const session = new MatrixSession(context);
    await session.start();
    try {
      expect(session.status().state).toBe("connected");
      expect(session.status().remote_account_id).toBe("@alice:hs.example");

      const login = calls.find((call) => call.url.endsWith("/_matrix/client/v3/login"));
      expect(login?.body).toEqual({
        type: "m.login.password",
        identifier: { type: "m.id.user", user: "alice" },
        password: "hunter2-secret",
      });
      expect(calls.some((call) => call.url.includes("/account/whoami"))).toBe(false);
      const sync = calls.find((call) => call.url.includes("/_matrix/client/v3/sync"));
      expect(sync?.headers.authorization).toBe("Bearer syt_user_session");

      const status = JSON.stringify(session.status());
      expect(status).not.toContain("hunter2-secret");
      expect(status).not.toContain("syt_user_session");
    } finally {
      await session.stop();
    }
  });

  it("reports M_FORBIDDEN without leaking the password", async () => {
    installFetch((url) => {
      if (url.endsWith("/_matrix/client/v3/login")) {
        return { status: 403, json: { errcode: "M_FORBIDDEN", error: "Invalid password" } };
      }
      return undefined;
    });
    const { context } = makeContext("matrix", {
      mode: "user",
      homeserver_url: "https://hs.example",
      username: "alice",
      password: "hunter2-secret",
    });
    const session = new MatrixSession(context);
    await expect(session.start()).rejects.toThrow(/M_FORBIDDEN/);
    expect(session.status().state).toBe("error");
    expect(session.status().last_error).toContain("M_FORBIDDEN");
    expect(session.status().last_error).not.toContain("hunter2-secret");
  });

  it("reports M_USER_DEACTIVATED as a clear error", async () => {
    installFetch((url) => {
      if (url.endsWith("/_matrix/client/v3/login")) {
        return { status: 403, json: { errcode: "M_USER_DEACTIVATED", error: "User deactivated" } };
      }
      return undefined;
    });
    const { context } = makeContext("matrix", {
      mode: "user",
      homeserver_url: "https://hs.example",
      username: "alice",
      password: "hunter2-secret",
    });
    const session = new MatrixSession(context);
    await expect(session.start()).rejects.toThrow(/M_USER_DEACTIVATED/);
    expect(session.status().last_error).toContain("M_USER_DEACTIVATED");
  });

  it("keeps bot mode on the stored access token", async () => {
    const calls = installFetch((url) => {
      if (url.endsWith("/account/whoami")) return { json: { user_id: "@bot:hs.example" } };
      if (url.includes("/_matrix/client/v3/sync")) return { json: { next_batch: "n1", rooms: {} } };
      return undefined;
    });
    const { context } = makeContext("matrix", {
      homeserver_url: "https://hs.example",
      access_token: "syt_bot_token",
    });
    const session = new MatrixSession(context);
    await session.start();
    try {
      const who = calls.find((call) => call.url.endsWith("/account/whoami"));
      expect(who?.headers.authorization).toBe("Bearer syt_bot_token");
      expect(calls.some((call) => call.url.endsWith("/_matrix/client/v3/login"))).toBe(false);
      expect(session.status().remote_account_id).toBe("@bot:hs.example");
    } finally {
      await session.stop();
    }
  });
});
