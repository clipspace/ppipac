import { describe, expect, it, vi } from "vitest";

import { parseCredentials } from "../src/credentials.js";
import { buildServer } from "../src/server.js";
import type { MetaConfig } from "../src/config.js";
import { SlidingWindowRateLimiter } from "../src/rate-limit.js";
import { parseDirectChatRequest, parseDirectorySearchQuery } from "../src/requests.js";
import { InstagramUserSession } from "../src/instagram-user/session.js";
import { MemoryInstagramStateStore } from "../src/instagram-user/state.js";
import type { InstagramClient } from "../src/instagram-user/client.js";
import type { AdapterSessionContext } from "../src/meta/session.js";
import type { ServerClient } from "../src/server-client.js";
import type { BridgeEventPayload, SendRequest } from "../src/types.js";
import {
  FACEBOOK_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  facebookCredentials,
  testConfig,
  testConfig as serverTestConfig,
} from "./helpers.js";

type Json = Record<string, unknown>;

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function httpError(statusCode: number): Error {
  const error = new Error(`HTTP ${statusCode}`);
  (error as unknown as { response: { statusCode: number } }).response = {
    statusCode,
  };
  return error;
}

function makeThread(
  threadId: string,
  users: Json[],
  items: Json[] = [],
): Json {
  return {
    thread_id: threadId,
    users,
    items,
    is_group: false,
    thread_type: "private",
    thread_title: "",
    last_activity_at: "1800000000000000",
    last_seen_at: {},
  };
}

function incomingItem(id: string, userId: number, text: string, at = "1800000000000000"): Json {
  return {
    item_id: id,
    user_id: userId,
    timestamp: at,
    item_type: "text",
    text,
  };
}

const SELF = { pk: 42, username: "me", full_name: "Me" };
const ANNA = {
  pk: 7,
  username: "anna",
  full_name: "Anna Nováková",
  profile_pic_url_info: { url: "https://cdn.test/anna.jpg?stp=s150x150" },
};
const BOB = {
  pk: 8,
  username: "bob",
  full_name: "Bob Builder",
};

class FakeFeed {
  moreAvailable = false;
  constructor(private readonly pages: Json[][]) {}
  async items(): Promise<Json[]> {
    const page = this.pages.shift() ?? [];
    this.moreAvailable = this.pages.length > 0;
    return page;
  }
}

class FakeInstagram {
  pages: Json[][] = [];
  infoUsers = new Map<string, Json>();
  usernameUsers = new Map<string, Json>();
  threadsByPeer = new Map<string, Json>();
  failGetByParticipants: Error | null = null;
  broadcastCalls: Array<{ threadId: string; text: string }> = [];
  operations: Array<{ threadId: string; op: string }> = [];
  sendRequests: Array<Record<string, unknown>> = [];
  cookieValues: Record<string, string> = { ds_user_id: "42", sessionid: "sid" };

  readonly user = {
    info: vi.fn(async (id: string | number) => {
      const key = String(id);
      if (key === "42") return SELF;
      const user = this.infoUsers.get(key);
      if (user === undefined) throw httpError(404);
      return user;
    }),
    usernameinfo: vi.fn(async (username: string) => {
      const user = this.usernameUsers.get(username.toLowerCase());
      if (user === undefined) throw httpError(404);
      return user;
    }),
  };

  readonly entity = {
    directThread: (threadId: string) => {
      const owner = this;
      return {
        async broadcastText(text: string) {
          owner.broadcastCalls.push({ threadId, text });
          return {
            payload: {
              item_id: `out-entity-${owner.broadcastCalls.length}`,
              client_context: "ctx-entity",
            },
          };
        },
        async mute() {
          owner.operations.push({ threadId, op: "mute" });
          return { status: "ok" };
        },
        async unmute() {
          owner.operations.push({ threadId, op: "unmute" });
          return { status: "ok" };
        },
        async deleteItem(itemId: string) {
          owner.operations.push({ threadId, op: `delete:${itemId}` });
          return { status: "ok" };
        },
        async markItemSeen(itemId: string) {
          owner.operations.push({ threadId, op: `seen:${itemId}` });
          return { status: "ok" };
        },
      };
    },
  };

