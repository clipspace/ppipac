//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it, vi } from "vitest";
import {
  IgActionSpamError,
  IgCheckpointError,
  IgLoginBadPasswordError,
  IgLoginTwoFactorRequiredError,
  IgNetworkError,
  IgNotFoundError,
  IgResponseError,
} from "instagram-private-api";

import { parseCredentials } from "../src/credentials.js";
import { InstagramLoginManager } from "../src/instagram-user/login.js";
import { InstagramUserSession } from "../src/instagram-user/session.js";
import { INSTAGRAM_ANDROID_PROFILE } from "../src/instagram-user/client.js";
import { webSessionAuthorization } from "../src/instagram-user/web-session.js";
import type { InstagramClient } from "../src/instagram-user/client.js";
import type { AdapterSessionContext } from "../src/meta/session.js";
import type { ServerClient } from "../src/server-client.js";
import type { BridgeEventPayload, MediaRef } from "../src/types.js";
import { INSTAGRAM_ACCOUNT_ID, USER_ID, testConfig } from "./helpers.js";

type Json = Record<string, unknown>;

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Minimal shape `IgResponseError` expects; see its constructor. */
function fakeResponse(
  body: Json,
  overrides: {
    statusCode?: number;
    statusMessage?: string;
    headers?: Record<string, string>;
  } = {},
): never {
  return {
    request: { method: "POST", uri: { path: "/api/v1/accounts/login/" } },
    statusCode: overrides.statusCode ?? 400,
    statusMessage: overrides.statusMessage ?? "Bad Request",
    body,
    headers: overrides.headers ?? {},
  } as never;
}

function item(id: string, text: string, at = "1700000000000000"): Json {
  return {
    item_id: id,
    user_id: 7,
    timestamp: at,
    item_type: "text",
    text,
  };
}

function thread(items: Json[]): Json {
  return {
    thread_id: "t1",
    users: [
      { pk: 7, username: "friend", full_name: "Friend" },
      { pk: 42, username: "me", full_name: "Me" },
    ],
    items,
    is_group: false,
    thread_type: "private",
    thread_title: "",
    last_activity_at: "1700000000000000",
    last_seen_at: {},
  };
}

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
  readonly broadcasts: Array<{ threadId: string; text: string }> = [];
  readonly seen: string[] = [];
  readonly deleted: string[] = [];
  readonly leaves: string[] = [];
  readonly uploads: Array<{ kind: string; bytes: number }> = [];
  readonly cookies: string[] = [];
  readonly reactionRequests: Array<{
    url?: string;
    method?: string;
    form?: Record<string, unknown>;
  }> = [];
  cookieValues: Record<string, string> = { ds_user_id: "42", sessionid: "sid" };
  pages: Json[][] = [];
  failInbox: Error | null = null;
  leaveError: Error | null = null;
  failReaction: Error | null = null;

  readonly request = {
    send: vi.fn(
      async (options: {
        url?: string;
        method?: string;
        form?: Record<string, unknown>;
      }) => {
        this.reactionRequests.push(options);
        if (this.failReaction !== null) throw this.failReaction;
        return { statusCode: 200, body: { status: "ok" } };
      },
    ),
  };

  readonly state = {
    authorization: undefined as string | undefined,
    cookieCsrfToken: "csrf-token",
    deviceId: "android-test",
    uuid: "uuid-test",
    generateDevice: vi.fn(),
    deserialize: vi.fn(async () => undefined),
    serialize: vi.fn(async () => ({ cookies: ["sessionid=abc"] })),
    extractCookieValue: vi.fn((key: string) => {
      const value = this.cookieValues[key];
      if (value === undefined) throw new Error(`Cookie "${key}" not found`);
      return value;
    }),
    cookieJar: {
      setCookieSync: (cookie: string) => {
        this.cookies.push(cookie);
      },
    },
  };

  readonly account = {
    login: vi.fn(async (username: string, password: string) => {
      if (password === "wrong") throw new Error("bad password");
      return { pk: 42, username, full_name: "Me" };
    }),
    twoFactorLogin: vi.fn(async () => ({ status: "ok" })),
    currentUser: vi.fn(async () => ({
      pk: 42,
      username: "me",
      full_name: "Me",
    })),
    logout: vi.fn(async () => ({ status: "ok" })),
  };

  readonly user = {
    info: vi.fn(async (_id: string) => ({
      pk: 42,
      username: "me",
      full_name: "Me",
    })),
  };

  readonly feed = {
    directInbox: () => new FakeFeed(this.pages),
  };

  readonly challenge = {
    auto: vi.fn(async () => ({ action: "close" })),
    sendSecurityCode: vi.fn(async () => ({ status: "ok" })),
  };

  readonly entity = {
    directThread: (threadId: string) => ({
      broadcastText: async (text: string) => {
        this.broadcasts.push({ threadId, text });
        return { payload: { item_id: `out-${this.broadcasts.length}` } };
      },
      broadcastPhoto: async () => ({ payload: { item_id: "out-photo" } }),
      broadcastVideo: async () => ({ payload: { item_id: "out-video" } }),
      broadcastVoice: async () => ({ payload: { item_id: "out-voice" } }),
      markItemSeen: async (id: string) => {
        this.seen.push(id);
        return { status: "ok" };
      },
      deleteItem: async (id: string) => {
        this.deleted.push(id);
        return { status: "ok" };
      },
      leave: async () => {
        if (this.leaveError !== null) throw this.leaveError;
        this.leaves.push(threadId);
        return { status: "ok" };
      },
    }),
  };

  asClient(): InstagramClient {
    return this as unknown as InstagramClient;
  }
}

