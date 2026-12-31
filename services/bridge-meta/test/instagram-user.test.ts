//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { BridgeUnavailableError } from "../src/errors.js";
import { loadConfig, type MetaConfig } from "../src/config.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import { InstagramLoginManager } from "../src/instagram-user/login.js";
import { InstagramUserSession, instagramAvatarUrl } from "../src/instagram-user/session.js";
import { normalizeInstagramPoll } from "../src/instagram-user/polls.js";
import {
  FileInstagramStateStore,
  MemoryInstagramStateStore,
} from "../src/instagram-user/state.js";
import { INSTAGRAM_ANDROID_PROFILE } from "../src/instagram-user/client.js";
import { INSTAGRAM_USER_CAPABILITIES } from "../src/meta/capabilities.js";
import { webSessionAuthorization } from "../src/instagram-user/web-session.js";
import type { InstagramClient } from "../src/instagram-user/client.js";
import type { AdapterSessionContext } from "../src/meta/session.js";
import type { ServerClient } from "../src/server-client.js";
import type { BridgeEventPayload, MediaRef } from "../src/types.js";
import { INSTAGRAM_ACCOUNT_ID, USER_ID, testConfig, waitFor } from "./helpers.js";

type Json = Record<string, unknown>;

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
]);
function mp4Bytes(): Buffer {
  const buffer = Buffer.alloc(16);
  buffer.writeUInt32BE(16, 0);
  buffer.write("ftyp", 4, "ascii");
  buffer.write("isom", 8, "ascii");
  return buffer;
}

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
    path?: string;
  } = {},
): never {
  return {
    request: {
      method: "POST",
      uri: { path: overrides.path ?? "/api/v1/accounts/login/" },
    },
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

function xmaItem(
  id: string,
  type: string,
  payload: Json,
  extra: Json = {},
): Json {
  return {
    item_id: id,
    user_id: 7,
    timestamp: "1700000000000000",
    item_type: type,
    [type]: [payload],
    ...extra,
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
  constructor(
    private readonly pages: Json[][],
    private readonly owner?: FakeInstagram,
  ) {}
  async items(): Promise<Json[]> {
    if (this.owner?.feedGate !== null && this.owner?.feedGate !== undefined) {
      await this.owner.feedGate;
    }
    const failure =
      this.owner?.inboxErrors.shift() ?? this.owner?.failInbox ?? null;
    if (failure !== null && failure !== undefined) throw failure;
    if (this.owner !== undefined) this.owner.pageCalls += 1;
    const page = this.pages.shift() ?? [];
    this.moreAvailable = this.pages.length > 0;
    return page;
  }
}

class FakeInstagram {
  readonly broadcasts: Array<{ threadId: string; text: string }> = [];
  readonly voiceBroadcasts: Array<{ threadId: string; bytes: number }> = [];
  readonly broadcastCalls: Array<{
    threadId: string;
    item: string;
    form?: Record<string, unknown>;
  }> = [];
  readonly seen: string[] = [];
  readonly deleted: string[] = [];
  readonly leaves: string[] = [];
  readonly muted: string[] = [];
  readonly unmuted: string[] = [];
  readonly uploads: Array<{ kind: string; bytes: number }> = [];
  readonly cookies: string[] = [];
  readonly reactionRequests: Array<{
    url?: string;
    method?: string;
    form?: Record<string, unknown>;
    qs?: Record<string, unknown>;
  }> = [];
  cookieValues: Record<string, string> = { ds_user_id: "42", sessionid: "sid" };
  pages: Json[][] = [];
  failInbox: Error | null = null;
  /** Errors thrown once each by the next inbox page fetch. */
  inboxErrors: Error[] = [];
  /** Await this promise before serving any inbox page (tests block sync). */
  feedGate: Promise<void> | null = null;
  inboxCalls = 0;
  pageCalls = 0;
  leaveError: Error | null = null;
  muteError: Error | null = null;
  failReaction: Error | null = null;
  /** Returned once by the next broadcast instead of the default response. */
  nextBroadcastResult: unknown = null;

  private recordBroadcast(
    threadId: string,
    options: { item: string; form?: Record<string, unknown> },
  ): unknown {
    this.broadcastCalls.push({
      threadId,
      item: options.item,
      ...(options.form === undefined ? {} : { form: options.form }),
    });
    if (this.nextBroadcastResult !== null) {
      const result = this.nextBroadcastResult;
      this.nextBroadcastResult = null;
      return result;
    }
    switch (options.item) {
      case "text":
        return { payload: { item_id: `out-${this.broadcasts.length}` } };
      case "configure_photo":
        return { payload: { item_id: "out-photo" } };
      case "configure_video":
        return { payload: { item_id: "out-video" } };
      case "share_voice":
        return { payload: { item_id: "out-voice" } };
      default:
        return { payload: { item_id: `out-${this.broadcastCalls.length}` } };
    }
  }

  /** Result returned by the next raw request.send call (one-shot). */
  nextRequestBody: unknown = null;
  failRequest: Error | null = null;
  /** Error thrown by the authenticated session-validation request. */
  validateError: Error | null = null;
  validationCalls = 0;
  /** Hook run when the validation request answers (simulates cookie rotation). */
  onValidate: (() => void) | null = null;

  readonly request = {
    defaults: {} as { timeout?: number },
    sign: (form: Record<string, unknown>) => ({
      ig_sig_key_version: "4",
      signed_body: JSON.stringify(form),
    }),
    send: vi.fn(
      async (options: {
        url?: string;
        method?: string;
        form?: Record<string, unknown>;
        qs?: Record<string, unknown>;
      }) => {
        if (options.url === "/api/v1/direct_v2/inbox/") {
          this.validationCalls += 1;
          this.onValidate?.();
          if (this.validateError !== null) throw this.validateError;
          return { statusCode: 200, body: { status: "ok" } };
        }
        this.reactionRequests.push(options);
        if (this.failRequest !== null) {
          const error = this.failRequest;
          this.failRequest = null;
          throw error;
        }
        if (this.failReaction !== null) throw this.failReaction;
        if (this.nextRequestBody !== null) {
          const body = this.nextRequestBody;
          this.nextRequestBody = null;
          return { statusCode: 200, body };
        }
        const url = options.url ?? "";
        if (url.includes("/broadcast/photo_attachment/")) {
          return {
            statusCode: 200,
            body: { status: "ok", payload: { item_id: "out-photo" } },
          };
        }
        if (url.includes("/broadcast/raven_attachment/")) {
          return {
            statusCode: 200,
            body: { status: "ok", payload: { item_id: "out-video" } },
          };
        }
        if (url.includes("/broadcast/voice_attachment/")) {
          return {
            statusCode: 200,
            body: { status: "ok", payload: { item_id: "out-voice" } },
          };
        }
        return { statusCode: 200, body: { status: "ok" } };
      },
    ),
  };

  readonly state = {
    authorization: undefined as string | undefined,
    appUserAgent: "Instagram 449.0.0.52.84 Android",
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
    directInbox: () => {
      this.inboxCalls += 1;
      return new FakeFeed(this.pages, this);
    },
  };

  readonly challenge = {
    auto: vi.fn(async () => ({ action: "close" })),
    sendSecurityCode: vi.fn(async () => ({ status: "ok" })),
  };

  readonly entity = {
    directThread: (threadId: string) => {
      const owner = this;
      const entity = {
        // Method syntax so `this` resolves through the reply proxy in the
        // session and lands on this.broadcast with merged extra form fields.
        async broadcast(options: { item: string; form?: Record<string, unknown> }) {
          return owner.recordBroadcast(threadId, options);
        },
        async broadcastText(text: string) {
          owner.broadcasts.push({ threadId, text });
          return this.broadcast({
            item: "text",
            form: { text },
          });
        },
        async broadcastPhoto() {
          return this.broadcast({
            item: "configure_photo",
            form: {},
          });
        },
        async broadcastVideo() {
          return this.broadcast({
            item: "configure_video",
            form: {},
          });
        },
        async broadcastVoice(options: { file: Buffer }) {
          owner.voiceBroadcasts.push({
            threadId,
            bytes: options.file.byteLength,
          });
          return this.broadcast({
            item: "share_voice",
            form: {},
          });
        },
        async markItemSeen(id: string) {
          owner.seen.push(id);
          return { status: "ok" };
        },
        async deleteItem(id: string) {
          owner.deleted.push(id);
          return { status: "ok" };
        },
        async leave() {
          if (owner.leaveError !== null) throw owner.leaveError;
          owner.leaves.push(threadId);
          return { status: "ok" };
        },
        async mute() {
          if (owner.muteError !== null) throw owner.muteError;
          owner.muted.push(threadId);
          return { status: "ok" };
        },
        async unmute() {
          if (owner.muteError !== null) throw owner.muteError;
          owner.unmuted.push(threadId);
          return { status: "ok" };
        },
      };
      return entity;
    },
  };

  asClient(): InstagramClient {
    return this as unknown as InstagramClient;
  }
}

function context(
  credentials: Record<string, unknown>,
  configOverrides: Partial<MetaConfig> = {},
  uploads?: Array<{
    viewOnce: boolean;
    kind: string;
    voiceNote?: boolean;
    durationMs?: number | null;
    mimeType?: string;
  }>,
  serverOverride?: ServerClient,
): AdapterSessionContext {
  const server: ServerClient = serverOverride ?? {
    fetchMedia: async (_base, _account, mediaId) => ({
      buffer: mediaId.includes("video") ? mp4Bytes() : mediaId.includes("voice") || mediaId.includes("audio") ? mp4Bytes() : JPEG_BYTES,
      contentType: mediaId.includes("video")
        ? "video/mp4"
        : mediaId.includes("voice") || mediaId.includes("audio")
          ? "audio/mp4"
          : "image/jpeg",
    }),
    uploadMedia: async (_base, _account, input): Promise<MediaRef> => {
      uploads?.push({
        viewOnce: input.viewOnce,
        kind: input.kind,
        voiceNote: input.voiceNote,
        durationMs: input.durationMs,
        mimeType: input.mimeType,
      });
      return {
        id: "media-1",
        kind: input.kind,
        mime_type: "image/jpeg",
        file_name: null,
        size_bytes: 5,
        width: 10,
        height: 10,
        duration_ms: null,
        thumbnail_available: false,
      };
    },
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
    config: testConfig({ instagramPollIntervalMs: 2_000, ...configOverrides }),
    logger,
    server,
    callbacks: {
      onEvent: (event: BridgeEventPayload) => events.push(event),
      onStatus: () => undefined,
    },
  };
}

async function startSynced(session: InstagramUserSession): Promise<void> {
  await session.start();
  await (session as unknown as { initialSync: Promise<void> | null })
    .initialSync;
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

  it("rebuilds the IGT:2 header and serialized state after validation rotates cookies", async () => {
    const client = new FakeInstagram();
    client.onValidate = () => {
      client.cookieValues = {
        ds_user_id: "42",
        sessionid: "validated-sid",
        csrftoken: "csrf",
      };
      // Simulate the server-issued stale header that must be rebuilt.
      client.state.authorization = webSessionAuthorization({
        ds_user_id: "42",
        sessionid: "pre-validation-sid",
      });
    };
    let seenAuthorization: string | undefined;
    client.user.info.mockImplementationOnce(async () => {
      seenAuthorization = client.state.authorization;
      return { pk: 42, username: "me", full_name: "Me" };
    });
    client.state.serialize.mockImplementation(async () => ({
      cookies: [`sessionid=${client.cookieValues["sessionid"]}`],
      authorization: client.state.authorization,
    }));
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
    expect(seenAuthorization).toBe(
      webSessionAuthorization({ ds_user_id: "42", sessionid: "validated-sid" }),
    );
    expect(result.credentials?.["session"]).toContain("validated-sid");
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

  it("applies the configured request timeout to password and web session clients", async () => {
    const passwordClient = new FakeInstagram();
    const passwordManager = new InstagramLoginManager({
      logger,
      clientFactory: () => passwordClient.asClient(),
      requestTimeoutMs: 12_345,
    });
    const password = await passwordManager.start("acc", {
      mode: "user",
      username: "me",
      password: "secret",
    });
    expect(password.state).toBe("connected");
    expect(passwordClient.request.defaults.timeout).toBe(12_345);

    const webClient = new FakeInstagram();
    const webManager = new InstagramLoginManager({
      logger,
      clientFactory: () => webClient.asClient(),
      requestTimeoutMs: 23_456,
    });
    const web = await webManager.start("acc", {
      mode: "user",
      username: "me",
      web_session: webSession,
    });
    expect(web.state).toBe("connected");
    expect(webClient.request.defaults.timeout).toBe(23_456);
  });

  it("passes the configured request timeout from the session manager to login", async () => {
    const client = new FakeInstagram();
    const manager = new MetaSessionManager({
      config: testConfig({ instagramRequestTimeoutMs: 7_777 }),
      logger,
      instagramClientFactory: () => client.asClient(),
    });
    try {
      const result = await manager.loginStart(
        INSTAGRAM_ACCOUNT_ID,
        { mode: "user", username: "me", password: "secret" },
        "instagram",
      );
      expect(result.state).toBe("connected");
      expect(client.request.defaults.timeout).toBe(7_777);
    } finally {
      await manager.shutdown();
    }
  });
});

describe("InstagramUserSession", () => {
  it("picks the largest avatar URL Instagram offers", () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL("./fixtures/instagram-inbox-avatars.json", import.meta.url),
        "utf8",
      ),
    ) as Json;
    const users = fixture["users"] as Json[];
    expect(instagramAvatarUrl(users[0]!)).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51.2885-19/abc_n.jpg?stp=dst-jpg_s320x320_tt6&oh=222&oe=BBBB",
    );
    // Only the signed 150 px crop: editing it makes the CDN answer 403.
    expect(instagramAvatarUrl(users[1]!)).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51.2885-19/self_n.jpg?stp=dst-jpg_s150x150_tt6&oh=444&oe=DDDD",
    );
    expect(instagramAvatarUrl({ profile_pic_url: "not a url" })).toBeNull();
    expect(instagramAvatarUrl({})).toBeNull();
  });

  it("emits Instagram chat and sender avatars and answers profile lookups", async () => {
    events = [];
    const client = new FakeInstagram();
    const fixture = JSON.parse(
      readFileSync(
        new URL("./fixtures/instagram-inbox-avatars.json", import.meta.url),
        "utf8",
      ),
    ) as Json;
    client.pages = [[fixture]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => event.data as {
        chat: { remote_id: string; avatar_url?: string };
        message: { sender_remote_id: string; sender_avatar?: string };
      });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.chat.avatar_url).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51.2885-19/abc_n.jpg?stp=dst-jpg_s320x320_tt6&oh=222&oe=BBBB",
    );
    expect(messages[0]?.message.sender_avatar).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51.2885-19/abc_n.jpg?stp=dst-jpg_s320x320_tt6&oh=222&oe=BBBB",
    );
    await expect(session.profilePicture("unknown")).resolves.toBeNull();
    await expect(session.profilePicture("t-avatars")).resolves.toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51.2885-19/abc_n.jpg?stp=dst-jpg_s320x320_tt6&oh=222&oe=BBBB",
    );
    await expect(session.profilePicture("7")).resolves.toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51.2885-19/abc_n.jpg?stp=dst-jpg_s320x320_tt6&oh=222&oe=BBBB",
    );
    await session.stop();
  });

  it("does not use a member face as a group's conversation avatar", async () => {
    events = [];
    const client = new FakeInstagram();
    const group = {
      ...thread([item("m-g", "hi")]),
      thread_id: "g-avatar",
      is_group: true,
      thread_title: "Group",
      users: [
        {
          pk: 7,
          username: "friend",
          full_name: "Friend",
          profile_pic_url: "https://scontent.example/friend.jpg?stp=dst-jpg_s150x150",
        },
        { pk: 42, username: "me", full_name: "Me" },
      ],
    };
    client.pages = [[group]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const data = events.find((event) => event.type === "message")?.data as {
      chat: Record<string, unknown>;
      message: { sender_avatar?: string };
    };
    expect(data.chat["avatar_url"]).toBeUndefined();
    expect(data.message.sender_avatar).toBe(
      "https://scontent.example/friend.jpg?stp=dst-jpg_s320x320",
    );
    await expect(session.profilePicture("g-avatar")).resolves.toBeNull();
    await session.stop();
  });

  it("syncs the inbox and sends text through the private API", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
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

  it("takes the sent id from the message_metadata entry that has one", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    // The first metadata entry belongs to something else (no item_id); the
    // sent id is in the second one. Index 0 must not decide the ack.
    client.nextBroadcastResult = {
      message_metadata: [
        { client_context: "ctx-other" },
        { item_id: "meta-item-2", client_context: "ctx-sent" },
      ],
    };
    const sent = await session.send({
      remote_id: "t1",
      kind: "text",
      text: "metadata",
      media: null,
      poll: null,
      reply_to: null,
      thread_id: null,
      quick_replies: null,
      template: null,
    });
    expect(sent.remote_message_id).toBe("meta-item-2");
    await session.stop();
  });

  it("uploads photos, videos and voice notes through rupload and attachment broadcasts", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "GET") {
        return new Response(JSON.stringify({ offset: 0 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const mediaId = url.includes("messenger_image")
        ? "img-media-id"
        : url.includes("messenger_video")
          ? "vid-media-id"
          : "aud-media-id";
      return new Response(JSON.stringify({ media_id: mediaId }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const session = new InstagramUserSession(context({}), () => client.asClient());
      await startSynced(session);
      const base = {
        remote_id: "t1",
        kind: "image",
        text: null,
        poll: null,
        reply_to: null,
        thread_id: null,
        quick_replies: null,
        template: null,
      };

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-photo" } };
      const photo = await session.send({
        ...base,
        media: {
          id: "media-image",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          view_once: false,
        },
      });
      expect(photo.remote_message_id).toBe("out-photo");
      const imageUrl = String(fetchMock.mock.calls[0]?.[0]);
      expect(imageUrl).toMatch(
        /^https:\/\/rupload\.facebook\.com\/messenger_image\/fb_uploader_\d+$/,
      );
      const imageInit = fetchMock.mock.calls[0]?.[1];
      expect(imageInit?.method).toBe("POST");
      const imageHeaders = new Headers(imageInit?.headers);
      expect(imageHeaders.get("authorization")).toMatch(/^Bearer IGT:2:/);
      expect(imageHeaders.get("ig-intended-user-id")).toBe("42");
      expect(imageHeaders.get("ig-u-ds-user-id")).toBe("42");
      expect(imageHeaders.get("x-entity-type")).toBe("image/jpeg");
      expect(imageHeaders.get("image_type")).toBe("FILE_ATTACHMENT");
      expect(imageHeaders.get("offset")).toBe("0");
      expect(imageHeaders.get("host")).toBeNull();
      expect(client.reactionRequests.at(-1)).toMatchObject({
        url: "/api/v1/direct_v2/threads/broadcast/photo_attachment/",
        form: expect.objectContaining({
          action: "send_item",
          thread_ids: JSON.stringify(["t1"]),
          attachment_fbid: "img-media-id",
          allow_full_aspect_ratio: "true",
          send_attribution: "inbox",
        }),
      });

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-video" } };
      const video = await session.send({
        ...base,
        kind: "video",
        media: {
          id: "media-video",
          kind: "video",
          mime_type: "video/mp4",
          file_name: "clip.mp4",
          view_once: false,
          duration_ms: 2_500,
        },
      });
      expect(video.remote_message_id).toBe("out-video");
      const videoUrls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(videoUrls.some((url) => /messenger_video\/[0-9a-f]{32}-0-\d+-/.test(url))).toBe(true);
      const lastVideoRequest = client.reactionRequests.at(-1);
      expect(lastVideoRequest).toMatchObject({
        url: "/api/v1/direct_v2/threads/broadcast/raven_attachment/",
        qs: { video: "1" },
      });
      const signedForm = lastVideoRequest?.form as { signed_body?: string };
      expect(String(signedForm?.signed_body)).toContain('"attachment_fbid":"vid-media-id"');
      expect(String(signedForm?.signed_body)).toContain('"video_result":"vid-media-id"');

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-voice" } };
      const voice = await session.send({
        ...base,
        kind: "voice",
        media: {
          id: "media-voice",
          kind: "voice",
          mime_type: "audio/mp4",
          file_name: "voice.m4a",
          view_once: false,
          voice_note: true,
        },
      });
      expect(voice.remote_message_id).toBe("out-voice");
      expect(client.reactionRequests.at(-1)).toMatchObject({
        url: "/api/v1/direct_v2/threads/broadcast/voice_attachment/",
        form: expect.objectContaining({
          attachment_fbid: "aud-media-id",
          waveform_sampling_frequency_hz: "10",
        }),
      });
      await session.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("archives incoming Instagram voice notes as audio uploads with a voice message", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const uploads: Array<{
      viewOnce: boolean;
      kind: string;
      voiceNote?: boolean;
      durationMs?: number | null;
      mimeType?: string;
    }> = [];
    const session = new InstagramUserSession(
      context({}, {}, uploads),
      () => client.asClient(),
    );
    await startSynced(session);
    const voiceItem: Json = {
      item_id: "voice1",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "voice_media",
      voice_media: {
        media: {
          audio: {
            audio_src: "https://scontent.cdninstagram.com/voice.m4a",
            duration: 32707,
          },
        },
      },
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(mp4Bytes(), {
          status: 200,
          // Meta's CDN mislabels m4a voice notes as video/mp4; sniffing fixes it.
          headers: { "content-type": "video/mp4" },
        }),
    );
    try {
      client.pages = [[thread([voiceItem])]];
      await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    } finally {
      fetchSpy.mockRestore();
    }
    expect(uploads).toEqual([
      {
        kind: "audio",
        viewOnce: false,
        voiceNote: true,
        durationMs: 32707,
        mimeType: "audio/mp4",
      },
    ]);
    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => event.data as {
        message: Record<string, unknown>;
        raw_metadata?: Json;
      });
    expect(messages).toHaveLength(1);
    expect(messages[0]?.message).toMatchObject({
      remote_id: "voice1",
      kind: "voice",
      media: expect.objectContaining({ id: "media-1" }),
    });
    expect(messages[0]?.message).not.toHaveProperty("text");
    expect(messages[0]?.raw_metadata).toMatchObject({ item_type: "voice_media" });
    await session.stop();
  });

  it("treats Instagram voice durations as milliseconds and validates them", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const uploads: Array<{ durationMs?: number | null }> = [];
    const session = new InstagramUserSession(
      context({}, {}, uploads),
      () => client.asClient(),
    );
    await startSynced(session);
    const voice = (
      id: string,
      audioExtra: Json,
      timestamp: string,
    ): Json => ({
      item_id: id,
      user_id: 7,
      timestamp,
      item_type: "voice_media",
      voice_media: {
        media: {
          audio: {
            audio_src: `https://scontent.cdninstagram.com/${id}.m4a`,
            ...audioExtra,
          },
        },
      },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(mp4Bytes(), {
          status: 200,
          headers: { "content-type": "video/mp4" },
        }),
    );
    try {
      client.pages = [
        [
          thread([
            voice("short", { duration: 800 }, "1700000002000000"),
            voice("long", { duration: 900_000 }, "1700000002000001"),
            voice(
              "alias",
              { duration: 999, duration_ms: 4_321 },
              "1700000002000002",
            ),
            voice("absent", {}, "1700000002000003"),
            voice("zero", { duration: 0 }, "1700000002000004"),
            voice("huge", { duration: 99_000_000 }, "1700000002000005"),
            voice(
              "null_alias",
              { duration_ms: null, duration: 32_707 },
              "1700000002000006",
            ),
            voice(
              "empty_alias",
              { duration_ms: "", duration: 32_707 },
              "1700000002000007",
            ),
            voice(
              "both_invalid",
              { duration_ms: null, duration: "" },
              "1700000002000008",
            ),
          ]),
        ],
      ];
      await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    } finally {
      fetchSpy.mockRestore();
    }
    expect(uploads.map((upload) => upload.durationMs)).toEqual([
      800,
      900_000,
      4_321,
      null,
      null,
      3_600_000,
      32_707,
      32_707,
      null,
    ]);
    await session.stop();
  });

  it("labels failed Instagram voice archive honestly and keeps the generic media placeholder", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const sessionContext = context({});
    sessionContext.server.uploadMedia = async () => {
      throw new BridgeUnavailableError(
        "failed to upload media (HTTP 400: bad_request: media kind does not match the MIME type)",
        502,
      );
    };
    const session = new InstagramUserSession(
      sessionContext,
      () => client.asClient(),
    );
    await startSynced(session);
    const voiceItem: Json = {
      item_id: "voice1",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "voice_media",
      voice_media: {
        media: {
          audio: {
            audio_src: "https://scontent.cdninstagram.com/voice.m4a",
            duration: 32707,
          },
        },
      },
    };
    const photoItem: Json = {
      item_id: "photo1",
      user_id: 7,
      timestamp: "1700000002000000",
      item_type: "media",
      media: {
        image_versions2: {
          candidates: [
            {
              url: "https://scontent.cdninstagram.com/photo.jpg",
              width: 10,
              height: 10,
            },
          ],
        },
      },
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(mp4Bytes(), {
          status: 200,
          headers: { "content-type": "audio/mp4" },
        }),
    );
    try {
      client.pages = [[thread([voiceItem, photoItem])]];
      await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    } finally {
      fetchSpy.mockRestore();
    }
    const byId = new Map(
      events
        .filter((event) => event.type === "message")
        .map((event) => {
          const data = event.data as {
            message: Record<string, unknown>;
            raw_metadata?: Json;
          };
          return [String(data.message["remote_id"]), data] as const;
        }),
    );
    expect(byId.get("voice1:unavailable")).toMatchObject({
      message: { kind: "text", text: "🎙 Voice message" },
      raw_metadata: { attachment_error: true },
    });
    expect(byId.get("photo1:unavailable")).toMatchObject({
      message: {
        kind: "text",
        text: "[Attachment could not be archived]",
      },
      raw_metadata: { attachment_error: true },
    });
    await session.stop();
  });

  it("wraps rejected Instagram media sends as BridgeError with safe logging", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const warn = vi.spyOn(logger, "warn");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    try {
      await expect(
        session.send({
          remote_id: "t1",
          kind: "image",
          text: null,
          media: {
            id: "media-image",
            kind: "image",
            mime_type: "image/jpeg",
            file_name: null,
            view_once: false,
          },
          poll: null,
          reply_to: null,
          thread_id: null,
          quick_replies: null,
          template: null,
        }),
      ).rejects.toMatchObject({
        name: "BridgeUnavailableError",
        code: "bridge_unavailable",
        statusCode: 502,
      });
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "photo",
          statusCode: 404,
          requestPath: "upload_image",
        }),
        "Instagram send failed",
      );
      await session.stop();
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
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
    await startSynced(session);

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

  it("mutes and unmutes a thread, reporting unsupported modes honestly", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);

    // Legacy muted: true maps to the mute endpoint.
    expect(await session.mute({ chat_id: "t1", muted: true })).toEqual({
      applied: true,
      platform_mode: "none",
    });
    expect(client.muted).toEqual(["t1"]);

    expect(
      await session.mute({ chat_id: "t1", muted: false, mode: "all" }),
    ).toEqual({ applied: true, platform_mode: "all" });
    expect(client.unmuted).toEqual(["t1"]);

    // Mentions-only and bounded mutes are not silently turned into a full
    // indefinite mute.
    expect(
      await session.mute({ chat_id: "t1", muted: true, mode: "mentions" }),
    ).toEqual({ applied: false, reason: "mentions_only_unsupported" });
    expect(
      await session.mute({
        chat_id: "t1",
        muted: true,
        mode: "none",
        seconds: 3_600,
      }),
    ).toEqual({ applied: false, reason: "duration_unsupported" });
    expect(client.muted).toEqual(["t1"]);
    expect(client.unmuted).toEqual(["t1"]);

    client.muteError = new IgResponseError(
      fakeResponse(
        { message: "refused", status: "fail" },
        { statusCode: 404, statusMessage: "Not Found" },
      ),
    );
    await expect(
      session.mute({ chat_id: "t1", muted: true, mode: "none" }),
    ).rejects.toThrow("Instagram refused to change this chat's mute setting.");
    client.muteError = null;

    await session.mute({ chat_id: "t1", muted: true, mode: "none" });
    expect(client.muted).toEqual(["t1", "t1"]);
    await session.stop();
  });

  it("deduplicates items across polls and emits only new messages", async () => {
    events = [];
    const client = new FakeInstagram();
    const existing = thread([item("m1", "hello")]);
    client.pages = [[existing]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);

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

  it("marks baseline history historical and later poll items live", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("h1", "old", "1700000000000000")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);

    client.pages = [[
      thread([
        item("h1", "old", "1700000000000000"),
        item("l1", "new", "1700000001000000"),
      ]),
    ]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();

    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { remote_id: string; historical?: boolean } }).message);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ remote_id: "h1", historical: true });
    expect(messages[1]).toMatchObject({ remote_id: "l1", historical: false });
    await session.stop();
  });

  it("emits historical messages for an explicit backfill page", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("newest", "newest", "1700000002000000")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    events = [];

    client.pages = [
      [thread([item("newest", "newest", "1700000002000000"), item("old1", "old", "1700000001000000")])],
      [thread([item("old2", "oldest", "1700000000000000")])],
    ];
    await (
      session as unknown as {
        syncInbox(generation?: number, options?: { maxPages?: number }): Promise<void>;
      }
    ).syncInbox(undefined, { maxPages: 2 });

    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { remote_id: string; historical?: boolean } }).message);
    expect(messages).toEqual([
      expect.objectContaining({ remote_id: "old1", historical: true }),
      expect.objectContaining({ remote_id: "old2", historical: true }),
    ]);
    await session.stop();
  });

  it("skips historical media downloads and emits a placeholder", async () => {
    events = [];
    const client = new FakeInstagram();
    const media = {
      item_id: "ph1",
      user_id: 7,
      timestamp: "1700000000000000",
      item_type: "media",
      media: {
        image_versions2: {
          candidates: [{ url: "https://cdn.example/photo.jpg", width: 10, height: 10 }],
        },
      },
    };
    client.pages = [[thread([media])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const message = events
      .filter((event) => event.type === "message")
      .map((event) => event.data as { message: Record<string, unknown>; raw_metadata?: Json })[0];
    expect(message?.message).toMatchObject({
      remote_id: "ph1",
      kind: "text",
      text: "📷 Photo",
      historical: true,
    });
    expect(message?.raw_metadata).toMatchObject({ media_skipped: "historical" });
    await session.stop();
  });

  it("maps raven_media with view_mode to view-once and normal media to normal", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("old", "hello", "1700000000000000")])]];
    const uploads: Array<{ viewOnce: boolean; kind: string }> = [];
    const session = new InstagramUserSession(
      context({}, {}, uploads),
      () => client.asClient(),
    );
    await startSynced(session);
    events = [];

    const mediaItem = (
      id: string,
      itemType: "media" | "raven_media",
      timestamp: string,
      viewMode?: string,
    ): Json => ({
      item_id: id,
      user_id: 7,
      timestamp,
      item_type: itemType,
      visual_media: {
        media: {
          image_versions2: {
            candidates: [
              {
                url: "https://scontent.cdninstagram.com/photo.jpg",
                width: 10,
                height: 10,
              },
            ],
          },
        },
        ...(viewMode === undefined ? {} : { view_mode: viewMode }),
      },
    });
    client.pages = [
      [
        thread([
          item("old", "hello", "1700000000000000"),
          mediaItem("raven-once", "raven_media", "1700000001000001", "once"),
          mediaItem("raven-replay", "raven_media", "1700000001000002", "replayable"),
          mediaItem("normal-photo", "media", "1700000001000003"),
        ]),
      ],
    ];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    );
    try {
      await (
        session as unknown as { syncInbox(): Promise<void> }
      ).syncInbox();
    } finally {
      fetchSpy.mockRestore();
    }

    const byId = new Map(
      events
        .filter((event) => event.type === "message")
        .map((event) => {
          const message = (event.data as { message: Record<string, unknown> }).message;
          return [message["remote_id"], message] as const;
        }),
    );
    expect(byId.get("raven-once")).toMatchObject({ view_once: true });
    expect(byId.get("raven-replay")).toMatchObject({ view_once: false });
    expect(byId.get("normal-photo")).toMatchObject({ view_once: false });
    expect(uploads.filter((upload) => upload.viewOnce)).toHaveLength(1);
    await session.stop();
  });

  it("keeps historical raven_media placeholders view-once and normal media normal", async () => {
    events = [];
    const client = new FakeInstagram();
    const raven: Json = {
      item_id: "raven-old",
      user_id: 7,
      timestamp: "1700000000000000",
      item_type: "raven_media",
      visual_media: {
        media: {
          image_versions2: {
            candidates: [
              { url: "https://cdn.example/raven.jpg", width: 10, height: 10 },
            ],
          },
        },
      },
    };
    const photo: Json = {
      item_id: "photo-old",
      user_id: 7,
      timestamp: "1700000000000001",
      item_type: "media",
      media: {
        image_versions2: {
          candidates: [
            { url: "https://cdn.example/photo.jpg", width: 10, height: 10 },
          ],
        },
      },
    };
    client.pages = [[thread([raven, photo])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const byId = new Map(
      events
        .filter((event) => event.type === "message")
        .map((event) => {
          const message = (event.data as { message: Record<string, unknown> }).message;
          return [message["remote_id"], message] as const;
        }),
    );
    expect(byId.get("raven-old")).toMatchObject({
      view_once: true,
      text: "View-once photo or video (already opened)",
    });
    expect(byId.get("photo-old")).toMatchObject({
      view_once: false,
      text: "📷 Photo",
    });
    await session.stop();
  });

  it("persists the sync cursor across restarts and polls only the recent page", async () => {
    events = [];
    const dir = mkdtempSync(join(tmpdir(), "bridge-meta-state-"));
    try {
      const store = new FileInstagramStateStore(dir);
      const first = new FakeInstagram();
      first.pages = [
        [thread([item("p1", "one", "1700000001000000")])],
        [thread([item("p2", "two", "1700000002000000")])],
        [thread([item("p3", "three", "1700000003000000")])],
        [thread([item("p4", "four", "1700000004000000")])],
      ];
      const sessionA = new InstagramUserSession(
        context({}),
        () => first.asClient(),
        store,
      );
      await startSynced(sessionA);
      expect(first.pageCalls).toBe(3);
      expect(
        events
          .filter((event) => event.type === "message")
          .map((event) => (event.data as { message: { historical?: boolean } }).message.historical),
      ).toEqual([true, true, true]);
      await sessionA.stop();

      events = [];
      const second = new FakeInstagram();
      second.pages = [[
        thread([
          item("p1", "one", "1700000001000000"),
          item("p2", "two", "1700000002000000"),
          item("p3", "three", "1700000003000000"),
        ]),
      ]];
      const sessionB = new InstagramUserSession(
        context({}),
        () => second.asClient(),
        new FileInstagramStateStore(dir),
      );
      await startSynced(sessionB);
      expect(second.pageCalls).toBe(1);
      expect(events.filter((event) => event.type === "message")).toEqual([]);

      second.pages = [[
        thread([
          item("p1", "one", "1700000001000000"),
          item("p2", "two", "1700000002000000"),
          item("p3", "three", "1700000003000000"),
          item("p4", "four", "1700000004000000"),
        ]),
      ]];
      await (sessionB as unknown as { syncInbox(): Promise<void> }).syncInbox();
      expect(second.pageCalls).toBe(2);
      const messages = events
        .filter((event) => event.type === "message")
        .map((event) => (event.data as { message: { remote_id: string; historical?: boolean } }).message);
      expect(messages).toEqual([
        expect.objectContaining({ remote_id: "p4", historical: false }),
      ]);
      await sessionB.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throttles state writes during polls and flushes on stop", async () => {
    events = [];
    const store = new MemoryInstagramStateStore();
    const save = vi.spyOn(store, "save");
    const client = new FakeInstagram();
    client.pages = [[thread([item("s1", "one")])]];
    const session = new InstagramUserSession(
      context({}),
      () => client.asClient(),
      store,
    );
    await startSynced(session);
    const afterStart = save.mock.calls.length;
    expect(afterStart).toBeGreaterThan(0);

    type PersistInternals = {
      syncInbox(): Promise<void>;
      lastPersistedAt: number;
    };
    const internals = session as unknown as PersistInternals;
    // A new item makes the state dirty, but a write inside the throttle
    // window is skipped: the JSON blob is not rewritten on every poll.
    internals.lastPersistedAt = Date.now();
    client.pages = [[thread([item("s1", "one"), item("s2", "two", "1700000002000000")])]];
    await internals.syncInbox();
    expect(save.mock.calls.length).toBe(afterStart);

    // Once the window has passed the next poll flushes the pending state.
    internals.lastPersistedAt = Date.now() - 10_000;
    client.pages = [[thread([item("s1", "one"), item("s2", "two", "1700000002000000")])]];
    await internals.syncInbox();
    expect(save.mock.calls.length).toBe(afterStart + 1);

    // A dirty state is flushed on stop even inside the window.
    internals.lastPersistedAt = Date.now();
    client.pages = [
      [
        thread([
          item("s1", "one"),
          item("s2", "two", "1700000002000000"),
          item("s3", "three", "1700000003000000"),
        ]),
      ],
    ];
    await internals.syncInbox();
    expect(save.mock.calls.length).toBe(afterStart + 1);
    await session.stop();
    expect(save.mock.calls.length).toBe(afterStart + 2);
    expect(store.load(INSTAGRAM_ACCOUNT_ID)?.threads["t1"]?.itemId).toBe("s3");
  });

  it("parses incoming Instagram quote replies and advertises replies", async () => {
    events = [];
    const client = new FakeInstagram();
    const nestedReply = {
      ...item("r1", "reply nested", "1700000001000000"),
      replied_to_message: {
        item_id: "m1",
        client_context: "ctx-1",
        user_id: 7,
        item_type: "text",
      },
    };
    const directReply = {
      ...item("r2", "reply direct", "1700000002000000"),
      replied_to_item_id: "m1",
      replied_to_client_context: "ctx-2",
    };
    client.pages = [[thread([item("m1", "hello"), nestedReply, directReply])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(session.status().capabilities?.replies).toBe(true);
    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { remote_id: string; reply_to_remote_id?: string } }).message);
    expect(messages.find((message) => message.remote_id === "r1")?.reply_to_remote_id).toBe("m1");
    expect(messages.find((message) => message.remote_id === "r2")?.reply_to_remote_id).toBe("m1");
    await session.stop();
  });

  it("sends Instagram replies with replied_to_item_id and client context", async () => {
    events = [];
    const client = new FakeInstagram();
    const original = { ...item("m1", "hello"), client_context: "ctx-1" };
    const plain = item("m2", "no context");
    client.pages = [[thread([original, plain])]];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "GET") {
          return new Response(JSON.stringify({ offset: 0 }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            media_id: url.includes("messenger_image")
              ? "img-1"
              : url.includes("messenger_video")
                ? "vid-1"
                : "aud-1",
          }),
          { status: 200 },
        );
      }),
    );
    try {
      const session = new InstagramUserSession(context({}), () => client.asClient());
      await startSynced(session);

      const base = {
        remote_id: "t1",
        kind: "text",
        text: " quoted ",
        media: null,
        poll: null,
        reply_to: "m1",
        thread_id: null,
        quick_replies: null,
        template: null,
      };
      await session.send(base);
      expect(client.broadcastCalls.at(-1)).toMatchObject({
        threadId: "t1",
        item: "text",
        form: expect.objectContaining({
          text: "quoted",
          replied_to_item_id: "m1",
          replied_to_client_context: "ctx-1",
        }),
      });

      await session.send({
        ...base,
        kind: "image",
        text: null,
        media: {
          id: "media-image",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          view_once: false,
        },
      });
      expect(client.reactionRequests.at(-1)).toMatchObject({
        url: "/api/v1/direct_v2/threads/broadcast/photo_attachment/",
        form: expect.objectContaining({
          replied_to_item_id: "m1",
          replied_to_client_context: "ctx-1",
        }),
      });

      await session.send({
        ...base,
        kind: "video",
        text: null,
        media: {
          id: "media-video",
          kind: "video",
          mime_type: "video/mp4",
          file_name: "clip.mp4",
          view_once: false,
        },
      });
      expect(client.reactionRequests.at(-1)).toMatchObject({
        url: "/api/v1/direct_v2/threads/broadcast/raven_attachment/",
        qs: { video: "1" },
      });
      expect(String(client.reactionRequests.at(-1)?.form?.signed_body)).toContain(
        '"replied_to_item_id":"m1"',
      );

      await session.send({
        ...base,
        kind: "voice",
        text: null,
        media: {
          id: "media-voice",
          kind: "voice",
          mime_type: "audio/mp4",
          file_name: "voice.m4a",
          view_once: false,
          voice_note: true,
        },
      });
      expect(client.reactionRequests.at(-1)).toMatchObject({
        url: "/api/v1/direct_v2/threads/broadcast/voice_attachment/",
        form: expect.objectContaining({
          replied_to_item_id: "m1",
          replied_to_client_context: "ctx-1",
        }),
      });

      await session.send({ ...base, text: "plain reply", reply_to: "m2" });
      const form = client.broadcastCalls.at(-1)?.form;
      expect(form).toMatchObject({ replied_to_item_id: "m2" });
      expect(form).not.toHaveProperty("replied_to_client_context");
      await session.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refreshes stale Instagram profile pictures on demand and handles errors", async () => {
    events = [];
    const expired =
      "https://scontent.example/friend.jpg?stp=dst-jpg_s320x320&oe=00000001";
    const fresh =
      "https://scontent.example/friend.jpg?stp=dst-jpg_s320x320&oe=FFFFFFFF";
    const withAvatar = (url: string): Json => ({
      ...thread([item("m1", "hello")]),
      thread_id: "t-avatar",
      users: [
        {
          pk: 7,
          username: "friend",
          full_name: "Friend",
          profile_pic_url: url,
        },
        { pk: 42, username: "me", full_name: "Me" },
      ],
    });
    const client = new FakeInstagram();
    client.pages = [[withAvatar(expired)]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const callsBefore = client.pageCalls;
    client.pages = [[withAvatar(fresh)]];
    await expect(session.profilePicture("t-avatar")).resolves.toBe(fresh);
    expect(client.pageCalls).toBe(callsBefore + 1);
    await expect(session.profilePicture("t-avatar")).resolves.toBe(fresh);
    expect(client.pageCalls).toBe(callsBefore + 1);
    await session.stop();

    // Concurrent lookups for the same stale id await the same refresh.
    events = [];
    const concurrent = new FakeInstagram();
    concurrent.pages = [[withAvatar(expired)]];
    const concurrentSession = new InstagramUserSession(
      context({}),
      () => concurrent.asClient(),
    );
    await startSynced(concurrentSession);
    const callsBeforeConcurrent = concurrent.pageCalls;
    concurrent.pages = [[withAvatar(fresh)]];
    let release!: () => void;
    concurrent.feedGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = concurrentSession.profilePicture("t-avatar");
    const second = concurrentSession.profilePicture("t-avatar");
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([fresh, fresh]);
    expect(concurrent.pageCalls).toBe(callsBeforeConcurrent + 1);
    concurrent.feedGate = null;
    await concurrentSession.stop();

    events = [];
    const failing = new FakeInstagram();
    failing.pages = [[withAvatar(expired)]];
    const failingSession = new InstagramUserSession(
      context({}),
      () => failing.asClient(),
    );
    await startSynced(failingSession);
    failing.inboxErrors.push(new Error("inbox down"));
    // A failed refresh is not evidence that the avatar is absent: the route
    // must answer 503 so the server keeps its short-lived unknown cache.
    await expect(
      failingSession.profilePicture("t-avatar"),
    ).rejects.toMatchObject({
      code: "bridge_unavailable",
      statusCode: 503,
    });
    await failingSession.stop();
  });

  it("reports a transient avatar miss when an expired URL cannot be refreshed", async () => {
    events = [];
    const expired =
      "https://scontent.example/friend.jpg?stp=dst-jpg_s320x320&oe=00000001";
    const client = new FakeInstagram();
    client.pages = [
      [
        {
          ...thread([item("m1", "hello")]),
          thread_id: "t-expired",
          users: [
            {
              pk: 7,
              username: "friend",
              full_name: "Friend",
              profile_pic_url: expired,
            },
            { pk: 42, username: "me", full_name: "Me" },
          ],
        },
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    client.inboxErrors.push(new Error("inbox down"));
    await expect(session.profilePicture("t-expired")).rejects.toMatchObject({
      code: "bridge_unavailable",
    });
    await session.stop();
  });

  it("reports an absent avatar for a known user with no picture", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        {
          ...thread([item("m1", "hello")]),
          thread_id: "t-no-pic",
          users: [
            { pk: 7, username: "friend", full_name: "Friend" },
            { pk: 42, username: "me", full_name: "Me" },
          ],
        },
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    // user.info also answers without a profile picture, so this is a
    // confirmed absence rather than a guessed one.
    await expect(session.profilePicture("7")).resolves.toBeNull();
    await session.stop();
  });

  it("reports an error when there is no saved session yet", async () => {
    events = [];
    const client = new FakeInstagram();
    const session = new InstagramUserSession(
      context({ session: null }),
      () => client.asClient(),
    );
    await startSynced(session);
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
    await startSynced(session);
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
    await startSynced(session);
    expect(session.status().state).toBe("connected");
    expect(client.state.authorization).toBe(
      webSessionAuthorization({ ds_user_id: "42", sessionid: "sid" }),
    );
    await session.stop();
  });

  it("stays connecting when a live session needs a checkpoint code", async () => {
    events = [];
    const client = new FakeInstagram();
    client.user.info.mockRejectedValueOnce(
      new IgCheckpointError(
        fakeResponse({
          message: "challenge_required",
          challenge: { url: "https://i.instagram.com/challenge/" },
        }),
      ),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(session.status().state).toBe("connecting");
    expect(session.status().last_error).toMatch(/security check/i);
    await session.stop();
  });

  it("advertises Instagram poll read/vote without poll creation or media captions", () => {
    expect(INSTAGRAM_USER_CAPABILITIES).toMatchObject({
      native_polls: true,
      native_poll_create: false,
      local_polls: false,
      media_captions: false,
    });
  });

  it("reports unsupported capabilities instead of faking them", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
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
    await startSynced(session);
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
        is_x_transport_forward: "false",
        send_silently: "false",
        is_shh_mode: "0",
        send_attribution: "message_reaction",
        btt_dual_send: "false",
        is_ae_dual_send: "false",
        nav_chain: expect.stringContaining("5rG:direct_thread:7"),
        thread_ids: JSON.stringify(["t1"]),
        item_id: "m1",
        item_type: "reaction",
        node_type: "item",
        target_item_type: "text",
        reaction_type: "like",
        reaction_status: "created",
        reaction_action_source: "double_tap",
        emoji: "❤",
        _csrftoken: "csrf-token",
        device_id: "android-test",
        _uuid: "uuid-test",
      }),
    });
    const first = client.reactionRequests[0]?.form;
    expect(first?.["mutation_token"]).toBe(first?.["client_context"]);
    expect(first?.["mutation_token"]).toBe(first?.["offline_threading_id"]);

    await session.react({
      remote_id: "t1",
      message_remote_id: "m1",
      emoji: "😂",
      remove: false,
    });
    expect(client.reactionRequests[1]?.form).toMatchObject({
      reaction_type: "like",
      reaction_status: "created",
      reaction_action_source: "emoji_picker",
      emoji: "😂",
    });

    await session.react({
      remote_id: "t1",
      message_remote_id: "m1",
      emoji: "❤️",
      remove: true,
    });
    expect(client.reactionRequests[2]?.form).toMatchObject({
      reaction_type: "like",
      reaction_status: "deleted",
      reaction_action_source: "double_tap",
      emoji: "❤",
    });
    await session.stop();
  });

  it("emits live reaction changes on an already-seen item and removes them again", async () => {
    events = [];
    const client = new FakeInstagram();
    const message = item("m1", "hello");
    client.pages = [[thread([message])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(events.filter((event) => event.type === "reaction")).toEqual([]);

    // Someone reacts to the existing message: the next poll sees it in place.
    message["reactions"] = {
      likes: [],
      likes_count: 0,
      emojis: [
        {
          timestamp: "1700000000002000",
          client_context: "1",
          sender_id: 7,
          emoji: "😂",
          super_react_type: "none",
        },
      ],
    };
    client.pages = [[thread([message])]];
    const sync = () => (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    await sync();
    const afterAdd = events.filter((event) => event.type === "reaction").map((e) => e.data);
    expect(afterAdd).toEqual([
      expect.objectContaining({
        chat_remote_id: "t1",
        message_remote_id: "m1",
        sender_remote_id: "7",
        emoji: "😂",
      }),
    ]);

    // An unchanged poll does not re-send the same reaction.
    client.pages = [[thread([message])]];
    await sync();
    expect(events.filter((event) => event.type === "reaction")).toHaveLength(1);

    // Switching emoji removes the old chip and adds the new one.
    message["reactions"] = {
      likes: [],
      likes_count: 0,
      emojis: [
        {
          timestamp: "1700000000003000",
          client_context: "2",
          sender_id: 7,
          emoji: "❤",
          super_react_type: "none",
        },
      ],
    };
    client.pages = [[thread([message])]];
    await sync();
    const afterSwitch = events
      .filter((event) => event.type === "reaction")
      .slice(1)
      .map((e) => e.data);
    expect(afterSwitch).toEqual([
      expect.objectContaining({ emoji: "😂", remove: true }),
      expect.objectContaining({ emoji: "❤" }),
    ]);

    // Removing the reaction emits a remove event.
    message["reactions"] = { likes: [], likes_count: 0, emojis: [] };
    client.pages = [[thread([message])]];
    await sync();
    const afterRemove = events
      .filter((event) => event.type === "reaction")
      .slice(3)
      .map((event) => event.data);
    expect(afterRemove).toEqual([
      expect.objectContaining({
        message_remote_id: "m1",
        sender_remote_id: "7",
        emoji: "❤",
        remove: true,
      }),
    ]);
    await session.stop();
  });

  it("parses standalone reaction items into reaction events", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        thread([
          item("m1", "hello"),
          {
            item_id: "r1",
            user_id: 7,
            timestamp: "1700000000005000",
            item_type: "reaction",
            reaction: { item_id: "m1", emoji: "👍" },
          },
        ]),
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(
      events
        .filter((event) => event.type === "reaction")
        .map((event) => event.data),
    ).toEqual([
      expect.objectContaining({
        chat_remote_id: "t1",
        message_remote_id: "m1",
        sender_remote_id: "7",
        emoji: "👍",
      }),
    ]);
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
    await startSynced(session);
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

  it("renders xma_clip as a reel message with a preview image", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const clip = thread([
      xmaItem("clip1", "xma_clip", {
        target_url:
          "https://www.instagram.com/reel/DhDxPLFNzUY/?id=4054300636533437720&is_sponsored=false",
        preview_url: "https://instagram.fprg1-1.fna.fbcdn.net/clip.jpg",
        preview_width: 480,
        preview_height: 853,
        header_title_text: "thecropdust",
      }),
    ]);
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const session = new InstagramUserSession(context({}), () => client.asClient());
      await startSynced(session);
      // A live item after the baseline still archives its preview.
      client.pages = [[clip]];
      await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
      const messages = events
        .filter((event) => event.type === "message")
        .map((event) => event.data as {
          message: { kind: string; text?: string; media?: { id: string } };
          raw_metadata?: Json;
        });
      expect(messages).toHaveLength(1);
      expect(messages[0]?.message).toMatchObject({
        remote_id: "clip1",
        kind: "image",
        media: expect.objectContaining({ id: "media-1" }),
      });
      expect(messages[0]?.message.text).toContain("Shared a reel");
      expect(messages[0]?.message.text).toContain("by thecropdust");
      expect(messages[0]?.message.text).toContain(
        "https://www.instagram.com/reel/DhDxPLFNzUY/",
      );
      expect(messages[0]?.message.text).not.toContain("xma_clip");
      expect(messages[0]?.raw_metadata).toMatchObject({
        item_type: "xma_clip",
        instagram_shortcode: "DhDxPLFNzUY",
        instagram_post_url: "https://www.instagram.com/reel/DhDxPLFNzUY/",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
        "https://instagram.fprg1-1.fna.fbcdn.net/clip.jpg",
      );
      await session.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to the reel link when the preview cannot be archived", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const clip = thread([
      xmaItem("clip2", "xma_clip", {
        target_url: "https://www.instagram.com/reel/ABC123/?is_sponsored=false",
        preview_url: "https://instagram.fprg1-1.fna.fbcdn.net/broken.jpg",
      }),
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    try {
      const session = new InstagramUserSession(context({}), () => client.asClient());
      await startSynced(session);
      client.pages = [[clip]];
      await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
      const messages = events
        .filter((event) => event.type === "message")
        .map((event) => (event.data as { message: { kind: string; text?: string } }).message);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ kind: "text" });
      expect(messages[0]?.text).toContain("Shared a reel");
      expect(messages[0]?.text).toContain("https://www.instagram.com/reel/ABC123/");
      expect(messages[0]?.text).not.toContain("Attachment could not be archived");
      await session.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders the other xma shares with honest labels and links", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        thread([
          xmaItem("post1", "xma_media_share", {
            target_url:
              "https://www.instagram.com/p/DhBKNQwoHbH/?is_sponsored=false",
            header_title_text: "cinema.shitposting",
          }),
          xmaItem(
            "story1",
            "xma_reel_share",
            {
              target_url:
                "https://www.instagram.com/stories/jachymsolta/4051148695836559309?reel_id=archiveDay:1",
            },
            { text: "Plzen lepsi bro", auxiliary_text: "Replied to your story" },
          ),
          xmaItem("profile1", "xma_profile", {
            target_url: "https://www.instagram.com/medina_instaholka",
            header_title_text: "medina_instaholka",
            header_subtitle_text: "Medina",
          }),
          xmaItem(
            "link1",
            "xma_link",
            {
              target_url:
                "https://l.instagram.com/?u=https%3A%2F%2Fmapy.com%2Fs%2Fmolagenara&e=abc",
              title_text: "Position on the map • Mapy.com",
              subtitle_text: "49.9911869N, 14.6672247E",
            },
            { text: "kdyžtak bydlí tady https://mapy.com/s/molagenara" },
          ),
          xmaItem("story2", "xma_story_share", {
            caption_body_text: "Story unavailable",
            target_url: null,
          }),
          xmaItem(
            "music1",
            "generic_xma",
            {
              target_url:
                "https://www.instagram.com/_n/reels_audio_page?audio_id=631333930633727",
              title_text: "I Saw Mommy Kissing Santa Claus",
              subtitle_text: "Jackson 5",
            },
            { music_sticker: { artist_name: "The Jackson 5" } },
          ),
          xmaItem("mention1", "xma_reel_mention", {
            target_url:
              "https://www.instagram.com/stories/jachymsolta/4049126945225487144?reel_id=1",
          }),
        ]),
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { remote_id: string; text?: string } }).message);
    const byId = Object.fromEntries(messages.map((message) => [message.remote_id, message.text]));
    expect(byId["post1"]).toContain("Shared a post");
    expect(byId["post1"]).toContain("by cinema.shitposting");
    expect(byId["post1"]).toContain("https://www.instagram.com/p/DhBKNQwoHbH/");
    expect(byId["story1"]).toContain("Shared a story");
    expect(byId["story1"]).toContain("Plzen lepsi bro");
    expect(byId["story1"]).toContain(
      "https://www.instagram.com/stories/jachymsolta/4051148695836559309/",
    );
    expect(byId["profile1"]).toContain("Shared a profile");
    expect(byId["profile1"]).toContain("medina_instaholka — Medina");
    expect(byId["profile1"]).toContain("https://www.instagram.com/medina_instaholka");
    expect(byId["link1"]).toContain("Shared a link");
    expect(byId["link1"]).toContain("kdyžtak bydlí tady");
    expect(byId["link1"]).not.toContain("l.instagram.com");
    expect(byId["story2"]).toContain("Shared a story");
    expect(byId["story2"]).toContain("Story unavailable");
    expect(byId["music1"]).toContain("Shared music");
    expect(byId["music1"]).toContain("I Saw Mommy Kissing Santa Claus — Jackson 5");
    expect(byId["mention1"]).toContain("Mentioned in a story");
    expect(byId["mention1"]).toContain(
      "https://www.instagram.com/stories/jachymsolta/4049126945225487144/",
    );
    for (const message of messages) {
      expect(message.text).not.toMatch(/^\[.* message\]$/);
    }
    await session.stop();
  });

  it("never shows the raw placeholder for unknown item types", async () => {
    events = [];
    const warn = vi.spyOn(logger, "warn");
    const client = new FakeInstagram();
    client.pages = [
      [
        thread([
          {
            item_id: "u1",
            user_id: 7,
            timestamp: "1700000000000000",
            item_type: "brand_new_attachment",
            text: "private body",
            secret: "token-value",
            nested_container: { hidden_value: "nested-secret", kind: "unknown" },
          },
          {
            item_id: "e1",
            user_id: 7,
            timestamp: "1700000001000000",
            item_type: "expired_placeholder",
            text: "",
          },
          {
            item_id: "u2",
            user_id: 7,
            timestamp: "1700000002000000",
            item_type: "brand_new_attachment",
            secret: "second-secret",
          },
        ]),
      ],
    ];
    try {
      const session = new InstagramUserSession(context({}), () => client.asClient());
      await startSynced(session);
      const messages = events
        .filter((event) => event.type === "message")
        .map((event) => (event.data as { message: { remote_id: string; kind: string; text?: string } }).message);
      expect(messages[0]).toMatchObject({
        remote_id: "u1",
        kind: "text",
        text: "Sent an attachment",
      });
      expect(messages[0]?.text).not.toContain("brand_new_attachment");
      expect(messages[1]).toMatchObject({
        remote_id: "e1",
        kind: "text",
        text: "This message is no longer available.",
      });
      expect(messages[2]).toMatchObject({
        remote_id: "u2",
        kind: "text",
        text: "Sent an attachment",
      });
      const unknownCalls = warn.mock.calls.filter(
        ([, message]) => message === "unhandled Instagram item type",
      );
      expect(unknownCalls).toHaveLength(1);
      expect(unknownCalls[0]?.[0]).toMatchObject({
        itemType: "brand_new_attachment",
        itemKeys: expect.arrayContaining(["text", "secret", "nested_container"]),
        containerKeys: {
          nested_container: expect.arrayContaining(["hidden_value", "kind"]),
        },
      });
      const logged = JSON.stringify(unknownCalls);
      expect(logged).not.toContain("private body");
      expect(logged).not.toContain("token-value");
      expect(logged).not.toContain("nested-secret");
      expect(logged).not.toContain("second-secret");
      await session.stop();
    } finally {
      warn.mockRestore();
    }
  });

  it("maps Instagram call events to call messages with call metadata", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        thread([
          {
            item_id: "call-1",
            user_id: 7,
            timestamp: "1700000000000000",
            item_type: "video_call_event",
            video_call_event: {
              call_id: "CALL-1",
              video_call_event_type: "video_call_started",
              is_group_call: false,
            },
          },
          {
            item_id: "call-2",
            user_id: 7,
            timestamp: "1700000001000000",
            item_type: "video_call_event",
            call_id: "CALL-2",
            event: "video_call_missed",
          },
          {
            item_id: "call-3",
            user_id: 7,
            timestamp: "1700000002000000",
            item_type: "video_call_event",
            video_call_event: {
              call_id: "CALL-3",
              status: "video_call_ended",
              call_type: "video",
            },
          },
          {
            item_id: "call-4",
            user_id: 7,
            timestamp: "1700000003000000",
            item_type: "audio_call_event",
            audio_call_event: {
              call_id: "CALL-4",
              video_call_event_type: "declined",
              is_video: false,
            },
          },
          {
            item_id: "call-5",
            user_id: 7,
            timestamp: "1700000004000000",
            item_type: "video_call",
            call: { call_id: "CALL-5", state: "ringing", is_group: true },
          },
          {
            item_id: "call-6",
            user_id: 7,
            timestamp: "1700000005000000",
            item_type: "video_call_event",
            video_call_event: { id: "CALL-6", action: "answered" },
          },
          {
            item_id: "call-7",
            user_id: 7,
            timestamp: "1700000006000000",
            item_type: "video_call_event",
            video_call_event: { video_call_event_type: "started" },
          },
          {
            item_id: "call-8",
            user_id: 7,
            item_type: "video_call_event",
            video_call_event: {
              call_id: "CALL-8",
              video_call_event_type: "ended",
              timestamp: "1700000007000000",
            },
          },
        ]),
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const payloads = events
      .filter((event) => event.type === "message")
      .map(
        (event) =>
          event.data as {
            message: Record<string, unknown>;
            raw_metadata: Json;
          },
      );
    expect(payloads).toHaveLength(8);
    expect(payloads.map((payload) => payload.message.text)).not.toContain(
      "Sent an attachment",
    );
    expect(payloads[0]?.message).toMatchObject({
      remote_id: "call-1",
      kind: "call",
      text: null,
      call: {
        call_id: "CALL-1",
        status: "started",
        is_video: true,
        is_group: false,
      },
    });
    expect(payloads[0]?.raw_metadata).toMatchObject({
      platform: "instagram",
      item_id: "call-1",
      item_type: "video_call_event",
      thread_id: "t1",
      call_id: "CALL-1",
      status: "started",
      is_video: true,
      is_group: false,
    });
    expect(payloads.map((payload) => payload.raw_metadata)).toMatchObject([
      {
        call_id: "CALL-1",
        status: "started",
        is_video: true,
        is_group: false,
      },
      {
        call_id: "CALL-2",
        status: "missed",
        is_video: true,
        is_group: false,
      },
      {
        call_id: "CALL-3",
        status: "ended",
        is_video: true,
        is_group: false,
      },
      {
        call_id: "CALL-4",
        status: "declined",
        is_video: false,
        is_group: false,
      },
      {
        call_id: "CALL-5",
        status: "started",
        is_video: true,
        is_group: true,
      },
      {
        call_id: "CALL-6",
        status: "answered",
        is_video: true,
        is_group: false,
      },
      {
        call_id: "call-7",
        status: "started",
        is_video: true,
        is_group: false,
      },
      {
        call_id: "CALL-8",
        status: "ended",
        is_video: true,
        is_group: false,
      },
    ]);
    expect(payloads[7]?.message).toMatchObject({
      remote_id: "call-8",
      kind: "call",
      text: null,
      timestamp: new Date(1700000007000).toISOString(),
    });
    await session.stop();
  });

  it("maps call-like action_log items with call fields to call events", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        thread([
          {
            item_id: "log-1",
            user_id: 7,
            timestamp: "1700000000000000",
            item_type: "action_log",
            action_log: { description: "Video call Started at 23:11" },
            call_id: "CALL-LOG",
          },
          {
            item_id: "log-2",
            user_id: 7,
            timestamp: "1700000001000000",
            item_type: "action_log",
            action_log: { description: "Video call Started at 23:11" },
          },
          {
            item_id: "log-3",
            user_id: 7,
            timestamp: "1700000002000000",
            item_type: "action_log",
            action_log: { description: "You changed the chat theme" },
            call_id: "CALL-IGNORED",
          },
        ]),
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const payloads = events
      .filter((event) => event.type === "message")
      .map(
        (event) =>
          event.data as {
            message: Record<string, unknown>;
            raw_metadata: Json;
          },
      );
    expect(payloads).toHaveLength(3);
    expect(payloads[0]?.message).toMatchObject({
      remote_id: "log-1",
      kind: "call",
      text: null,
    });
    expect(payloads[0]?.raw_metadata).toMatchObject({
      item_type: "action_log",
      call_id: "CALL-LOG",
      status: "started",
      is_video: true,
      is_group: false,
    });
    expect(payloads[1]?.message).toMatchObject({
      remote_id: "log-2",
      kind: "system",
      text: "Video call Started at 23:11",
    });
    expect(payloads[2]?.raw_metadata).toMatchObject({
      item_type: "action_log",
      activity_type: "theme_changed",
      activity_actor_ids: ["7"],
    });
    expect(payloads[2]?.message).toMatchObject({
      remote_id: "log-3",
      kind: "system",
      text: "You changed the chat theme",
    });
    await session.stop();
  });

  it("skips missing, blank, and generic Chat updated action_log entries and marks them seen", async () => {
    events = [];
    const store = new MemoryInstagramStateStore();
    const client = new FakeInstagram();
    const actionLogItem = (
      id: string,
      timestamp: string,
      actionLog?: Json,
    ): Json => ({
      item_id: id,
      user_id: 7,
      timestamp,
      item_type: "action_log",
      ...(actionLog === undefined ? {} : { action_log: actionLog }),
    });
    client.pages = [
      [
        thread([
          actionLogItem("log-missing", "1700000000000001"),
          actionLogItem("log-blank", "1700000000000002", {
            description: "   \n  ",
          }),
          actionLogItem("log-generic-dot", "1700000000000003", {
            description: "Chat updated.",
          }),
          actionLogItem("log-generic", "1700000000000004", {
            description: "  CHAT UPDATED  ",
          }),
          actionLogItem("log-generic-thread", "1700000000000005", {
            description: "Thread updated.",
          }),
        ]),
      ],
    ];
    const session = new InstagramUserSession(
      context({}),
      () => client.asClient(),
      store,
    );
    await startSynced(session);
    expect(events.filter((event) => event.type === "message")).toEqual([]);
    await session.stop();

    const saved = store.load(INSTAGRAM_ACCOUNT_ID);
    expect(saved?.seen).toEqual(
      expect.arrayContaining([
        "log-missing",
        "log-blank",
        "log-generic-dot",
        "log-generic",
        "log-generic-thread",
      ]),
    );
    expect(saved?.threads["t1"]?.itemId).toBe("log-generic-thread");
  });

  it("emits meaningful action_log entries once, trimmed, with activity metadata", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [
      [
        thread([
          {
            item_id: "log-join",
            user_id: 7,
            timestamp: "1700000001000000",
            item_type: "action_log",
            action_log: {
              description: "  Alice   joined\n the group  ",
              action_id: "act-join-1",
              target_user_ids: [99],
            },
          },
        ]),
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const payloads = events
      .filter((event) => event.type === "message")
      .map(
        (event) =>
          event.data as {
            message: Record<string, unknown>;
            raw_metadata: Json;
          },
      );
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.message).toMatchObject({
      remote_id: "log-join",
      kind: "system",
      text: "Alice joined the group",
    });
    expect(payloads[0]?.raw_metadata).toMatchObject({
      platform: "instagram",
      item_id: "log-join",
      item_type: "action_log",
      thread_id: "t1",
      activity_id: "act-join-1",
      activity_type: "member_joined",
      activity_actor_ids: ["7"],
      activity_target_ids: ["99"],
    });
    await session.stop();
  });

  it("dedupes repeated action_log entries across polls and reconnects", async () => {
    events = [];
    const store = new MemoryInstagramStateStore();
    const timerLog = (id: string, timestamp: string): Json => ({
      item_id: id,
      user_id: 7,
      timestamp,
      item_type: "action_log",
      action_log: {
        description: "You changed the disappearing message timer",
        action_id: "act-timer-1",
      },
    });
    const pinnedLog = (id: string, timestamp: string): Json => ({
      item_id: id,
      user_id: 7,
      timestamp,
      item_type: "action_log",
      action_log: { description: "You pinned a message" },
    });
    const texts = (): Array<string | null | undefined> =>
      events
        .filter((event) => event.type === "message")
        .map(
          (event) =>
            (event.data as { message: { text?: string | null } }).message.text,
        );

    const client = new FakeInstagram();
    client.pages = [[thread([timerLog("a1", "1700000001000000")])]];
    const session = new InstagramUserSession(
      context({}),
      () => client.asClient(),
      store,
    );
    await startSynced(session);
    expect(texts()).toEqual(["You changed the disappearing message timer"]);

    // A repeated action id with a new item id, plus an action without an id
    // repeated at the same timestamp under another item id, must stay silent.
    client.pages = [
      [
        thread([
          timerLog("a1", "1700000001000000"),
          timerLog("a2", "1700000002000000"),
          pinnedLog("p1", "1700000003000000"),
        ]),
      ],
    ];
    await (
      session as unknown as { syncInbox(): Promise<void> }
    ).syncInbox();
    expect(texts()).toEqual([
      "You changed the disappearing message timer",
      "You pinned a message",
    ]);

    client.pages = [
      [
        thread([
          timerLog("a1", "1700000001000000"),
          timerLog("a2", "1700000002000000"),
          pinnedLog("p1", "1700000003000000"),
          pinnedLog("p2", "1700000003000000"),
        ]),
      ],
    ];
    await (
      session as unknown as { syncInbox(): Promise<void> }
    ).syncInbox();
    expect(texts()).toEqual([
      "You changed the disappearing message timer",
      "You pinned a message",
    ]);
    await session.stop();

    // After a restart the same action id arriving with a newer cursor and a
    // new item id must still be deduped from persisted state.
    events = [];
    const reconnected = new FakeInstagram();
    reconnected.pages = [
      [
        thread([
          timerLog("a1", "1700000001000000"),
          timerLog("a2", "1700000002000000"),
          pinnedLog("p1", "1700000003000000"),
          timerLog("a3", "1700000004000000"),
        ]),
      ],
    ];
    const restarted = new InstagramUserSession(
      context({}),
      () => reconnected.asClient(),
      store,
    );
    await startSynced(restarted);
    expect(events.filter((event) => event.type === "message")).toEqual([]);
    await restarted.stop();
  });

  it("resolves start before the initial inbox sync finishes and emits after release", async () => {
    events = [];
    const client = new FakeInstagram();
    let release!: () => void;
    client.feedGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status()).toMatchObject({
      state: "connected",
      connected: true,
    });
    expect(events.filter((event) => event.type === "message")).toHaveLength(0);
    // connect() and start() share one self-user lookup.
    expect(client.user.info).toHaveBeenCalledTimes(1);
    expect(client.inboxCalls).toBe(1);

    release();
    await (session as unknown as { initialSync: Promise<void> }).initialSync;
    const messages = events.filter((event) => event.type === "message");
    expect(messages).toHaveLength(1);
    expect(
      (messages[0]?.data as { message: { remote_id: string } }).message
        .remote_id,
    ).toBe("m1");
    await session.stop();
  });

  it("does not start a second inbox fetch when poll runs during the initial sync", async () => {
    events = [];
    const client = new FakeInstagram();
    let release!: () => void;
    client.feedGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    await (session as unknown as { poll(): Promise<void> }).poll();
    expect(client.inboxCalls).toBe(1);
    release();
    await (session as unknown as { initialSync: Promise<void> }).initialSync;
    expect(client.inboxCalls).toBe(1);
    expect(events.filter((event) => event.type === "message")).toHaveLength(1);
    await session.stop();
  });

  it("ignores a second start while the session is already running", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    await session.start();
    await session.start();
    expect(client.inboxCalls).toBe(1);
    await session.stop();
  });

  it("keeps the session connected when the initial inbox sync fails transiently", async () => {
    events = [];
    const warn = vi.spyOn(logger, "warn");
    const client = new FakeInstagram();
    client.inboxErrors.push(new Error("temporary inbox failure"));
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    try {
      await startSynced(session);
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect((session as unknown as { failures: number }).failures).toBe(1);
      expect(
        (session as unknown as { pollTimer: unknown }).pollTimer,
      ).not.toBeNull();
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: INSTAGRAM_ACCOUNT_ID }),
        "Instagram initial inbox sync failed",
      );
      expect(events.filter((event) => event.type === "message")).toHaveLength(0);

      // The next poll retries the inbox and ingests the page.
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect(events.filter((event) => event.type === "message")).toHaveLength(1);
      await session.stop();
    } finally {
      warn.mockRestore();
    }
  });

  it("signs the session out when the initial inbox sync hits an auth failure", async () => {
    events = [];
    const client = new FakeInstagram();
    client.inboxErrors.push(
      new IgResponseError(
        fakeResponse(
          { message: "login_required" },
          { statusCode: 401, statusMessage: "Unauthorized" },
        ),
      ),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(session.status()).toMatchObject({
      state: "error",
      connected: false,
      last_error:
        "Instagram signed this session out. Sign in again to reconnect.",
    });
    expect((session as unknown as { running: boolean }).running).toBe(false);
    await session.stop();
  });

  it("stays disconnected and emits nothing when stopped during the initial sync", async () => {
    events = [];
    const client = new FakeInstagram();
    let release!: () => void;
    client.feedGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    await session.stop();
    expect(session.status()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
    const countAfterStop = events.length;
    release();
    await (session as unknown as { initialSync: Promise<void> }).initialSync;
    expect(session.status()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
    expect(events.length).toBe(countAfterStop);
    expect(events.filter((event) => event.type === "message")).toHaveLength(0);
  });

  it("applies the configured request timeout to the session client", async () => {
    events = [];
    const client = new FakeInstagram();
    const session = new InstagramUserSession(
      context({}, { instagramRequestTimeoutMs: 9_000 }),
      () => client.asClient(),
    );
    await startSynced(session);
    expect(client.request.defaults.timeout).toBe(9_000);
    await session.stop();
  });

  it("parses INSTAGRAM_REQUEST_TIMEOUT_MS with defaults and bounds", () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).instagramRequestTimeoutMs).toBe(
      15_000,
    );
    expect(
      loadConfig({
        INSTAGRAM_REQUEST_TIMEOUT_MS: "2500",
      } as NodeJS.ProcessEnv).instagramRequestTimeoutMs,
    ).toBe(2_500);
    expect(() =>
      loadConfig({
        INSTAGRAM_REQUEST_TIMEOUT_MS: "999",
      } as NodeJS.ProcessEnv),
    ).toThrow(/INSTAGRAM_REQUEST_TIMEOUT_MS/);
    expect(() =>
      loadConfig({
        INSTAGRAM_REQUEST_TIMEOUT_MS: "120001",
      } as NodeJS.ProcessEnv),
    ).toThrow(/INSTAGRAM_REQUEST_TIMEOUT_MS/);
  });

  it("parses BRIDGE_META_STATE_DIR with a .run default and empty override", () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).stateDir).toBe(".run");
    expect(
      loadConfig({
        BRIDGE_META_STATE_DIR: "  /var/lib/ppipac  ",
      } as NodeJS.ProcessEnv).stateDir,
    ).toBe("/var/lib/ppipac");
    expect(
      loadConfig({ BRIDGE_META_STATE_DIR: "" } as NodeJS.ProcessEnv).stateDir,
    ).toBe("");
  });

  it("stays disconnected when stopped while connect is still deserializing", async () => {
    events = [];
    const client = new FakeInstagram();
    let release!: () => void;
    client.state.deserialize.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    const startPromise = session.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await session.stop();
    release();
    await startPromise;
    expect(session.status()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
    expect(client.user.info).not.toHaveBeenCalled();
    expect(
      events.some(
        (event) =>
          event.type === "connection" &&
          (event.data as { state?: string }).state === "connected",
      ),
    ).toBe(false);
  });

  it("does not report a user disconnect on graceful stop", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(session.status().state).toBe("connected");
    events = [];

    await session.stop({ reportConnection: false });
    expect(session.status()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
    await session.stop({ reportConnection: false });
    expect(events.filter((event) => event.type === "connection")).toEqual([]);
  });

  it("still reports real disconnects and explicit user stops", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    events = [];

    await session.stop();
    const stopped = events.filter((event) => event.type === "connection");
    expect(stopped).toHaveLength(1);
    expect(stopped[0]?.data).toMatchObject({ state: "disconnected" });
    // A repeated stop is not a second user-visible transition.
    await session.stop();
    expect(events.filter((event) => event.type === "connection")).toHaveLength(
      1,
    );

    events = [];
    const expiring = new FakeInstagram();
    expiring.validateError = new IgResponseError(
      fakeResponse(
        { message: "login_required" },
        {
          statusCode: 401,
          statusMessage: "Unauthorized",
          path: "/api/v1/direct_v2/inbox/",
        },
      ),
    );
    const expiredSession = new InstagramUserSession(
      context({}),
      () => expiring.asClient(),
    );
    await startSynced(expiredSession);
    expect(expiredSession.status()).toMatchObject({
      state: "error",
      last_error_code: "login_required",
    });
    const authEvents = events.filter((event) => event.type === "connection");
    expect(authEvents.some((event) => event.data.state === "error")).toBe(true);
    expect((authEvents.at(-1)?.data as { last_error_code?: string }).last_error_code).toBe(
      "login_required",
    );
    await expiredSession.stop({ reportConnection: false });
  });

  it("does not report a network failure as an expired session", async () => {
    events = [];
    const client = new FakeInstagram();
    client.user.info.mockRejectedValueOnce(
      new IgNetworkError(new Error("ECONNREFUSED")),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await session.start();
    expect(session.status().state).toBe("error");
    expect(session.status().last_error).toBe(
      "Instagram could not be reached. The bridge will retry when you reconnect.",
    );
    await session.stop();

    const timedOut = new FakeInstagram();
    timedOut.user.info.mockRejectedValueOnce(
      Object.assign(new Error("timeout of 15000ms exceeded"), {
        name: "TimeoutError",
      }),
    );
    const timeoutSession = new InstagramUserSession(
      context({}),
      () => timedOut.asClient(),
    );
    await timeoutSession.start();
    expect(timeoutSession.status().state).toBe("error");
    expect(timeoutSession.status().last_error).toBe(
      "Instagram could not be reached. The bridge will retry when you reconnect.",
    );
    await timeoutSession.stop();
  });

  it("seeds existing item reactions during ingest", async () => {
    events = [];
    const client = new FakeInstagram();
    const message = item("m1", "hello");
    message["reactions"] = {
      likes: [{ sender_id: 7, timestamp: "1700000000001000" }],
      likes_count: 1,
      emojis: [
        {
          timestamp: "1700000000002000",
          client_context: "1",
          sender_id: 7,
          emoji: "😂",
          super_react_type: "none",
        },
        {
          timestamp: "1700000000003000",
          client_context: "2",
          sender_id: 42,
          emoji: "❤",
          super_react_type: "none",
        },
      ],
    };
    client.pages = [[thread([message])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const reactions = events
      .filter((event) => event.type === "reaction")
      .map((event) => event.data);
    expect(reactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          chat_remote_id: "t1",
          message_remote_id: "m1",
          sender_remote_id: "7",
          emoji: "😂",
        }),
        expect.objectContaining({
          chat_remote_id: "t1",
          message_remote_id: "m1",
          sender_remote_id: "7",
          emoji: "❤",
        }),
        expect.objectContaining({
          chat_remote_id: "t1",
          message_remote_id: "m1",
          sender_remote_id: "42",
          emoji: "❤",
          from_me: true,
        }),
      ]),
    );
    await session.stop();
  });

  it("emits caption text on incoming media items and historical placeholders", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    events = [];

    const captionPhoto: Json = {
      item_id: "cap-photo",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "media",
      text: "Look at this sunset",
      media: {
        image_versions2: {
          candidates: [
            {
              url: "https://scontent.cdninstagram.com/caption.jpg",
              width: 10,
              height: 10,
            },
          ],
        },
      },
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    );
    try {
      client.pages = [[thread([captionPhoto])]];
      await (
        session as unknown as { syncInbox(): Promise<void> }
      ).syncInbox();
    } finally {
      fetchSpy.mockRestore();
    }
    const live = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { remote_id: string; kind: string; text?: string } }).message)
      .find((message) => message.remote_id === "cap-photo");
    expect(live).toMatchObject({
      remote_id: "cap-photo",
      kind: "image",
      text: "Look at this sunset",
    });

    events = [];
    const historicalClient = new FakeInstagram();
    historicalClient.pages = [
      [
        thread([
          {
            item_id: "old-caption",
            user_id: 7,
            timestamp: "1700000000000000",
            item_type: "media",
            text: "old caption",
            media: {
              image_versions2: {
                candidates: [
                  { url: "https://cdn.example/old.jpg", width: 10, height: 10 },
                ],
              },
            },
          },
        ]),
      ],
    ];
    const historical = new InstagramUserSession(
      context({}),
      () => historicalClient.asClient(),
    );
    await startSynced(historical);
    const old = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { text?: string } }).message)
      .find((message) => message.text?.includes("old caption"));
    expect(old?.text).toContain("📷 Photo");
    expect(old?.text).toContain("old caption");
    await historical.stop();
    await session.stop();
  });

  it("ingests Instagram DM polls, emits poll updates and votes through the private API", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    events = [];

    const pollItem = (pizzaCount: number, sushiCount: number): Json => ({
      item_id: "poll-msg-1",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "poll",
      poll: {
        poll_id: "ig-poll-1",
        question: "Dalsi jidlo",
        options: [
          { id: "1", text: "Pizza", vote_count: pizzaCount },
          { id: "2", text: "Sushi", vote_count: sushiCount },
        ],
        voters: [
          { pk: 7, username: "friend", option_id: "1" },
        ],
        expires_at: "2099-01-01T00:00:00Z",
      },
    });
    client.pages = [[thread([pollItem(1, 0)])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();

    const pollMessages = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: Record<string, unknown> }).message);
    expect(pollMessages).toHaveLength(1);
    const pollMessage = pollMessages[0] as {
      remote_id: string;
      kind: string;
      text: string;
      poll: {
        id: string;
        question: string;
        native: boolean;
        counts_partial: boolean;
        options: Array<{ id: string; text: string }>;
        totals: Array<{ option_id: string; count: number }>;
        voters: Array<{ id: string; name?: string; options: string[] }>;
      };
    };
    expect(pollMessage).toMatchObject({
      remote_id: "poll-msg-1",
      kind: "poll",
      text: "Dalsi jidlo",
    });
    expect(pollMessage.poll.native).toBe(true);
    expect(pollMessage.poll.counts_partial).toBe(false);
    expect(pollMessage.poll.options).toEqual([
      { id: "1", text: "Pizza" },
      { id: "2", text: "Sushi" },
    ]);
    expect(pollMessage.poll.totals).toEqual([
      { option_id: "1", count: 1 },
      { option_id: "2", count: 0 },
    ]);
    expect(pollMessage.poll.voters).toEqual([
      { id: "7", name: "friend", options: ["1"] },
    ]);
    expect(pollMessage.poll.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    // Same item unchanged: no duplicate message or poll update.
    events = [];
    client.pages = [[thread([pollItem(1, 0)])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    expect(events.filter((event) => event.type === "poll_update")).toHaveLength(0);

    // Mutated item: poll_update with the new tally.
    client.pages = [[thread([pollItem(4, 2)])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    const updates = events.filter((event) => event.type === "poll_update");
    expect(updates).toHaveLength(1);
    expect(updates[0]?.data).toMatchObject({
      chat_remote_id: "t1",
      message_remote_id: "poll-msg-1",
      poll: {
        native: true,
        question: "Dalsi jidlo",
        totals: [
          { option_id: "1", count: 4 },
          { option_id: "2", count: 2 },
        ],
      },
    });

    // Standalone poll_vote item updates the referenced poll too.
    events = [];
    const voteItem: Json = {
      item_id: "poll-vote-1",
      user_id: 8,
      timestamp: "1700000002000000",
      item_type: "poll_vote",
      poll_id: "ig-poll-1",
      option_id: "2",
    };
    client.pages = [[thread([pollItem(4, 2), voteItem])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    const voteUpdates = events.filter((event) => event.type === "poll_update");
    expect(voteUpdates).toHaveLength(1);
    expect(voteUpdates[0]?.data).toMatchObject({
      message_remote_id: "poll-msg-1",
      poll: {
        totals: [
          { option_id: "1", count: 4 },
          { option_id: "2", count: 3 },
        ],
      },
    });

    // Voting sends the private poll_vote broadcast with poll/option fields.
    const result = await session.vote({
      remote_id: "t1",
      message_remote_id: "poll-msg-1",
      option_ids: ["2"],
      option_texts: ["Sushi"],
      poll_id: pollMessage.poll.id,
    });
    expect(result).toEqual({ local: false, synced_to_meta: true });
    const voteRequest = client.reactionRequests.at(-1);
    expect(voteRequest).toMatchObject({
      url: "/api/v1/direct_v2/threads/broadcast/poll_vote/",
      method: "POST",
      form: expect.objectContaining({
        action: "send_item",
        thread_ids: JSON.stringify(["t1"]),
        poll_id: "ig-poll-1",
        poll_item_id: "poll-msg-1",
        option_id: "2",
        option_text: "Sushi",
        option_index: "1",
      }),
    });

    await expect(
      session.vote({
        remote_id: "t1",
        message_remote_id: "unknown-poll",
        option_ids: ["1"],
      }),
    ).rejects.toMatchObject({ name: "NotFoundError", statusCode: 404 });

    client.failRequest = new IgResponseError(
      fakeResponse(
        { message: "not found", status: "fail" },
        { statusCode: 404 },
      ),
    );
    await expect(
      session.vote({
        remote_id: "t1",
        message_remote_id: "poll-msg-1",
        option_ids: ["1"],
        option_texts: ["Pizza"],
      }),
    ).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      statusCode: 502,
    });
    await session.stop();
  });

  it("emits bounded group participant events and updates on membership changes", async () => {
    events = [];
    const client = new FakeInstagram();
    const makeGroup = (users: Json[], items: Json[] = []): Json => ({
      thread_id: "g1",
      users,
      items,
      is_group: true,
      thread_type: "group",
      thread_title: "Silvestr",
      admin_user_ids: [7],
      last_activity_at: "1700000000000000",
      last_seen_at: {},
    });
    const baseUsers: Json[] = [
      { pk: 7, username: "friend", full_name: "Friend" },
      { pk: 8, username: "other", full_name: "Other" },
      { pk: 42, username: "me", full_name: "Me" },
    ];
    client.pages = [[makeGroup(baseUsers, [item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const groupEvents = () =>
      events.filter((event) => event.type === "group").map((event) => event.data as {
        remote_id: string;
        participants: Array<{ remote_id: string; name?: string; admin?: string }>;
      });
    expect(groupEvents()).toHaveLength(1);
    expect(groupEvents()[0]).toMatchObject({
      remote_id: "g1",
      participants: [
        { remote_id: "42", name: "Me" },
        { remote_id: "7", name: "Friend", admin: "admin" },
        { remote_id: "8", name: "Other" },
      ],
    });

    // Same membership on the next poll: no duplicate group event.
    client.pages = [[makeGroup(baseUsers, [item("m1", "hello")])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    expect(groupEvents()).toHaveLength(1);

    // Added member: one new full participant event.
    const grown = [...baseUsers, { pk: 9, username: "newbie", full_name: "Newbie" }];
    client.pages = [[makeGroup(grown, [item("m1", "hello")])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    expect(groupEvents()).toHaveLength(2);
    expect(groupEvents()[1]?.participants.map((p) => p.remote_id)).toEqual([
      "42",
      "7",
      "8",
      "9",
    ]);
    await session.stop();
  });

  it("uses emoji names and falls back from empty names to username or id", async () => {
    events = [];
    const client = new FakeInstagram();
    const group = {
      thread_id: "g-names",
      users: [
        { pk: 7, username: "damura30" },
        { pk: 8, username: "terka", full_name: "🥔" },
        { pk: 9, username: "  ", full_name: "  " },
        { pk: 42, username: "me", full_name: "Me" },
      ],
      items: [
        { ...item("n1", "a"), user_id: 7 },
        { ...item("n2", "b"), user_id: 8 },
        { ...item("n3", "c"), user_id: 9 },
        { ...item("n4", "d"), user_id: 77 },
      ],
      is_group: true,
      thread_type: "group",
      thread_title: "Silvestr",
      last_activity_at: "1700000000000000",
      last_seen_at: {},
    };
    client.pages = [[group]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => event.data as {
        message: {
          sender_remote_id: string;
          sender_name?: string;
        };
      });
    expect(
      messages.map((entry) => [
        entry.message.sender_remote_id,
        entry.message.sender_name,
      ]),
    ).toEqual([
      ["7", "damura30"],
      ["8", "🥔"],
      ["9", "9"],
      ["77", "77"],
    ]);
    const groupEvent = events.find((event) => event.type === "group")?.data as {
      participants: Array<{ remote_id: string; name?: string }>;
    };
    expect(groupEvent.participants).toEqual(
      expect.arrayContaining([
        { remote_id: "8", name: "🥔" },
        { remote_id: "7", name: "damura30" },
        { remote_id: "9", name: "9" },
      ]),
    );
    await session.stop();
  });

  it("keeps participant names when an inbox refresh omits them", async () => {
    events = [];
    const client = new FakeInstagram();
    const makeGroup = (users: Json[], items: Json[]): Json => ({
      thread_id: "g-refresh",
      users,
      items,
      is_group: true,
      thread_type: "group",
      thread_title: "Silvestr",
      last_activity_at: "1700000000000000",
      last_seen_at: {},
    });
    client.pages = [
      [
        makeGroup(
          [
            { pk: 7, username: "damura30", full_name: "Damura30" },
            { pk: 42, username: "me", full_name: "Me" },
          ],
          [item("r1", "hello")],
        ),
      ],
    ];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    client.pages = [
      [
        makeGroup(
          [
            { pk: 7, username: "", full_name: "" },
            { pk: 42, username: "me", full_name: "Me" },
          ],
          [item("r1", "hello"), item("r2", "again")],
        ),
      ],
    ];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    const messages = events
      .filter((event) => event.type === "message")
      .map((event) => event.data as { message: { sender_name?: string } });
    expect(messages.map((entry) => entry.message.sender_name)).toEqual([
      "Damura30",
      "Damura30",
    ]);
    await session.stop();
  });
});

describe("Instagram session persistence and failure classification", () => {
  function sessionServer(
    updates: string[],
    failFirst = 0,
  ): ServerClient {
    let failures = failFirst;
    return {
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      updateInstagramSession: async (_base, _account, session) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("server locked");
        }
        updates.push(session);
        return { updated: true };
      },
    };
  }

  it("rebuilds a stale IGT header from rotated cookies and pushes rotated state", async () => {
    events = [];
    const updates: string[] = [];
    const client = new FakeInstagram();
    client.cookieValues = {
      ds_user_id: "42",
      sessionid: "old-sid",
      csrftoken: "csrf",
    };
    client.state.authorization = webSessionAuthorization({
      ds_user_id: "42",
      sessionid: "stale-sid",
    });
    client.state.serialize.mockImplementation(async () => ({
      cookies: [
        `sessionid=${client.cookieValues["sessionid"]}`,
        `ds_user_id=${client.cookieValues["ds_user_id"]}`,
      ],
      authorization: client.state.authorization,
    }));
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(
      context(
        {},
        { instagramSessionPersistIntervalMs: 15 },
        undefined,
        sessionServer(updates),
      ),
      () => client.asClient(),
    );
    await startSynced(session);
    expect(session.status().state).toBe("connected");
    expect(client.state.authorization).toBe(
      webSessionAuthorization({ ds_user_id: "42", sessionid: "old-sid" }),
    );
    expect(updates.some((entry) => entry.includes("old-sid"))).toBe(true);

    // Unchanged state is a no-op (hash compare), no extra push.
    const beforeNoop = updates.length;
    await (
      session as unknown as {
        enqueueSessionPersist(force: boolean): Promise<void>;
      }
    ).enqueueSessionPersist(false);
    expect(updates.length).toBe(beforeNoop);

    client.cookieValues["sessionid"] = "rotated-sid";
    await client.request.send({ url: "/api/v1/direct_v2/inbox/" });
    expect(client.state.authorization).toBe(
      webSessionAuthorization({ ds_user_id: "42", sessionid: "rotated-sid" }),
    );
    await waitFor(() =>
      updates.some((entry) => entry.includes("rotated-sid")),
    );

    // Graceful stop flushes the latest rotated cookies as well.
    client.cookieValues["sessionid"] = "stop-sid";
    await session.stop();
    expect(updates.at(-1)).toContain("stop-sid");
    expect(updates.at(-1)).toContain(
      webSessionAuthorization({ ds_user_id: "42", sessionid: "stop-sid" }),
    );
  });

  it("retries a failed session-state push and keeps the latest state", async () => {
    events = [];
    const updates: string[] = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    client.state.serialize.mockImplementation(async () => ({
      cookies: [`sessionid=${client.cookieValues["sessionid"]}`],
      authorization: client.state.authorization,
    }));
    const session = new InstagramUserSession(
      context(
        {},
        { instagramSessionPersistIntervalMs: 15 },
        undefined,
        sessionServer(updates, 2),
      ),
      () => client.asClient(),
    );
    await startSynced(session);
    expect(updates).toHaveLength(0);
    const warn = vi.spyOn(logger, "warn");
    try {
      client.cookieValues["sessionid"] = "retry-sid";
      await (
        session as unknown as {
          enqueueSessionPersist(force: boolean): Promise<void>;
        }
      ).enqueueSessionPersist(false);
      expect(updates).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: INSTAGRAM_ACCOUNT_ID,
          attempt: expect.any(Number),
        }),
        "could not persist Instagram session state",
      );
      await (
        session as unknown as {
          enqueueSessionPersist(force: boolean): Promise<void>;
        }
      ).enqueueSessionPersist(false);
      expect(updates.at(-1)).toContain("retry-sid");
      await session.stop();
    } finally {
      warn.mockRestore();
    }
  });

  it("retries 403 and 429 poll failures with sanitized logs instead of signing out", async () => {
    events = [];
    const warn = vi.spyOn(logger, "warn");
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    try {
      await startSynced(session);
      client.inboxErrors.push(
        new IgResponseError(
          fakeResponse(
            { message: "Something broke" },
            {
              statusCode: 403,
              statusMessage: "Forbidden",
              path: "/api/v1/direct_v2/inbox/",
            },
          ),
        ),
      );
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect((session as unknown as { running: boolean }).running).toBe(true);
      expect(
        (session as unknown as { pollTimer: unknown }).pollTimer,
      ).not.toBeNull();
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: INSTAGRAM_ACCOUNT_ID,
          error: "IgResponseError",
          statusCode: 403,
          requestPath: "/api/v1/direct_v2/inbox/",
          code: "temporarily_unavailable",
        }),
        "Instagram inbox poll failed",
      );

      client.inboxErrors.push(
        new IgActionSpamError(
          fakeResponse(
            { message: "Please wait" },
            {
              statusCode: 429,
              statusMessage: "Too Many Requests",
              path: "/api/v1/direct_v2/inbox/",
            },
          ),
        ),
      );
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status().state).toBe("connected");
      expect((session as unknown as { running: boolean }).running).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 429,
          code: "rate_limited",
        }),
        "Instagram inbox poll failed",
      );
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).not.toContain("sessionid");
      expect(logged).not.toContain("csrf-token");
      expect(logged).not.toContain("Bearer IGT");
      await session.stop();
    } finally {
      warn.mockRestore();
    }
  });

  it("marks 401 polls as signed out but keeps checkpoint polls retryable with a distinct code", async () => {
    events = [];
    const loggerWarn = vi.spyOn(logger, "warn");
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    try {
      await startSynced(session);
      client.inboxErrors.push(
        new IgResponseError(
          fakeResponse(
            { message: "login_required" },
            {
              statusCode: 401,
              statusMessage: "Unauthorized",
              path: "/api/v1/direct_v2/inbox/",
            },
          ),
        ),
      );
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "error",
        connected: false,
        last_error:
          "Instagram signed this session out. Sign in again to reconnect.",
        last_error_code: "login_required",
      });
      expect((session as unknown as { running: boolean }).running).toBe(false);
      await session.stop();

      const checkpoint = new FakeInstagram();
      checkpoint.pages = [[thread([])]];
      const checkpointSession = new InstagramUserSession(
        context({}),
        () => checkpoint.asClient(),
      );
      await startSynced(checkpointSession);
      checkpoint.inboxErrors.push(
        new IgCheckpointError(
          fakeResponse(
            {
              message: "challenge_required",
              challenge: { url: "https://i.instagram.com/challenge/" },
            },
            {
              statusCode: 400,
              path: "/api/v1/direct_v2/inbox/",
            },
          ),
        ),
      );
      await (
        checkpointSession as unknown as { poll(): Promise<void> }
      ).poll();
      expect(checkpointSession.status()).toMatchObject({
        state: "error",
        connected: false,
        last_error_code: "checkpoint_required",
      });
      expect(checkpointSession.status().last_error).toMatch(
        /security check/i,
      );
      expect(checkpointSession.status().last_error).not.toMatch(/signed this session out/i);
      expect(
        (checkpointSession as unknown as { running: boolean }).running,
      ).toBe(true);
      expect(
        (checkpointSession as unknown as { pollTimer: unknown }).pollTimer,
      ).not.toBeNull();
      expect(loggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          error: "IgCheckpointError",
          code: "checkpoint_required",
        }),
        "Instagram session needs a security check",
      );
      await checkpointSession.stop();
    } finally {
      loggerWarn.mockRestore();
    }
  });

  it("keeps polling on HTTP-200 feedback_required and other soft IgResponseErrors", async () => {
    events = [];
    const warn = vi.spyOn(logger, "warn");
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    const soft = (message: string, extra: Json = {}): IgResponseError =>
      new IgResponseError(
        fakeResponse(
          { message, ...extra },
          {
            statusCode: 200,
            statusMessage: "OK",
            path: "/api/v1/direct_v2/inbox/",
          },
        ),
      );
    try {
      await startSynced(session);
      client.inboxErrors.push(soft("feedback_required"));
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect((session as unknown as { running: boolean }).running).toBe(true);
      expect(
        (session as unknown as { pollTimer: unknown }).pollTimer,
      ).not.toBeNull();
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: INSTAGRAM_ACCOUNT_ID,
          error: "IgResponseError",
          statusCode: 200,
          requestPath: "/api/v1/direct_v2/inbox/",
          code: "feedback_required",
        }),
        "Instagram inbox poll failed",
      );

      client.inboxErrors.push(soft("Something soft went wrong"));
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect((session as unknown as { running: boolean }).running).toBe(true);
      expect((session.status() as { last_error_code?: string }).last_error_code).not.toBe(
        "login_required",
      );
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 200,
          code: "temporarily_unavailable",
        }),
        "Instagram inbox poll failed",
      );
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).not.toContain("Something soft went wrong");
      expect(logged).not.toContain("sessionid");

      // `feedback_required` stays transient even when `message` is generic and
      // the signal lives in `error_type`.
      client.inboxErrors.push(
        soft("Something went wrong", { error_type: "feedback_required" }),
      );
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect((session as unknown as { running: boolean }).running).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 200,
          code: "feedback_required",
        }),
        "Instagram inbox poll failed",
      );

      // An explicit auth `error_type` is still terminal when `message` is
      // generic.
      client.inboxErrors.push(
        soft("Something went wrong", { error_type: "login_required" }),
      );
      await (session as unknown as { poll(): Promise<void> }).poll();
      expect(session.status()).toMatchObject({
        state: "error",
        connected: false,
        last_error_code: "login_required",
      });
      expect((session as unknown as { running: boolean }).running).toBe(false);
      await session.stop();
    } finally {
      warn.mockRestore();
    }
  });

  it("does not discard a genuine re-login while keeping rotated pushes on the live session", async () => {
    events = [];
    const clients: FakeInstagram[] = [];
    const factory = vi.fn(() => {
      const index = clients.length + 1;
      const client = new FakeInstagram();
      client.pages = [[thread([])]];
      client.user.info.mockImplementation(async () => ({
        pk: 42,
        username: "me",
        full_name: `Me ${index}`,
      }));
      clients.push(client);
      return client.asClient();
    });
    const server: ServerClient = {
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      updateInstagramSession: async (_base, _account, _session, baseVersion) => ({
        updated: true,
        credentialsVersion: baseVersion,
      }),
    };
    const manager = new MetaSessionManager({
      config: testConfig({ mockBridges: false }),
      logger,
      server,
      instagramClientFactory: factory,
    });
    const request = (
      overrides: Record<string, unknown>,
    ): {
      source: "instagram";
      user_id: string;
      event_url: string;
      internal_base_url: string;
      credentials: ReturnType<typeof parseCredentials>;
    } => ({
      source: "instagram",
      user_id: USER_ID,
      event_url: "http://127.0.0.1:1/events",
      internal_base_url: "http://127.0.0.1:8080",
      credentials: parseCredentials(
        {
          mode: "user",
          username: "me",
          password: "secret",
          session: "session-old",
          credentials_version: 5,
          ...overrides,
        },
        testConfig(),
      ),
    });
    try {
      const first = await manager.start(
        INSTAGRAM_ACCOUNT_ID,
        request({}),
      );
      expect(first).toMatchObject({ state: "connected", display_name: "Me 1" });
      expect(factory).toHaveBeenCalledTimes(1);

      // Rotated push from the same server generation must not restart.
      const rotated = await manager.start(
        INSTAGRAM_ACCOUNT_ID,
        request({ session: "session-rotated" }),
      );
      expect(rotated).toMatchObject({ state: "connected", display_name: "Me 1" });
      expect(factory).toHaveBeenCalledTimes(1);

      // A genuinely newer login (higher credentials version) replaces it.
      const relogin = await manager.start(
        INSTAGRAM_ACCOUNT_ID,
        request({ session: "session-new-login", credentials_version: 6 }),
      );
      expect(relogin).toMatchObject({ state: "connected", display_name: "Me 2" });
      expect(factory).toHaveBeenCalledTimes(2);

      // A stale/lower-version snapshot still cannot tear down the new session.
      const stale = await manager.start(
        INSTAGRAM_ACCOUNT_ID,
        request({ session: "session-rotated-old", credentials_version: 5 }),
      );
      expect(stale).toMatchObject({ state: "connected", display_name: "Me 2" });
      expect(factory).toHaveBeenCalledTimes(2);
    } finally {
      await manager.shutdown();
    }
  });

  it("persists a locked stop flush locally at 0600 and replays it on the next start", async () => {
    events = [];
    const dir = mkdtempSync(join(tmpdir(), "bridge-meta-pending-"));
    const pendingPath = join(
      dir,
      `${INSTAGRAM_ACCOUNT_ID}.pending-session.json`,
    );
    try {
      const calls: Array<{ session: string; baseVersion: number }> = [];
      let locked = false;
      const server: ServerClient = {
        fetchMedia: async () => {
          throw new Error("not used");
        },
        uploadMedia: async () => {
          throw new Error("not used");
        },
        updateInstagramSession: async (_base, _account, session, baseVersion) => {
          calls.push({ session, baseVersion });
          if (locked) {
            throw new BridgeUnavailableError(
              "failed to update Instagram session",
              423,
            );
          }
          return { updated: true, credentialsVersion: baseVersion + 1 };
        },
      };
      const store = new FileInstagramStateStore(dir);
      const firstClient = new FakeInstagram();
      firstClient.cookieValues = {
        ds_user_id: "42",
        sessionid: "initial-sid",
        csrftoken: "csrf",
      };
      firstClient.pages = [[thread([])]];
      firstClient.state.serialize.mockImplementation(async () => ({
        cookies: [`sessionid=${firstClient.cookieValues["sessionid"]}`],
        authorization: firstClient.state.authorization,
      }));
      const warn = vi.spyOn(logger, "warn");
      try {
        const first = new InstagramUserSession(
          context(
            { credentials_version: 3 },
            { instagramSessionPersistIntervalMs: 15 },
            undefined,
            server,
          ),
          () => firstClient.asClient(),
          store,
        );
        await startSynced(first);
        const initialPushes = calls.length;
        expect(initialPushes).toBeGreaterThan(0);
        firstClient.cookieValues["sessionid"] = "stop-rotated-sid";
        locked = true;
        await first.stop();
        expect(calls.at(-1)?.baseVersion).toBe(4);
        expect(existsSync(pendingPath)).toBe(true);
        const rawPending = readFileSync(pendingPath, "utf8");
        expect(rawPending).toContain("stop-rotated-sid");
        expect(readdirSync(dir)).toContain(
          `${INSTAGRAM_ACCOUNT_ID}.pending-session.json`,
        );
        expect(statSync(pendingPath).mode & 0o777).toBe(0o600);
        const logged = JSON.stringify(warn.mock.calls);
        expect(logged).not.toContain("stop-rotated-sid");
        expect(logged).not.toContain("sessionid");
      } finally {
        warn.mockRestore();
      }

      locked = false;
      const secondClient = new FakeInstagram();
      secondClient.cookieValues = {
        ds_user_id: "42",
        sessionid: "stop-rotated-sid",
        csrftoken: "csrf",
      };
      secondClient.pages = [[thread([])]];
      secondClient.state.serialize.mockImplementation(async () => ({
        cookies: [`sessionid=${secondClient.cookieValues["sessionid"]}`],
        authorization: secondClient.state.authorization,
      }));
      const sinceReplay = calls.length;
      const second = new InstagramUserSession(
        context(
          { session: "old-server-session", credentials_version: 4 },
          { instagramSessionPersistIntervalMs: 15 },
          undefined,
          server,
        ),
        () => secondClient.asClient(),
        store,
      );
      await startSynced(second);
      expect(calls[sinceReplay]).toMatchObject({
        session: expect.stringContaining("stop-rotated-sid"),
        baseVersion: 4,
      });
      expect(existsSync(pendingPath)).toBe(false);
      expect(second.status().state).toBe("connected");
      await second.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("discards a pending session superseded by a newer server login generation", async () => {
    events = [];
    const dir = mkdtempSync(join(tmpdir(), "bridge-meta-pending-supersede-"));
    try {
      const calls: string[] = [];
      const server: ServerClient = {
        fetchMedia: async () => {
          throw new Error("not used");
        },
        uploadMedia: async () => {
          throw new Error("not used");
        },
        updateInstagramSession: async (_base, _account, session) => {
          calls.push(session);
          return { updated: true, credentialsVersion: 3 };
        },
      };
      const store = new FileInstagramStateStore(dir);
      store.savePendingSession(INSTAGRAM_ACCOUNT_ID, {
        session: '{"cookies":["sessionid=pending-old"]}',
        baseVersion: 1,
        savedAt: new Date().toISOString(),
      });
      const client = new FakeInstagram();
      client.pages = [[thread([])]];
      const session = new InstagramUserSession(
        context(
          { session: "new-login-session", credentials_version: 2 },
          {},
          undefined,
          server,
        ),
        () => client.asClient(),
        store,
      );
      await startSynced(session);
      expect(client.state.deserialize).toHaveBeenCalledWith("new-login-session");
      expect(calls.some((entry) => entry.includes("pending-old"))).toBe(false);
      expect(store.loadPendingSession(INSTAGRAM_ACCOUNT_ID)).toBeNull();
      await session.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refetches current credentials and reconnects after a stale session update", async () => {
    events = [];
    const clients: FakeInstagram[] = [];
    const factory = vi.fn(() => {
      const index = clients.length + 1;
      const client = new FakeInstagram();
      client.cookieValues =
        index === 1
          ? { ds_user_id: "42", sessionid: "sid", csrftoken: "csrf" }
          : { ds_user_id: "42", sessionid: "new-login-sid", csrftoken: "csrf" };
      client.pages = [[thread([])]];
      client.user.info.mockImplementation(async () => ({
        pk: 42,
        username: "me",
        full_name: `Me ${index}`,
      }));
      client.state.serialize.mockImplementation(async () => ({
        cookies: [`sessionid=${client.cookieValues["sessionid"]}`],
        authorization: client.state.authorization,
      }));
      clients.push(client);
      return client.asClient();
    });
    let fetched = 0;
    let updates = 0;
    const server: ServerClient = {
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      updateInstagramSession: async (_base, _account, session, baseVersion) => {
        updates += 1;
        if (session.includes("new-login-sid")) {
          return { updated: true, credentialsVersion: baseVersion + 1 };
        }
        if (updates === 1) {
          return { updated: true, credentialsVersion: baseVersion + 1 };
        }
        return {
          updated: false,
          reason: "stale_version",
          credentialsVersion: baseVersion + 1,
        };
      },
      fetchInstagramCredentials: async () => {
        fetched += 1;
        return {
          session: JSON.stringify({ cookies: ["sessionid=new-login-sid"] }),
          credentialsVersion: 3,
        };
      },
    };
    const session = new InstagramUserSession(
      context(
        { credentials_version: 1 },
        { instagramSessionPersistIntervalMs: 15 },
        undefined,
        server,
      ),
      () => factory(),
    );
    try {
      await startSynced(session);
      expect(session.status()).toMatchObject({
        state: "connected",
        display_name: "Me 1",
      });
      clients[0]!.cookieValues["sessionid"] = "old-rotated-sid";
      await (
        session as unknown as {
          enqueueSessionPersist(force: boolean): Promise<void>;
        }
      ).enqueueSessionPersist(false);
      await waitFor(() => factory.mock.calls.length === 2);
      await waitFor(() => session.status().state === "connected");
      expect(fetched).toBe(1);
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        display_name: "Me 2",
      });
      expect(clients[1]!.state.deserialize).toHaveBeenCalledWith(
        JSON.stringify({ cookies: ["sessionid=new-login-sid"] }),
      );
      await session.stop();
    } finally {
      // factory closures hold no timers; stop above clears session timers.
    }
  });

  it("recovers after a checkpoint during connect with bounded retry", async () => {
    events = [];
    const warn = vi.spyOn(logger, "warn");
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    client.user.info.mockRejectedValueOnce(
      new IgCheckpointError(
        fakeResponse(
          {
            message: "challenge_required",
            challenge: { url: "https://i.instagram.com/challenge/" },
          },
          { statusCode: 400, path: "/api/v1/users/42/info/" },
        ),
      ),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    (session as unknown as { pollIntervalMs: number }).pollIntervalMs = 5;
    try {
      await session.start();
      expect(session.status()).toMatchObject({
        state: "connecting",
        last_error_code: "checkpoint_required",
      });
      expect((session as unknown as { running: boolean }).running).toBe(true);
      expect(
        (session as unknown as { pollTimer: unknown }).pollTimer,
      ).not.toBeNull();
      await waitFor(() => session.status().state === "connected", 2_000, 10);
      expect(session.status()).toMatchObject({
        state: "connected",
        connected: true,
        last_error: null,
      });
      expect(client.user.info).toHaveBeenCalledTimes(2);
      await session.stop();
    } finally {
      warn.mockRestore();
    }
  });

  it("does not report connected when only public profile info answers", async () => {
    events = [];
    const client = new FakeInstagram();
    client.validateError = new IgResponseError(
      fakeResponse(
        { message: "login_required" },
        {
          statusCode: 401,
          statusMessage: "Unauthorized",
          path: "/api/v1/direct_v2/inbox/",
        },
      ),
    );
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    expect(client.validationCalls).toBeGreaterThan(0);
    expect(client.user.info).not.toHaveBeenCalled();
    expect(session.status()).toMatchObject({
      state: "error",
      connected: false,
      last_error_code: "login_required",
    });
    expect(session.status().last_error).toMatch(/signed this session out|expired/i);
    expect(
      events.some(
        (event) =>
          event.type === "connection" &&
          (event.data as { state?: string }).state === "connected",
      ),
    ).toBe(false);
    await session.stop();

    // Same guard on the browser-cookie sign-in path.
    const loginClient = new FakeInstagram();
    loginClient.validateError = new IgResponseError(
      fakeResponse(
        { message: "login_required" },
        {
          statusCode: 401,
          statusMessage: "Unauthorized",
          path: "/api/v1/direct_v2/inbox/",
        },
      ),
    );
    const manager = new InstagramLoginManager({
      logger,
      clientFactory: () => loginClient.asClient(),
    });
    const result = await manager.start("acc", {
      mode: "user",
      username: "me",
      web_session: {
        sessionid: "sid",
        ds_user_id: "42",
        csrftoken: "csrf",
        mid: null,
        ig_did: null,
        rur: null,
      },
    });
    expect(result.state).toBe("error");
    expect(result.credentials).toBeUndefined();
    expect(loginClient.validationCalls).toBe(1);
    expect(loginClient.user.info).not.toHaveBeenCalled();
    expect(result.detail).toMatch(/session/i);
  });
});

describe("Instagram bridge hardening", () => {
  const sendBase = {
    remote_id: "t1",
    kind: "text",
    text: "hello",
    media: null,
    poll: null,
    reply_to: null,
    thread_id: null,
    quick_replies: null,
    template: null,
  };

  function uploadFetchMock() {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "GET") {
        return new Response(JSON.stringify({ offset: 0 }), { status: 200 });
      }
      const mediaId = url.includes("messenger_image")
        ? "img-media-id"
        : url.includes("messenger_video")
          ? "vid-media-id"
          : "aud-media-id";
      return new Response(JSON.stringify({ media_id: mediaId }), { status: 200 });
    });
  }

  it("rejects broadcast fail status and missing item ids without leaking bodies", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    vi.stubGlobal("fetch", uploadFetchMock());
    try {
      const mediaCases = [
        {
          kind: "image" as const,
          media: {
            id: "media-image",
            kind: "image" as const,
            mime_type: "image/jpeg",
            file_name: "photo.jpg",
            view_once: false,
          },
          path: "/api/v1/direct_v2/threads/broadcast/photo_attachment/",
        },
        {
          kind: "video" as const,
          media: {
            id: "media-video",
            kind: "video" as const,
            mime_type: "video/mp4",
            file_name: "clip.mp4",
            view_once: false,
          },
          path: "/api/v1/direct_v2/threads/broadcast/raven_attachment/",
        },
        {
          kind: "voice" as const,
          media: {
            id: "media-voice",
            kind: "voice" as const,
            mime_type: "audio/mp4",
            file_name: "voice.m4a",
            view_once: false,
            voice_note: true,
          },
          path: "/api/v1/direct_v2/threads/broadcast/voice_attachment/",
        },
      ];
      for (const entry of mediaCases) {
        client.nextRequestBody = {
          status: "fail",
          message: "secret-response-body",
        };
        const error = await session
          .send({ ...sendBase, kind: entry.kind, text: null, media: entry.media })
          .then(
            () => null,
            (reason: unknown) => reason as Error & { message: string },
          );
        expect(error).toMatchObject({
          name: "BridgeUnavailableError",
          statusCode: 502,
        });
        expect(error?.message).toContain("HTTP 200");
        expect(error?.message).toContain(entry.path);
        expect(error?.message).not.toContain("secret-response-body");
      }

      // Media 200 OK without an item id must also fail instead of returning a
      // timestamp as the remote id.
      client.nextRequestBody = { status: "ok", payload: { client_context: "ctx-only" } };
      await expect(
        session.send({
          ...sendBase,
          kind: "image",
          text: null,
          media: mediaCases[0]!.media,
        }),
      ).rejects.toMatchObject({
        name: "BridgeUnavailableError",
        code: "bridge_unavailable",
        statusCode: 502,
        message: expect.stringContaining("missing item id"),
      });

      client.nextBroadcastResult = { status: "ok", payload: { client_context: "ctx-only" } };
      await expect(session.send({ ...sendBase, text: "missing id" })).rejects.toMatchObject({
        name: "BridgeUnavailableError",
        code: "bridge_unavailable",
        statusCode: 502,
        message: expect.stringContaining("/api/v1/direct_v2/threads/broadcast/text/"),
      });
      await session.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("records the real sent item id and suppresses its inbox echo", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    client.nextBroadcastResult = {
      status: "ok",
      payload: { client_context: "ctx-sent" },
      message_metadata: [
        { item_id: "out-echo", client_context: "ctx-sent", thread_id: "t1" },
      ],
    };
    const sent = await session.send({ ...sendBase, text: "echo me" });
    expect(sent.remote_message_id).toBe("out-echo");
    events = [];
    client.pages = [
      [
        thread([
          item("m1", "hello"),
          {
            ...item("out-echo", "echo me", "1700000005000000"),
            user_id: 42,
            client_context: "ctx-sent",
          },
        ]),
      ],
    ];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    const ids = events
      .filter((event) => event.type === "message")
      .map((event) => (event.data as { message: { remote_id: string } }).message.remote_id);
    expect(ids).not.toContain("out-echo");
    await session.stop();
  });

  it("accepts parameterized MIME types and rejects bad magic bytes", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const sessionContext = context({});
    const originalFetchMedia = sessionContext.server.fetchMedia;
    sessionContext.server.fetchMedia = async (base, account, mediaId) => {
      const fetched = await originalFetchMedia(base, account, mediaId);
      const contentType = mediaId.includes("video")
        ? "video/mp4; codecs=avc1.42E01E"
        : mediaId.includes("voice") || mediaId.includes("audio")
          ? "audio/mp4; codecs=mp4a.40.2"
          : "image/jpeg; charset=binary";
      return { ...fetched, contentType };
    };
    const session = new InstagramUserSession(sessionContext, () => client.asClient());
    await startSynced(session);
    vi.stubGlobal("fetch", uploadFetchMock());
    try {
      client.nextRequestBody = { status: "ok", payload: { item_id: "out-param-image" } };
      await expect(
        session.send({
          ...sendBase,
          kind: "image",
          text: null,
          media: {
            id: "media-image",
            kind: "image",
            mime_type: "image/jpeg",
            file_name: "photo.jpg",
            view_once: false,
          },
        }),
      ).resolves.toMatchObject({ remote_message_id: "out-param-image" });

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-param-video" } };
      await expect(
        session.send({
          ...sendBase,
          kind: "video",
          text: null,
          media: {
            id: "media-video",
            kind: "video",
            mime_type: "video/mp4",
            file_name: "clip.mp4",
            view_once: false,
          },
        }),
      ).resolves.toMatchObject({ remote_message_id: "out-param-video" });

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-param-voice" } };
      await expect(
        session.send({
          ...sendBase,
          kind: "voice",
          text: null,
          media: {
            id: "media-voice",
            kind: "voice",
            mime_type: "audio/mp4",
            file_name: "voice.m4a",
            view_once: false,
            voice_note: true,
          },
        }),
      ).resolves.toMatchObject({ remote_message_id: "out-param-voice" });
    } finally {
      vi.unstubAllGlobals();
    }
    await session.stop();

    // Magic bytes must match the declared container, even when MIME is valid.
    const badClient = new FakeInstagram();
    badClient.pages = [[thread([item("m1", "hello")])]];
    const badContext = context({});
    badContext.server.fetchMedia = async (_base, _account, mediaId) => ({
      buffer: Buffer.from("not a media container"),
      contentType: mediaId.includes("video")
        ? "video/mp4"
        : mediaId.includes("voice")
          ? "audio/mp4"
          : "image/jpeg",
    });
    const badSession = new InstagramUserSession(badContext, () => badClient.asClient());
    await startSynced(badSession);
    await expect(
      badSession.send({
        ...sendBase,
        kind: "image",
        text: null,
        media: {
          id: "media-image",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: null,
          view_once: false,
        },
      }),
    ).rejects.toMatchObject({
      name: "UnsupportedCapabilityError",
      code: "unsupported_capability",
      statusCode: 409,
      message: expect.stringContaining("JPEG bytes"),
    });
    await expect(
      badSession.send({
        ...sendBase,
        kind: "video",
        text: null,
        media: {
          id: "media-video",
          kind: "video",
          mime_type: "video/mp4",
          file_name: null,
          view_once: false,
        },
      }),
    ).rejects.toMatchObject({
      name: "UnsupportedCapabilityError",
      statusCode: 409,
      message: expect.stringContaining("ftyp"),
    });
    await expect(
      badSession.send({
        ...sendBase,
        kind: "voice",
        text: null,
        media: {
          id: "media-voice",
          kind: "voice",
          mime_type: "audio/mp4",
          file_name: null,
          view_once: false,
        },
      }),
    ).rejects.toMatchObject({
      name: "UnsupportedCapabilityError",
      statusCode: 409,
      message: expect.stringContaining("m4a"),
    });
    await badSession.stop();
  });

  it("rejects sticker attachments before downloading the file", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const sessionContext = context({});
    const fetchMedia = vi.fn(async () => ({
      buffer: JPEG_BYTES,
      contentType: "image/jpeg",
    }));
    sessionContext.server.fetchMedia = fetchMedia;
    const session = new InstagramUserSession(sessionContext, () => client.asClient());
    await startSynced(session);
    await expect(
      session.send({
        ...sendBase,
        kind: "sticker",
        text: null,
        media: {
          id: "media-sticker",
          kind: "sticker",
          mime_type: "image/jpeg",
          file_name: "sticker.webp",
          view_once: false,
        },
      }),
    ).rejects.toMatchObject({
      name: "UnsupportedCapabilityError",
      statusCode: 409,
      message: expect.stringContaining("sticker"),
    });
    expect(fetchMedia).not.toHaveBeenCalled();
    await session.stop();
  });

  it("updates poll tallies on vote changes and preserves multi-option ballots", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    events = [];
    const pollItem: Json = {
      item_id: "poll-multi-msg",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "poll",
      poll: {
        poll_id: "ig-poll-multi",
        question: "Pick",
        multiple: true,
        options: [
          { id: "1", text: "Pizza", vote_count: 1 },
          { id: "2", text: "Sushi", vote_count: 0 },
        ],
        voters: [{ pk: 42, option_id: "1" }],
      },
    };
    client.pages = [[thread([pollItem])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    events = [];

    // Changing our vote from option 1 to option 2 decrements 1 and increments 2.
    await session.vote({
      remote_id: "t1",
      message_remote_id: "poll-multi-msg",
      option_ids: ["2"],
      option_texts: ["Sushi"],
    });
    type CachedPoll = {
      poll: {
        totals: Array<{ option_id: string; count: number }>;
        voters: Array<{ id: string; options: string[] }>;
      };
    };
    const cached = (session as unknown as {
      instagramPolls: Map<string, CachedPoll>;
    }).instagramPolls.get("poll-multi-msg")!.poll;
    expect(cached.totals).toEqual([
      { option_id: "1", count: 0 },
      { option_id: "2", count: 1 },
    ]);
    expect(cached.voters).toEqual(
      expect.arrayContaining([{ id: "42", options: ["2"] }]),
    );

    // A multi-choice replacement sends every option and updates both tallies.
    await session.vote({
      remote_id: "t1",
      message_remote_id: "poll-multi-msg",
      option_ids: ["1", "2"],
      option_texts: ["Pizza", "Sushi"],
    });
    const voteRequest = client.reactionRequests.at(-1);
    expect(voteRequest).toMatchObject({
      url: "/api/v1/direct_v2/threads/broadcast/poll_vote/",
      form: expect.objectContaining({
        option_id: "1",
        option_text: "Pizza",
        option_ids: JSON.stringify(["1", "2"]),
        option_texts: JSON.stringify(["Pizza", "Sushi"]),
        allow_multiple_choice: "1",
      }),
    });
    expect(cached.totals).toEqual([
      { option_id: "1", count: 1 },
      { option_id: "2", count: 1 },
    ]);
    expect(cached.voters).toEqual(
      expect.arrayContaining([{ id: "42", options: ["1", "2"] }]),
    );
    await session.stop();
  });

  it("applies standalone poll vote changes and multi-option payloads", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    events = [];
    const pollItem: Json = {
      item_id: "poll-vote-msg",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "poll",
      poll: {
        poll_id: "ig-poll-vote",
        question: "Pick",
        multiple: true,
        options: [
          { id: "1", text: "Pizza", vote_count: 1 },
          { id: "2", text: "Sushi", vote_count: 0 },
        ],
        voters: [{ pk: 7, option_id: "1" }],
      },
    };
    client.pages = [[thread([pollItem])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    events = [];
    const voteItem = (id: string, values: unknown[]): Json => ({
      item_id: id,
      user_id: 7,
      timestamp: "1700000200000000",
      item_type: "poll_vote",
      poll_id: "ig-poll-vote",
      option_ids: values,
    });
    client.pages = [[thread([pollItem, voteItem("vote-1", ["2"])])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    let update = events
      .filter((event) => event.type === "poll_update")
      .at(-1)?.data as { poll: { totals: unknown[]; voters: unknown[] } } | undefined;
    expect(update?.poll.totals).toEqual([
      { option_id: "1", count: 0 },
      { option_id: "2", count: 1 },
    ]);
    expect(update?.poll.voters).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "7", options: ["2"] })]),
    );

    events = [];
    const nextPoll: Json = {
      ...pollItem,
      poll: {
        ...(pollItem["poll"] as Json),
        options: [
          { id: "1", text: "Pizza", vote_count: 0 },
          { id: "2", text: "Sushi", vote_count: 1 },
        ],
        voters: [{ pk: 7, option_id: "2" }],
      },
    };
    client.pages = [
      [
        thread([
          nextPoll,
          voteItem("vote-1", ["2"]),
          voteItem("vote-2", ["1", "2"]),
        ]),
      ],
    ];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    update = events
      .filter((event) => event.type === "poll_update")
      .at(-1)?.data as { poll: { totals: unknown[]; voters: unknown[] } } | undefined;
    expect(update?.poll.totals).toEqual([
      { option_id: "1", count: 1 },
      { option_id: "2", count: 1 },
    ]);
    expect(update?.poll.voters).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "7", options: ["1", "2"] })]),
    );
    await session.stop();
  });

  it("targets the matched poll item when voting by native poll id", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const pollItem: Json = {
      item_id: "poll-target-msg",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "poll",
      poll: {
        poll_id: "ig-poll-target",
        question: "Pick",
        options: [
          { id: "1", text: "Pizza", vote_count: 0 },
          { id: "2", text: "Sushi", vote_count: 0 },
        ],
      },
    };
    client.pages = [[thread([pollItem])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    // The caller passes the native poll id instead of the message item id.
    await session.vote({
      remote_id: "t1",
      message_remote_id: "ig-poll-target",
      option_ids: ["2"],
      option_texts: ["Sushi"],
    });
    expect(client.reactionRequests.at(-1)).toMatchObject({
      url: "/api/v1/direct_v2/threads/broadcast/poll_vote/",
      form: expect.objectContaining({
        poll_id: "ig-poll-target",
        poll_item_id: "poll-target-msg",
        option_id: "2",
      }),
    });
    await session.stop();
  });

  it("reports poll broadcast failures with safe status/path-only errors", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    const pollItem: Json = {
      item_id: "poll-fail-msg",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "poll",
      poll: {
        poll_id: "ig-poll-fail",
        question: "Pick",
        options: [
          { id: "1", text: "Pizza", vote_count: 0 },
          { id: "2", text: "Sushi", vote_count: 0 },
        ],
      },
    };
    client.pages = [[thread([pollItem])]];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    client.nextRequestBody = { status: "fail", message: "secret-vote-body" };
    const error = await session
      .vote({
        remote_id: "t1",
        message_remote_id: "poll-fail-msg",
        option_ids: ["1"],
        option_texts: ["Pizza"],
      })
      .then(
        () => null,
        (reason: unknown) => reason as Error & { message: string },
      );
    expect(error).toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 502,
    });
    expect(error?.message).toContain(
      "/api/v1/direct_v2/threads/broadcast/poll_vote/",
    );
    expect(error?.message).not.toContain("secret-vote-body");
    await session.stop();
  });

  it("reports partial poll counts honestly and treats past expiry as closed", () => {
    const partial = normalizeInstagramPoll({
      item_id: "poll-partial",
      poll: {
        poll_id: "ig-poll-partial",
        question: "Partial",
        options: [
          { id: "1", text: "Pizza", vote_count: 2 },
          { id: "2", text: "Sushi" },
        ],
        voters: [{ pk: 7, option_id: "2" }],
      },
    });
    expect(partial?.totals).toEqual([
      { option_id: "1", count: 2 },
      { option_id: "2", count: 1 },
    ]);
    expect(partial?.counts_partial).toBe(true);

    const expired = normalizeInstagramPoll({
      item_id: "poll-expired",
      poll: {
        poll_id: "ig-poll-expired",
        question: "Expired",
        closed: false,
        expires_at: Math.floor(Date.now() / 1_000) - 60,
        options: [
          { id: "1", text: "Yes", vote_count: 0 },
          { id: "2", text: "No", vote_count: 0 },
        ],
      },
    });
    expect(expired?.closed).toBe(true);
    expect(expired?.counts_partial).toBe(false);

    const numericStringExpired = normalizeInstagramPoll({
      item_id: "poll-numeric-string-expired",
      poll: {
        poll_id: "ig-poll-numeric-string-expired",
        question: "Numeric expiry",
        closed: false,
        expires_at: String(Math.floor(Date.now() / 1_000) - 60),
        options: [
          { id: "1", text: "Yes", vote_count: 0 },
          { id: "2", text: "No", vote_count: 0 },
        ],
      },
    });
    expect(numericStringExpired?.expires_at).not.toBeNull();
    expect(numericStringExpired?.closed).toBe(true);

    const zeroExpiry = normalizeInstagramPoll({
      item_id: "poll-zero-expiry",
      poll: {
        poll_id: "ig-poll-zero-expiry",
        question: "No expiry",
        closed: false,
        expires_at: "0",
        options: [
          { id: "1", text: "Yes", vote_count: 0 },
          { id: "2", text: "No", vote_count: 0 },
        ],
      },
    });
    expect(zeroExpiry?.expires_at).toBeNull();
    expect(zeroExpiry?.closed).toBe(false);
  });

  it("does not stamp shortcodes from untrusted XMA hosts", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    client.pages = [
      [
        thread([
          xmaItem("evil", "xma_media_share", {
            target_url: "https://instagram.com.evil.example/p/DhDxPLFNzUY/",
            header_title_text: "someone",
          }),
          xmaItem("good", "xma_media_share", {
            target_url: "https://instagr.am/p/DhBKNQwoHbH/",
            header_title_text: "someone",
          }),
          xmaItem("www", "xma_media_share", {
            target_url: "https://www.instagram.com/p/DhDxPLFNzUY/",
            header_title_text: "someone",
          }),
          xmaItem("m", "xma_media_share", {
            target_url: "https://m.instagram.com/reel/Dd1gQBsCWE8/",
            header_title_text: "someone",
          }),
        ]),
      ],
    ];
    await (session as unknown as { syncInbox(): Promise<void> }).syncInbox();
    const metadataByItem = Object.fromEntries(
      events
        .filter((event) => event.type === "message")
        .map((event) => {
          const data = event.data as {
            message: { remote_id: string };
            raw_metadata?: Json;
          };
          return [data.message.remote_id, data.raw_metadata ?? {}];
        }),
    );
    expect(metadataByItem["evil"]).not.toHaveProperty("instagram_shortcode");
    expect(metadataByItem["good"]).toMatchObject({
      instagram_shortcode: "DhBKNQwoHbH",
    });
    expect(metadataByItem["www"]).toMatchObject({
      instagram_shortcode: "DhDxPLFNzUY",
    });
    expect(metadataByItem["m"]).toMatchObject({
      instagram_shortcode: "Dd1gQBsCWE8",
    });
    await session.stop();
  });
});