  readonly directThread = {
    getByParticipants: vi.fn(async (users: Array<string | number>) => {
      const peer = String(users[0]);
      const thread = this.threadsByPeer.get(peer);
      if (this.failGetByParticipants !== null) throw this.failGetByParticipants;
      if (thread === undefined) throw httpError(404);
      return { status: "ok", thread };
    }),
  };

  readonly feed = {
    directInbox: () => new FakeFeed(this.pages),
  };

  readonly request = {
    defaults: {} as { timeout?: number },
    sign: (form: Record<string, unknown>) => form,
    send: vi.fn(async (options: { url?: string; form?: Record<string, string> }) => {
      if (options.url === "/api/v1/direct_v2/inbox/") {
        return { statusCode: 200, body: { status: "ok" } };
      }
      this.sendRequests.push(options as Record<string, unknown>);
      if (options.url?.includes("/broadcast/text/")) {
        return {
          statusCode: 200,
          body: {
            status: "ok",
            payload: {
              item_id: `out-${this.sendRequests.length}`,
              thread_id: "t-new",
              client_context: `ctx-${this.sendRequests.length}`,
            },
          },
        };
      }
      return { statusCode: 200, body: { status: "ok" } };
    }),
  };

  readonly state = {
    authorization: undefined as string | undefined,
    appUserAgent: "Instagram test",
    cookieCsrfToken: "csrf-token",
    deviceId: "android-test",
    uuid: "uuid-test",
    generateDevice: vi.fn(),
    deserialize: vi.fn(async () => undefined),
    serialize: vi.fn(async () => ({ cookies: ["sessionid=abc"] })),
    extractCookieValue: vi.fn((key: string) => {
      const value = this.cookieValues[key];
      if (value === undefined) throw new Error(`missing cookie ${key}`);
      return value;
    }),
    cookieJar: { setCookieSync: () => undefined },
  };

  readonly account = {
    logout: vi.fn(async () => ({ status: "ok" })),
  };

  asClient(): InstagramClient {
    return this as unknown as InstagramClient;
  }
}

let events: BridgeEventPayload[] = [];

function context(): AdapterSessionContext {
  const base = testConfig({
    instagramRequestTimeoutMs: 500,
    instagramPollIntervalMs: 2_000,
  });
  const server: ServerClient = {
    fetchMedia: async () => {
      throw new Error("not used");
    },
    uploadMedia: async () => {
      throw new Error("not used");
    },
  };
  return {
    accountId: "2f1c0000-0000-4000-8000-000000000031",
    userId: USER_ID,
    source: "instagram",
    eventUrl: "http://127.0.0.1:9/events",
    internalBaseUrl: "http://127.0.0.1:8080",
    credentials: parseCredentials(
      { mode: "user", username: "me", password: "secret", session: "good" },
      base,
    ),
    config: base as MetaConfig,
    logger,
    server,
    callbacks: {
      onEvent: (event: BridgeEventPayload) => events.push(event),
      onStatus: () => undefined,
    },
  };
}

async function startSession(
  client: FakeInstagram,
  stateStore = new MemoryInstagramStateStore(),
): Promise<InstagramUserSession> {
  const session = new InstagramUserSession(
    context(),
    () => client.asClient(),
    stateStore,
  );
  await session.start();
  await (session as unknown as { initialSync: Promise<void> | null }).initialSync;
  return session;
}

function sendRequest(remoteId: string, text: string): SendRequest {
  return {
    remote_id: remoteId,
    kind: null,
    text,
    media: null,
    poll: null,
    reply_to: null,
    thread_id: null,
    quick_replies: null,
    template: null,
  };
}

describe("SlidingWindowRateLimiter", () => {
  it("rejects calls past the limit until the window expires", () => {
    let now = 1_000;
    const limiter = new SlidingWindowRateLimiter({
      limit: 2,
      windowMs: 1_000,
      now: () => now,
    });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
    now += 1_001;
    expect(limiter.tryAcquire()).toBe(true);
  });
});