function context(credentials: Record<string, unknown>): AdapterSessionContext {
  const server: ServerClient = {
    fetchMedia: async () => ({ buffer: Buffer.from("bytes"), contentType: "image/jpeg" }),
    uploadMedia: async (): Promise<MediaRef> => ({
      id: "media-1",
      kind: "image",
      mime_type: "image/jpeg",
      file_name: null,
      size_bytes: 5,
      width: 10,
      height: 10,
      duration_ms: null,
      thumbnail_available: false,
    }),
  };
  return {
    accountId: INSTAGRAM_ACCOUNT_ID,
    userId: USER_ID,
    source: "instagram",
    eventUrl: "http://127.0.0.1:1/events",
    internalBaseUrl: "http://127.0.0.1:8080",
    credentials: parseCredentials(
      {
        mode: "user",
        username: "me",
        password: "secret",
        session: "good",
        ...credentials,
      },
      testConfig(),
    ),
    config: testConfig({ instagramPollIntervalMs: 2_000 }),
    logger,
    server,
    callbacks: {
      onEvent: (event: BridgeEventPayload) => events.push(event),
      onStatus: () => undefined,
    },
  };
}

let events: BridgeEventPayload[] = [];

describe("Instagram user credentials", () => {
  it("accepts a username and password without Graph tokens", () => {
    const parsed = parseCredentials(
      { mode: "user", username: "me", password: "secret" },
      testConfig(),
    );
    expect(parsed.mode).toBe("user");
    expect(parsed.username).toBe("me");
    expect(parsed.app_secret).toBe("");
  });

  it("requires a password for the first sign-in", () => {
    expect(() =>
      parseCredentials({ mode: "user", username: "me" }, testConfig()),
    ).toThrow(/password/i);
  });

  it("accepts a browser web session instead of a password", () => {
    const parsed = parseCredentials(
      {
        mode: "user",
        username: "me",
        web_session: {
          sessionid: "sid",
          ds_user_id: "42",
          csrftoken: "csrf",
        },
      },
      testConfig(),
    );
    expect(parsed.mode).toBe("user");
    expect(parsed.username).toBe("me");
    expect(parsed.password).toBeNull();
  });

  it("accepts a browser web session without a username", () => {
    const parsed = parseCredentials(
      {
        mode: "user",
        web_session: {
          sessionid: "sid",
          ds_user_id: "42",
          csrftoken: "csrf",
        },
      },
      testConfig(),
    );
    expect(parsed.mode).toBe("user");
    // The bridge resolves the handle after the cookies are set.
    expect(parsed.username).toBeNull();
    expect(parsed.password).toBeNull();
  });

  it("rejects an empty web session", () => {
    expect(() =>
      parseCredentials(
        { mode: "user", username: "me", web_session: { sessionid: "" } },
        testConfig(),
      ),
    ).toThrow(/web_session/);
  });

  it("keeps the Graph credentials as the default mode", () => {
    const parsed = parseCredentials(
      {
        app_secret: "s",
        verify_token: "v",
        ig_user_id: "1",
        access_token: "t",
      },
      testConfig(),
    );
    expect(parsed.mode).toBe("bot");
    expect(parsed.username).toBeNull();
  });
});