describe("Instagram numeric broadcast tokens", () => {
  const UUID_PATTERN =
    /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

  function expectNumericTokenFields(
    form: Record<string, unknown> | null | undefined,
  ): string {
    expect(form).toBeDefined();
    const token = form?.["client_context"];
    expect(typeof token).toBe("string");
    expect(String(token)).toMatch(/^[0-9]{16,19}$/);
    expect(form?.["mutation_token"]).toBe(token);
    expect(form?.["offline_threading_id"]).toBe(token);
    expect(String(token)).not.toMatch(UUID_PATTERN);
    for (const key of [
      "client_context",
      "mutation_token",
      "offline_threading_id",
    ]) {
      expect(String(form?.[key])).not.toMatch(UUID_PATTERN);
    }
    return String(token);
  }

  function signedBodyForm(
    form: Record<string, unknown> | null | undefined,
  ): Record<string, unknown> {
    const body = form?.["signed_body"];
    expect(typeof body).toBe("string");
    return JSON.parse(String(body)) as Record<string, unknown>;
  }

  function uploadFetchMock(): ReturnType<typeof vi.fn> {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "GET") {
        return new Response(JSON.stringify({ offset: 0 }), { status: 200 });
      }
      const mediaId = url.includes("messenger_image")
        ? "img-media-id"
        : url.includes("messenger_video")
          ? "vid-media-id"
          : "aud-media-id";
      return new Response(JSON.stringify({ media_id: mediaId }), { status: 200 });
    });
  }

  const sendBase = {
    remote_id: "t1",
    kind: "text",
    text: "hello",
    media: null,
    poll: null,
    reply_to: null,
    thread_id: null,
    quick_replies: null,
    template: null,
  };

  it("reuses a stable client_id token across retries, replies, first contact and media", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    vi.stubGlobal("fetch", uploadFetchMock());
    try {
      const stable = { ...sendBase, text: "stable text", client_id: "stable-1" };
      client.nextBroadcastResult = { status: "ok", payload: { item_id: "out-s1" } };
      await session.send(stable);
      const retryToken = expectNumericTokenFields(client.broadcastCalls.at(-1)?.form);
      client.nextBroadcastResult = { status: "ok", payload: { item_id: "out-s2" } };
      await session.send({ ...stable, text: "retry text" });
      expect(expectNumericTokenFields(client.broadcastCalls.at(-1)?.form)).toBe(
        retryToken,
      );

      client.nextBroadcastResult = { status: "ok", payload: { item_id: "out-s3" } };
      await session.send({ ...sendBase, text: "other", client_id: "stable-2" });
      const otherToken = expectNumericTokenFields(client.broadcastCalls.at(-1)?.form);
      expect(otherToken).not.toBe(retryToken);

      client.nextBroadcastResult = { status: "ok", payload: { item_id: "out-s4" } };
      await session.send({
        ...stable,
        text: "reply",
        reply_to: "out-s1",
      });
      expect(expectNumericTokenFields(client.broadcastCalls.at(-1)?.form)).toBe(
        retryToken,
      );

      (
        session as unknown as { pendingPeers: Set<string> }
      ).pendingPeers.add("9001");
      client.nextRequestBody = {
        status: "ok",
        payload: {
          item_id: "out-first",
          thread_id: "t-new",
          client_context: "1234567890123456789",
        },
      };
      await session.send({ ...stable, remote_id: "9001", text: "first contact" });
      expect(expectNumericTokenFields(client.reactionRequests.at(-1)?.form)).toBe(
        retryToken,
      );

      const mediaBase = { ...sendBase, text: null, client_id: "stable-media" };
      client.nextRequestBody = { status: "ok", payload: { item_id: "out-photo" } };
      await session.send({
        ...mediaBase,
        kind: "image",
        media: {
          id: "media-image",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          view_once: false,
        },
      });
      const photoToken = expectNumericTokenFields(client.reactionRequests.at(-1)?.form);
      client.nextRequestBody = { status: "ok", payload: { item_id: "out-photo-2" } };
      await session.send({
        ...mediaBase,
        kind: "image",
        media: {
          id: "media-image",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          view_once: false,
        },
      });
      expect(expectNumericTokenFields(client.reactionRequests.at(-1)?.form)).toBe(
        photoToken,
      );
      client.nextRequestBody = { status: "ok", payload: { item_id: "out-video" } };
      await session.send({
        ...mediaBase,
        kind: "video",
        media: {
          id: "media-video",
          kind: "video",
          mime_type: "video/mp4",
          file_name: "clip.mp4",
          view_once: false,
          duration_ms: 2_500,
        },
      });
      expect(
        expectNumericTokenFields(signedBodyForm(client.reactionRequests.at(-1)?.form)),
      ).toBe(photoToken);
      client.nextRequestBody = { status: "ok", payload: { item_id: "out-voice" } };
      await session.send({
        ...mediaBase,
        kind: "voice",
        media: {
          id: "media-voice",
          kind: "voice",
          mime_type: "audio/mp4",
          file_name: "voice.m4a",
          view_once: false,
          voice_note: true,
        },
      });
      expect(expectNumericTokenFields(client.reactionRequests.at(-1)?.form)).toBe(
        photoToken,
      );

      client.nextBroadcastResult = { status: "ok", payload: { item_id: "out-r1" } };
      await session.send({ ...sendBase, text: "random one" });
      const randomToken = expectNumericTokenFields(client.broadcastCalls.at(-1)?.form);
      client.nextBroadcastResult = { status: "ok", payload: { item_id: "out-r2" } };
      await session.send({ ...sendBase, text: "random two" });
      expect(expectNumericTokenFields(client.broadcastCalls.at(-1)?.form)).not.toBe(
        randomToken,
      );
    } finally {
      vi.unstubAllGlobals();
      await session.stop();
    }
  });

  it("uses distinct numeric tokens for text, replies and first-contact sends", async () => {
    events = [];
    const client = new FakeInstagram();
    client.pages = [[thread([item("m1", "hello")])]];
    const store = new MemoryInstagramStateStore();
    const session = new InstagramUserSession(
      context({}),
      () => client.asClient(),
      store,
    );
    await startSynced(session);

    client.nextBroadcastResult = {
      status: "ok",
      payload: {
        item_id: "out-numeric",
        client_context: "1234567890123456789",
      },
    };
    await session.send({ ...sendBase, text: "first text" });
    const firstForm = client.broadcastCalls.at(-1)?.form;
    const firstToken = expectNumericTokenFields(firstForm);
    expect(firstForm?.["text"]).toBe("first text");
    expect(
      store.load(INSTAGRAM_ACCOUNT_ID)?.clientContexts["out-numeric"],
    ).toBe("1234567890123456789");

    await session.send({ ...sendBase, text: "second text" });
    const secondForm = client.broadcastCalls.at(-1)?.form;
    const secondToken = expectNumericTokenFields(secondForm);
    expect(secondToken).not.toBe(firstToken);

    await session.send({
      ...sendBase,
      text: "reply text",
      reply_to: "out-numeric",
    });
    const replyForm = client.broadcastCalls.at(-1)?.form;
    const replyToken = expectNumericTokenFields(replyForm);
    expect(replyToken).not.toBe(secondToken);
    expect(replyForm).toMatchObject({
      text: "reply text",
      replied_to_item_id: "out-numeric",
      replied_to_client_context: "1234567890123456789",
    });

    // First message to a known peer with no thread uses the raw recipient
    // broadcast path, which must also carry the same numeric token.
    (
      session as unknown as { pendingPeers: Set<string> }
    ).pendingPeers.add("9001");
    client.nextRequestBody = {
      status: "ok",
      payload: {
        item_id: "out-first",
        thread_id: "t-new",
        client_context: "1234567890123456789",
      },
    };
    const firstContact = await session.send({
      ...sendBase,
      remote_id: "9001",
      text: "first contact",
    });
    expect(firstContact.remote_message_id).toBe("out-first");
    const firstRequest = client.reactionRequests.at(-1);
    expect(firstRequest?.url).toBe(
      "/api/v1/direct_v2/threads/broadcast/text/",
    );
    expect(firstRequest?.form?.["recipient_users"]).toBe(
      JSON.stringify(["9001"]),
    );
    const firstContactToken = expectNumericTokenFields(firstRequest?.form);
    expect(firstContactToken).not.toBe(replyToken);
    expect(new Set([firstToken, secondToken, replyToken, firstContactToken]).size).toBe(4);
    await session.stop();
  });

  it("uses numeric tokens for media, reactions and poll votes", async () => {
    events = [];
    const client = new FakeInstagram();
    const pollItem: Json = {
      item_id: "poll-msg-1",
      user_id: 7,
      timestamp: "1700000001000000",
      item_type: "poll",
      poll: {
        poll_id: "ig-poll-1",
        question: "Lunch",
        options: [
          { id: "1", text: "Pizza", vote_count: 1 },
          { id: "2", text: "Sushi", vote_count: 0 },
        ],
        voters: [{ pk: 7, username: "friend", option_id: "1" }],
        expires_at: "2099-01-01T00:00:00Z",
      },
    };
    client.pages = [[thread([item("m1", "hello"), pollItem])]];
    const session = new InstagramUserSession(context({}), () => client.asClient());
    await startSynced(session);
    vi.stubGlobal("fetch", uploadFetchMock());
    try {
      const tokens: string[] = [];

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-photo" } };
      await session.send({
        ...sendBase,
        kind: "image",
        text: null,
        media: {
          id: "media-image",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          view_once: false,
        },
      });
      const photoRequest = client.reactionRequests.at(-1);
      expect(photoRequest?.url).toBe(
        "/api/v1/direct_v2/threads/broadcast/photo_attachment/",
      );
      tokens.push(expectNumericTokenFields(photoRequest?.form));

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-video" } };
      await session.send({
        ...sendBase,
        kind: "video",
        text: null,
        media: {
          id: "media-video",
          kind: "video",
          mime_type: "video/mp4",
          file_name: "clip.mp4",
          view_once: false,
          duration_ms: 2_500,
        },
      });
      const videoRequest = client.reactionRequests.at(-1);
      expect(videoRequest?.url).toBe(
        "/api/v1/direct_v2/threads/broadcast/raven_attachment/",
      );
      tokens.push(expectNumericTokenFields(signedBodyForm(videoRequest?.form)));

      client.nextRequestBody = { status: "ok", payload: { item_id: "out-voice" } };
      await session.send({
        ...sendBase,
        kind: "voice",
        text: null,
        media: {
          id: "media-voice",
          kind: "voice",
          mime_type: "audio/mp4",
          file_name: "voice.m4a",
          view_once: false,
          voice_note: true,
        },
      });
      const voiceRequest = client.reactionRequests.at(-1);
      expect(voiceRequest?.url).toBe(
        "/api/v1/direct_v2/threads/broadcast/voice_attachment/",
      );
      tokens.push(expectNumericTokenFields(voiceRequest?.form));

      await session.react({
        remote_id: "t1",
        message_remote_id: "m1",
        emoji: "❤️",
        remove: false,
      });
      const reactionRequest = client.reactionRequests.at(-1);
      expect(reactionRequest?.url).toBe(
        "/api/v1/direct_v2/threads/broadcast/reaction/",
      );
      tokens.push(expectNumericTokenFields(reactionRequest?.form));

      await session.vote({
        remote_id: "t1",
        message_remote_id: "poll-msg-1",
        option_ids: ["2"],
        option_texts: ["Sushi"],
      });
      const voteRequest = client.reactionRequests.at(-1);
      expect(voteRequest?.url).toBe(
        "/api/v1/direct_v2/threads/broadcast/poll_vote/",
      );
      tokens.push(expectNumericTokenFields(voteRequest?.form));

      expect(tokens).toHaveLength(5);
      expect(new Set(tokens).size).toBe(tokens.length);

      await session.react({
        remote_id: "t1",
        message_remote_id: "m1",
        emoji: "❤️",
        remove: false,
        client_id: "stable-action",
      });
      const stableReaction = expectNumericTokenFields(
        client.reactionRequests.at(-1)?.form,
      );
      await session.react({
        remote_id: "t1",
        message_remote_id: "m1",
        emoji: "❤️",
        remove: true,
        client_id: "stable-action",
      });
      expect(
        expectNumericTokenFields(client.reactionRequests.at(-1)?.form),
      ).toBe(stableReaction);
      await session.vote({
        remote_id: "t1",
        message_remote_id: "poll-msg-1",
        option_ids: ["1"],
        option_texts: ["Pizza"],
        client_id: "stable-action",
      });
      expect(
        expectNumericTokenFields(client.reactionRequests.at(-1)?.form),
      ).toBe(stableReaction);
    } finally {
      vi.unstubAllGlobals();
      await session.stop();
    }
  });
});