describe("Instagram directory search", () => {
  it("searches cached thread participants, folds case/diacritics and respects limit", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        makeThread("t1", [SELF, ANNA]),
        makeThread("t2", [SELF, BOB]),
      ],
    ];
    const session = await startSession(client);
    try {
      const byName = await session.searchDirectory("novak", 20);
      expect(byName[0]).toMatchObject({
        remote_id: "7",
        user_id: "7",
        title: "Anna Nováková",
        username: "anna",
        avatar_url: "https://cdn.test/anna.jpg?stp=s320x320",
        existing_chat: true,
        thread_id: "t1",
      });
      const byUsername = await session.searchDirectory("@ANNA", 20);
      expect(byUsername).toEqual([
        {
          remote_id: "7",
          user_id: "7",
          title: "Anna Nováková",
          username: "anna",
          avatar_url: "https://cdn.test/anna.jpg?stp=s320x320",
          existing_chat: true,
          thread_id: "t1",
        },
      ]);
      // Exact cached username is found without spending another API lookup.
      expect(client.user.usernameinfo).not.toHaveBeenCalledWith("anna");
      expect(client.user.usernameinfo).toHaveBeenCalledTimes(1);

      const limited = await session.searchDirectory("", 1);
      expect(limited).toHaveLength(1);
      const all = await session.searchDirectory("", 20);
      expect(all.map((contact) => contact.remote_id).sort()).toEqual(["7", "8"]);
      // The signed-in account itself is never listed.
      expect(all.some((contact) => contact.remote_id === "42")).toBe(false);
    } finally {
      await session.stop();
    }
  });

  it("folds diacritics in directory search and keeps empty/self behaviour", async () => {
    events = [];
    const client = new FakeInstagram();
    const JACHYM = {
      pk: 43,
      username: "jachym",
      full_name: "Jáchym Šolta",
    };
    client.pages = [[makeThread("t-dia", [SELF, JACHYM])]];
    const session = await startSession(client);
    try {
      const byFolded = await session.searchDirectory("Jachym Solta", 20);
      expect(byFolded).toHaveLength(1);
      expect(byFolded[0]).toMatchObject({
        remote_id: "43",
        title: "Jáchym Šolta",
        username: "jachym",
      });
      const byHandle = await session.searchDirectory("@Jachym", 20);
      expect(byHandle.map((contact) => contact.remote_id)).toEqual(["43"]);
      // Empty query lists recent cached contacts, never the signed-in account.
      const recent = await session.searchDirectory("", 20);
      expect(recent.map((contact) => contact.remote_id)).toEqual(["43"]);
      const self = await session.searchDirectory("Me", 20);
      expect(self.some((contact) => contact.remote_id === "42")).toBe(false);
    } finally {
      await session.stop();
    }
  });

  it("does one exact username API lookup, caches it and keeps cached results on errors", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[makeThread("t1", [SELF, ANNA])]];
    client.usernameUsers.set("newuser", {
      pk: 99,
      username: "newuser",
      full_name: "New User",
      profile_pic_url: "https://cdn.test/new.jpg?x=s150x150",
    });
    const session = await startSession(client);
    try {
      const found = await session.searchDirectory("newuser", 20);
      expect(found[0]).toEqual({
        remote_id: "99",
        user_id: "99",
        title: "New User",
        username: "newuser",
        avatar_url: "https://cdn.test/new.jpg?x=s320x320",
      });
      expect(client.user.usernameinfo).toHaveBeenCalledTimes(1);
      const again = await session.searchDirectory("newuser", 20);
      expect(again[0]?.remote_id).toBe("99");
      expect(client.user.usernameinfo).toHaveBeenCalledTimes(1);

      // API rate limit (429) does not fail the search; cached matches remain.
      client.user.usernameinfo.mockRejectedValueOnce(httpError(429));
      const cached = await session.searchDirectory("anna", 20);
      expect(cached.map((contact) => contact.remote_id)).toContain("7");
      // Cached exact username skips the API, so the queued 429 is consumed by
      // the next uncached query; the directory stays usable and returns [].
      const attempted = await session.searchDirectory("zzzz", 20);
      expect(attempted).toEqual([]);
      expect(client.user.usernameinfo.mock.calls.length).toBeGreaterThan(1);
    } finally {
      await session.stop();
    }
  });

  it("returns 200-equivalent cached results when the username API fails with 400 or network error", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[makeThread("t1", [SELF, ANNA])]];
    const session = await startSession(client);
    try {
      client.user.usernameinfo.mockRejectedValueOnce(httpError(400));
      const after400 = await session.searchDirectory("missinguser", 20);
      expect(after400).toEqual([]);

      client.user.usernameinfo.mockRejectedValueOnce(new Error("socket hang up"));
      const afterNetwork = await session.searchDirectory("anothermissing", 20);
      expect(afterNetwork).toEqual([]);
      // Cached people are still returned on the next search.
      const cached = await session.searchDirectory("anna", 20);
      expect(cached.map((contact) => contact.remote_id)).toEqual(["7"]);
    } finally {
      await session.stop();
    }
  });
});