describe("webSessionAuthorization", () => {
  it("builds the IGT:2 bearer token from ds_user_id and sessionid", () => {
    const header = webSessionAuthorization({
      ds_user_id: "42",
      sessionid: "sid",
    });
    expect(header.startsWith("Bearer IGT:2:")).toBe(true);
    const decoded = JSON.parse(
      Buffer.from(header.slice("Bearer IGT:2:".length), "base64").toString(
        "utf8",
      ),
    );
    expect(decoded).toEqual({
      ds_user_id: "42",
      sessionid: "sid",
      should_use_header_over_cookies: true,
    });
    expect(header).toBe(
      "Bearer IGT:2:eyJkc191c2VyX2lkIjoiNDIiLCJzZXNzaW9uaWQiOiJzaWQiLCJzaG91bGRfdXNlX2hlYWRlcl9vdmVyX2Nvb2tpZXMiOnRydWV9",
    );
  });
});

describe("InstagramLoginManager", () => {
  const webSession = {
    sessionid: "sid",
    ds_user_id: "42",
    csrftoken: "csrf",
    mid: "mid",
    ig_did: "did",
    rur: "rur",
  };

  it("signs in from browser cookies and stores the serialized state", async () => {
    const client = new FakeInstagram();
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      web_session: webSession,
    });
    expect(result.state).toBe("connected");
    expect(client.state.generateDevice).toHaveBeenCalledWith("42");
    expect(client.cookies).toEqual([
      expect.stringContaining("sessionid=sid"),
      expect.stringContaining("ds_user_id=42"),
      expect.stringContaining("csrftoken=csrf"),
      expect.stringContaining("mid=mid"),
      expect.stringContaining("ig_did=did"),
      expect.stringContaining("rur=rur"),
    ]);
    expect(client.state.authorization).toBe(webSessionAuthorization(webSession));
    expect(client.user.info).toHaveBeenCalledWith("42");
    // The library's 2021 app profile is rejected as unsupported_version.
    expect(client.state.deviceString).toBe(INSTAGRAM_ANDROID_PROFILE.deviceString);
    expect(result.credentials).toMatchObject({
      mode: "user",
      username: "me",
      ig_user_id: "42",
      display_name: "Me",
    });
    // The raw cookies are replaced by the state the server encrypts.
    expect(result.credentials).not.toHaveProperty("web_session");
    expect(result.credentials).not.toHaveProperty("password");
    expect(String(result.credentials?.["session"])).toContain("sessionid");
  });

  it("sets the IGT:2 header before asking Instagram who is signed in", async () => {
    const client = new FakeInstagram();
    let seen: string | undefined;
    client.user.info.mockImplementationOnce(async () => {
      seen = client.state.authorization;
      return { pk: 42, username: "me", full_name: "Me" };
    });
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      web_session: webSession,
    });
    expect(result.state).toBe("connected");
    expect(seen).toBe(webSessionAuthorization(webSession));
  });

  it("resolves the username from Instagram when the form sent none", async () => {
    const client = new FakeInstagram();
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      web_session: webSession,
    });
    expect(result.state).toBe("connected");
    expect(result.credentials).toMatchObject({
      mode: "user",
      username: "me",
      ig_user_id: "42",
      display_name: "Me",
    });
  });

  it("falls back to ds_user_id when Instagram returns no handle", async () => {
    const client = new FakeInstagram();
    client.user.info.mockResolvedValueOnce({
      pk: 42,
      username: "",
      full_name: "",
    });
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      web_session: webSession,
    });
    expect(result.state).toBe("connected");
    expect(result.credentials).toMatchObject({ username: "42" });
  });

  it("explains a logged-out 200 instead of the raw class and status", async () => {
    const client = new FakeInstagram();
    client.user.info.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse(
          { message: "checkpoint_required" },
          { statusCode: 200, statusMessage: "OK" },
        ),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      web_session: webSession,
    });
    expect(result.state).toBe("error");
    expect(result.detail).toMatch(/not signed in in the browser/i);
    expect(result.detail).not.toMatch(/IgResponseError|HTTP 200/);
  });

  it("explains an expired browser session instead of a generic failure", async () => {
    const client = new FakeInstagram();
    client.user.info.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse(
          { message: "login_required" },
          { statusCode: 401, statusMessage: "Unauthorized" },
        ),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      web_session: webSession,
    });
    expect(result.state).toBe("error");
    expect(result.detail).toMatch(/browser session/i);
    expect(result.detail).toMatch(/expired|signed out/i);
    expect(result.detail).not.toMatch(/sign-in failed \(IgResponseError/);
  });

  it("refuses empty browser cookies", async () => {
    const client = new FakeInstagram();
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      web_session: { sessionid: "", ds_user_id: "42", csrftoken: "csrf" },
    });
    expect(result.state).toBe("error");
    expect(result.detail).toMatch(/web_session/);
    expect(client.user.info).not.toHaveBeenCalled();
  });

  it("returns the serialized session after a password sign-in", async () => {
    const client = new FakeInstagram();
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("connected");
    expect(result.credentials).toMatchObject({
      mode: "user",
      username: "me",
      password: "secret",
      ig_user_id: "42",
      display_name: "Me",
    });
    expect(String(result.credentials?.["session"])).toContain("sessionid");
  });

  it("asks for a two-factor code and finishes after verify", async () => {
    const client = new FakeInstagram();
    const body = {
      two_factor_required: true,
      two_factor_info: {
        two_factor_identifier: "2fa-id",
        sms_two_factor_on: true,
        totp_two_factor_on: false,
        obfuscated_phone_number: "+420•••123",
      },
    };
    client.account.login.mockRejectedValueOnce(
      new IgLoginTwoFactorRequiredError(fakeResponse(body)),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const start = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(start.state).toBe("code_sent");
    expect(start.detail).toContain("+420•••123");

    const verify = await manager.verify(
      "acc",
      { mode: "user", username: "me", password: "secret" },
      { code: "123456" },
    );
    expect(verify.state).toBe("connected");
    expect(client.account.twoFactorLogin).toHaveBeenCalledWith(
      expect.objectContaining({
        twoFactorIdentifier: "2fa-id",
        verificationCode: "123456",
      }),
    );
  });

  it("finishes immediately when a checkpoint resolves without a code", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgCheckpointError(
        fakeResponse({
          message: "challenge_required",
          challenge: { url: "https://i.instagram.com/challenge/" },
        }),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("connected");
    expect(client.challenge.auto).toHaveBeenCalled();
    expect(client.challenge.sendSecurityCode).not.toHaveBeenCalled();
  });

  it("does not echo the password in a failure detail", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgLoginBadPasswordError(
        fakeResponse({
          message: "bad password secret",
          error_type: "bad_password",
        }),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("error");
    expect(result.detail).not.toContain("secret");
  });

  it("explains a 404 instead of the generic retry sentence", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgNotFoundError(
        fakeResponse(
          { message: "Not found" },
          { statusCode: 404, statusMessage: "Not Found" },
        ),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("error");
    expect(result.detail).toBe(
      "Instagram refused the sign-in (HTTP 404). The private Instagram API this app uses no longer accepts logins.",
    );
    expect(result.detail).not.toBe(
      "Instagram sign-in failed. Try again in a minute.",
    );
  });

  it("includes retry-after when Instagram rate-limits the sign-in", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgActionSpamError(
        fakeResponse(
          { message: "Please wait a few minutes before you try again." },
          {
            statusCode: 429,
            statusMessage: "Too Many Requests",
            headers: { "retry-after": "60" },
          },
        ),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("error");
    expect(result.detail).toBe("Rate-limited by Instagram. Retry in 60s.");
  });

  it("treats a bare 429 as rate limiting", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse(
          { message: "Too many requests" },
          { statusCode: 429, statusMessage: "Too Many Requests" },
        ),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("error");
    expect(result.detail).toBe("Rate-limited by Instagram.");
  });

  it("tells the user when Instagram cannot be reached", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgNetworkError(new Error("ECONNREFUSED")),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("error");
    expect(result.detail).toBe(
      "Could not reach Instagram. Check your connection.",
    );
  });

  it("names an unknown failure and its HTTP status", async () => {
    const client = new FakeInstagram();
    client.account.login.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse(
          { message: "Something broke" },
          { statusCode: 500, statusMessage: "Internal Server Error" },
        ),
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => client.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(result.state).toBe("error");
    expect(result.detail).toBe(
      "Instagram sign-in failed (IgResponseError, HTTP 500).",
    );
  });
});