describe("Instagram direct chat resolution", () => {
  it("returns the existing thread id for a cached participant without extra API calls", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[makeThread("t1", [SELF, ANNA])]];
    const session = await startSession(client);
    try {
      const result = await session.resolveDirectChat({ username: "anna" });
      expect(result).toEqual({
        chat: {
          remote_id: "t1",
          title: "Anna Nováková",
          username: "anna",
          avatar_url: "https://cdn.test/anna.jpg?stp=s320x320",
        },
        created: false,
      });
      expect(client.user.usernameinfo).not.toHaveBeenCalled();
      expect(client.directThread.getByParticipants).not.toHaveBeenCalled();
      expect(client.sendRequests).toEqual([]);
      expect(client.broadcastCalls).toEqual([]);
    } finally {
      await session.stop();
    }
  });

  it("resolves a username and finds an existing thread through getByParticipants", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    client.usernameUsers.set("bob", BOB);
    client.threadsByPeer.set("8", makeThread("t-bob", [SELF, BOB]));
    const session = await startSession(client);
    try {
      const result = await session.resolveDirectChat({ username: "bob" });
      expect(result).toEqual({
        chat: {
          remote_id: "t-bob",
          title: "Bob Builder",
          username: "bob",
        },
        created: false,
      });
      expect(client.user.usernameinfo).toHaveBeenCalledWith("bob");
      expect(client.directThread.getByParticipants).toHaveBeenCalledWith(["8"]);
    } finally {
      await session.stop();
    }
  });

  it("finds an existing uncached thread by numeric remote_id", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    client.threadsByPeer.set("8", makeThread("t-bob", [SELF, BOB]));
    const session = await startSession(client);
    try {
      const byId = await session.resolveDirectChat({ remote_id: "8" });
      expect(byId.chat.remote_id).toBe("t-bob");
      expect(client.sendRequests).toEqual([]);
      expect(client.broadcastCalls).toEqual([]);
    } finally {
      await session.stop();
    }
  });

  it("returns pk + needs_send when no thread exists yet and never sends a message", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    client.usernameUsers.set("newbie", {
      pk: 77,
      username: "newbie",
      full_name: "New Person",
    });
    const session = await startSession(client);
    try {
      const result = await session.resolveDirectChat({ username: "newbie" });
      expect(result).toEqual({
        chat: {
          remote_id: "77",
          title: "New Person",
          username: "newbie",
        },
        created: true,
        needs_send: true,
      });
      expect(client.sendRequests).toEqual([]);
      expect(client.broadcastCalls).toEqual([]);
    } finally {
      await session.stop();
    }
  });

  it("accepts a numeric pk resolved through user.info and rejects bad input", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    client.infoUsers.set("88", {
      pk: 88,
      username: "eighty",
      full_name: "Eighty",
    });
    const session = await startSession(client);
    try {
      const result = await session.resolveDirectChat({ user_id: "88" });
      expect(result).toEqual({
        chat: {
          remote_id: "88",
          title: "Eighty",
          username: "eighty",
        },
        created: true,
        needs_send: true,
      });
      await expect(
        session.resolveDirectChat({ username: "me" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      await expect(
        session.resolveDirectChat({ phone: "+420777111222" }),
      ).rejects.toMatchObject({ code: "unsupported", statusCode: 501 });
      await expect(
        session.resolveDirectChat({ username: "bad handle!" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      await expect(
        session.resolveDirectChat({ remote_id: "t-unknown" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      await expect(
        session.resolveDirectChat({ remote_id: "42" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
    } finally {
      await session.stop();
    }
  });

  it("maps lookup errors and enforces the user lookup rate limit", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    const session = await startSession(client);
    try {
      client.user.usernameinfo.mockRejectedValueOnce(httpError(404));
      await expect(
        session.resolveDirectChat({ username: "nobody" }),
      ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });

      client.user.usernameinfo.mockRejectedValueOnce(httpError(429));
      await expect(
        session.resolveDirectChat({ username: "limited" }),
      ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });

      const callsAfterLimit = client.user.usernameinfo.mock.calls.length;
      await expect(
        session.resolveDirectChat({ username: "another" }),
      ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
      expect(client.user.usernameinfo.mock.calls.length).toBe(callsAfterLimit);

      // Fresh session for network error mapping.
      const client2 = new FakeInstagram();
      client2.pages = [[]];
      const session2 = await startSession(client2);
      try {
        client2.user.usernameinfo.mockRejectedValueOnce(new Error("ECONNRESET"));
        await expect(
          session2.resolveDirectChat({ username: "whatever" }),
        ).rejects.toMatchObject({
          code: "bridge_unavailable",
          statusCode: 502,
        });
      } finally {
        await session2.stop();
      }
    } finally {
      await session.stop();
    }
  });

  it("rate-limits repeated distinct username lookups", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    const session = await startSession(client);
    try {
      client.user.usernameinfo.mockImplementation(async (username: string) => {
        const number = Number(username.slice(4));
        return { pk: 1000 + number, username, full_name: username };
      });
      for (let index = 0; index < 10; index += 1) {
        await session.resolveDirectChat({ username: `user${index}` });
      }
      await expect(
        session.resolveDirectChat({ username: "userover" }),
      ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
      expect(client.user.usernameinfo).toHaveBeenCalledTimes(10);
    } finally {
      await session.stop();
    }
  });
});

describe("Instagram pending-peer send and event alias", () => {
  it("creates the thread on first send, keeps events on the peer pk and persists the alias", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[]];
    client.usernameUsers.set("newbie", {
      pk: 77,
      username: "newbie",
      full_name: "New Person",
    });
    const store = new MemoryInstagramStateStore();
    const session = await startSession(client, store);
    let peerThreadId = "";
    try {
      const resolved = await session.resolveDirectChat({ username: "newbie" });
      expect(resolved.chat.remote_id).toBe("77");
      expect(resolved.needs_send).toBe(true);

      const sent = await session.send(sendRequest("77", "hello"));
      expect(sent.remote_message_id).toBe("out-1");
      expect(client.sendRequests).toHaveLength(1);
      const form = (client.sendRequests[0] as { form: Record<string, string> }).form;
      expect((client.sendRequests[0] as { url: string }).url).toBe(
        "/api/v1/direct_v2/threads/broadcast/text/",
      );
      expect(form.recipient_users).toBe(JSON.stringify(["77"]));
      expect(form.thread_ids).toBeUndefined();
      expect(form.text).toBe("hello");

      // Later sends reuse the real thread id discovered from the response.
      const second = await session.send(sendRequest("77", "again"));
      expect(second.remote_message_id).toBe("out-entity-1");
      expect(client.broadcastCalls).toEqual([
        { threadId: "t-new", text: "again" },
      ]);
      expect(client.sendRequests).toHaveLength(1);

      // Non-send chat operations also translate the peer pk alias.
      await session.mute({ chat_id: "77", muted: false });
      await session.delete({
        remote_id: "77",
        message_remote_id: "m1",
        for_everyone: true,
      });
      await session.read({ remote_id: "77", message_remote_ids: ["m2"] });
      expect(client.operations).toEqual([
        { threadId: "t-new", op: "unmute" },
        { threadId: "t-new", op: "delete:m1" },
        { threadId: "t-new", op: "seen:m2" },
      ]);

      // Incoming items for the created thread stay on the pk remote id.
      peerThreadId = "t-new";
      client.pages = [
        [
          makeThread("t-new", [SELF, { pk: 77, username: "newbie", full_name: "New Person" }], [
            incomingItem("in-1", 77, "hi back"),
          ]),
        ],
      ];
      await (session as unknown as { poll(): Promise<void> }).poll();
      const messageEvent = events.find((event) => event.type === "message");
      expect(messageEvent).toBeDefined();
      const data = messageEvent?.data as { chat: { remote_id: string }; message: { text?: string } };
      expect(data.chat.remote_id).toBe("77");
      expect(data.message.text).toBe("hi back");
    } finally {
      await session.stop();
    }
    expect(peerThreadId).toBe("t-new");

    // A new session with the same state store still knows the alias.
    const client2 = new FakeInstagram();
    client2.pages = [[]];
    const session2 = await startSession(client2, store);
    try {
      const sent = await session2.send(sendRequest("77", "after restart"));
      expect(sent.remote_message_id).toBe("out-entity-1");
      expect(client2.sendRequests).toEqual([]);
      expect(client2.broadcastCalls).toEqual([
        { threadId: "t-new", text: "after restart" },
      ]);
    } finally {
      await session2.stop();
    }
  });
});

describe("directory/direct routes for Meta sessions", () => {
  const config = serverTestConfig({
    allowedOrigins: ["http://127.0.0.1:9"],
  });
  const app = buildServer(config);

  it("parses query and body bounds", () => {
    expect(parseDirectorySearchQuery({ q: " anna " })).toEqual({
      query: "anna",
      limit: 20,
    });
    expect(parseDirectorySearchQuery({ q: "", limit: "50" })).toEqual({
      query: "",
      limit: 50,
    });
    expect(() => parseDirectorySearchQuery({ q: "", limit: "51" })).toThrow();
    expect(() => parseDirectorySearchQuery({ limit: "0" })).toThrow();
    expect(() => parseDirectorySearchQuery({ q: "x".repeat(257) })).toThrow();
    expect(parseDirectChatRequest({ username: "anna" })).toEqual({
      username: "anna",
    });
    expect(parseDirectChatRequest({ user_id: "42" })).toEqual({
      user_id: "42",
    });
    expect(() => parseDirectChatRequest({})).toThrow();
    expect(() => parseDirectChatRequest({ phone: 1 })).toThrow();
    expect(parseDirectChatRequest({ phone: "+420777111222", title: "Anna" })).toEqual({
      phone: "+420777111222",
      title: "Anna",
    });
    for (const other of [
      { remote_id: "7" },
      { user_id: "7" },
      { username: "anna" },
    ]) {
      expect(() =>
        parseDirectChatRequest({ phone: "+420777111222", ...other }),
      ).toThrow(/phone cannot be combined/);
    }
    expect(() =>
      parseDirectChatRequest({
        phone: "+420777111222",
        user_id: "7",
        title: "Anna",
      }),
    ).toThrow(/phone cannot be combined/);
  });

  it("answers empty directory and unsupported_source for Graph accounts", async () => {
    try {
      const start = await app.inject({
        method: "POST",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          source: "facebook",
          user_id: USER_ID,
          event_url: "http://127.0.0.1:9/events",
          internal_base_url: "http://127.0.0.1:9",
          credentials: facebookCredentials(),
        },
      });
      expect(start.statusCode).toBe(200);

      const search = await app.inject({
        method: "GET",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/directory/search?q=anna`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(search.statusCode).toBe(200);
      expect(search.json()).toEqual({ status: "ok", contacts: [] });

      const direct = await app.inject({
        method: "POST",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { username: "anna" },
      });
      expect(direct.statusCode).toBe(501);
      expect(direct.json().error.code).toBe("unsupported_source");

      const conflict = await app.inject({
        method: "POST",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { phone: "+15551234567", username: "anna" },
      });
      expect(conflict.statusCode).toBe(400);
      expect(conflict.json().error.code).toBe("invalid_request");

      const bad = await app.inject({
        method: "GET",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/directory/search?limit=abc`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe("invalid_request");

      const missing = await app.inject({
        method: "GET",
        url: "/accounts/2f1c0000-0000-4000-8000-000000000099/directory/search?q=x",
        headers: { "x-bridge-token": TOKEN },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe("not_found");

      const unauth = await app.inject({
        method: "POST",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/direct`,
        payload: { username: "anna" },
      });
      expect(unauth.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