describe("InstagramUserSession", () => {
  it("syncs the inbox and sends text through the private API", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status().state).toBe("connected");
    expect(
      events.filter((event) => event.type === "message").map((event) => event.data),
    ).toEqual([
      expect.objectContaining({
        chat: expect.objectContaining({ remote_id: "t1", title: "Friend" }),
        message: expect.objectContaining({
          remote_id: "m1",
          text: "hello",
          sender_name: "Friend",
          direction: "incoming",
        }),
      }),
    ]);

    const sent = await session.send({
      remote_id: "t1",
      kind: "text",
      text: "  hi there  ",
      media: null,
      poll: null,
      reply_to: null,
      thread_id: null,
      quick_replies: null,
      template: null,
    });
    expect(client.broadcasts).toEqual([{ threadId: "t1", text: "hi there" }]);
    expect(sent.remote_message_id).toBe("out-1");
    // The send ack arrives after the HTTP response so its remote id exists.
    await new Promise((resolve) => setTimeout(resolve, 1_600));
    expect(events.filter((event) => event.type === "receipt").map((event) => event.data)).toEqual([
      expect.objectContaining({
        chat_remote_id: "t1",
        message_remote_ids: ["out-1"],
        status: "sent",
      }),
    ]);

    await session.read({ remote_id: "t1", message_remote_ids: ["m1"] });
    expect(client.seen).toEqual(["m1"]);
    await session.delete({ remote_id: "t1", message_remote_id: "m1", for_everyone: true });
    expect(client.deleted).toEqual(["m1"]);
    await session.stop();
  });

  it("leaves a group thread and refuses to leave a 1:1 chat", async () => {
    events = [];
    const client = new FakeInstagram();
    const direct = thread([item("m1", "hello")]);
    const group = {
      ...thread([item("m2", "hey", "1700000001000000")]),
      thread_id: "g1",
      is_group: true,
      thread_title: "Federal Goon Bureau(FGB)",
      users: [
        { pk: 7, username: "friend", full_name: "Friend" },
        { pk: 8, username: "other", full_name: "Other" },
        { pk: 42, username: "me", full_name: "Me" },
      ],
    };
    client.pages = [[direct, group]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();

    await expect(session.leave({ remote_id: "t1" })).rejects.toThrow(
      "cannot leave a 1:1 chat",
    );
    expect(client.leaves).toEqual([]);

    client.leaveError = new IgResponseError(
      fakeResponse(
        { message: "refused", status: "fail" },
        { statusCode: 400, statusMessage: "Bad Request" },
      ),
    );
    await expect(session.leave({ remote_id: "g1" })).rejects.toThrow(
      "Instagram refused to leave this group chat.",
    );
    client.leaveError = null;

    await session.leave({ remote_id: "g1" });
    expect(client.leaves).toEqual(["g1"]);

    // The next inbox poll may still carry the left group; it must not re-emit
    // its messages or re-create the chat.
    events = [];
    client.pages = [[group]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    expect(events.filter((event) => event.type === "message")).toEqual([]);
    await session.stop();
  });

  it("deduplicates items across polls and emits only new messages", async () => {
    events = [];
    const client = new FakeInstagram();
    const existing = thread([item("m1", "hello")]);
    client.pages = [[existing]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();

    const newer = thread([
      item("m2", "again", "1700000001000000"),
      item("m1", "hello", "1700000000000000"),
    ]);
    client.pages = [[newer]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();

    const texts = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { text?: string } }).message.text);
    expect(texts).toEqual(["hello", "again"]);
    await session.stop();
  });

  it("reports an error when there is no saved session yet", async () => {
    events = [];
    const client = new FakeInstagram();
    const session = new InstagramUserSession(
      context({ session: null }),
      () => client.asClient(),
    );
    await session.start();
    // A missing session cannot finish interactively; staying `connecting`
    // would block Reconnect and retry the same failure forever.
    expect(session.status().state).toBe("error");
    expect(session.status().last_error).toMatch(/sign in/i);
    // The bridge never performs a silent password login on start.
    expect(client.account.login).not.toHaveBeenCalled();
    await session.stop();
  });

  it("reports an error when the saved session expired", async () => {
    events = [];
    const client = new FakeInstagram();
    client.state.deserialize.mockRejectedValueOnce(new Error("expired"));
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status().state).toBe("error");
    expect(session.status().last_error).toMatch(/expired/i);
    await session.stop();
  });

  it("rebuilds the IGT:2 header for sessions saved before the fix", async () => {
    events = [];
    const client = new FakeInstagram();
    client.cookieValues = { ds_user_id: "42", sessionid: "sid" };
    client.state.authorization = undefined;
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status().state).toBe("connected");
    expect(client.state.authorization).toBe(
      webSessionAuthorization({ ds_user_id: "42", sessionid: "sid" }),
    );
    await session.stop();
  });

  it("stays connecting when a live session needs a checkpoint code", async () => {
    events = [];
    const client = new FakeInstagram();
    client.user.info
      .mockImplementationOnce(async () => ({
        pk: 42,
        username: "me",
        full_name: "Me",
      }))
      .mockRejectedValueOnce(
        new IgCheckpointError(
          fakeResponse({
            message: "challenge_required",
            challenge: { url: "https://i.instagram.com/challenge/" },
          }),
        ),
      );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status().state).toBe("connecting");
    expect(session.status().last_error).toMatch(/security check/i);
    await session.stop();
  });

  it("reports unsupported capabilities instead of faking them", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    await expect(
      session.typing({ remote_id: "t1", is_typing: true }),
    ).rejects.toThrow(/typing/i);
    await session.stop();
  });

  it("sends and removes Instagram reactions through the private broadcast endpoint", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status().capabilities?.reactions).toBe(true);

    await session.react({
      remote_id: "t1",
      message_remote_id: "m1",
      emoji: "❤️",
      remove: false,
    });
    expect(client.reactionRequests[0]).toMatchObject({
      url: "/api/v1/direct_v2/threads/broadcast/reaction/",
      method: "POST",
      form: expect.objectContaining({
        action: "send_item",
        thread_ids: JSON.stringify(["t1"]),
        item_id: "m1",
        target_item_type: "text",
        reaction_type: "like",
        emoji: "❤",
        _csrftoken: "csrf-token",
        device_id: "android-test",
        _uuid: "uuid-test",
      }),
    });
    const first = client.reactionRequests[0]?.form;
    expect(first?.["mutation_token"]).toBe(first?.["client_context"]);

    await session.react({
      remote_id: "t1",
      message_remote_id: "m1",
      emoji: "😂",
      remove: false,
    });
    expect(client.reactionRequests[1]?.form).toMatchObject({
      reaction_type: "emoji",
      emoji: "😂",
    });

    await session.react({
      remote_id: "t1",
      message_remote_id: "m1",
      emoji: "❤️",
      remove: true,
    });
    expect(client.reactionRequests[2]?.form).toMatchObject({
      reaction_type: "unlike",
      emoji: "❤",
    });
    await session.stop();
  });

  it("returns an honest error when Instagram rejects a reaction", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    client.failReaction = new IgResponseError(
      fakeResponse({ message: "Something broke" }, { statusCode: 500 }),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    await expect(
      session.react({
        remote_id: "t1",
        message_remote_id: "m1",
        emoji: "❤️",
        remove: false,
      }),
    ).rejects.toThrow(/did not accept the reaction/i);
    await expect(
      session.react({
        remote_id: "t1",
        message_remote_id: "m1",
        emoji: "  ",
        remove: false,
      }),
    ).rejects.toThrow(/empty/i);
    await session.stop();
  });
});
