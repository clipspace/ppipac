import { afterEach, describe, expect, it } from "vitest";

import { SnapchatSessionManager } from "../src/accounts/manager.js";
import { parseCredentials } from "../src/cookies.js";
import { buildServer } from "../src/server.js";
import type { LoginResult } from "../src/login.js";
import type { SnapchatSession } from "../src/snapchat/session.js";
import {
  ACCOUNT_ID,
  SECOND_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  sampleCredentials,
  testConfig,
  testLogger,
} from "./helpers.js";

function fakeSession(accountId: string): SnapchatSession {
  let connected = false;
  return {
    async start() {
      connected = true;
    },
    async stop() {
      connected = false;
    },
    async logout() {
      connected = false;
    },
    status: () => ({
      account_id: accountId,
      source: "snapchat",
      state: connected ? "connected" : "disconnected",
      connected,
      remote_account_id: connected ? "remote-1" : null,
      display_name: connected ? "Snap Tester" : null,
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
    }),
    async send(request) {
      return { remote_message_id: `remote-${request.remote_id}`, timestamp: new Date().toISOString() };
    },
    async read() {},
    async typing() {},
    async searchDirectory() {
      return [{ remote_id: "conv-1", title: "Alice", existing_chat: true }];
    },
    async resolveDirectChat() {
      return { chat: { remote_id: "conv-1", title: "Alice" }, created: false };
    },
  };
}

const openApps: Array<{ close(): Promise<void> }> = [];

afterEach(async () => {
  while (openApps.length > 0) {
    const app = openApps.pop();
    await app?.close();
  }
});

function makeApp(options: {
  token?: string;
  verifier?: () => Promise<{
    result: LoginResult;
    credentials: null;
    remoteUserId: null;
    displayName: null;
  }>;
} = {}) {
  const config = testConfig({
    bridgeToken: options.token ?? TOKEN,
    allowedOrigins: ["http://127.0.0.1:9"],
  });
  const manager = new SnapchatSessionManager({
    config,
    logger: testLogger(),
    media: {
      async fetchMedia() {
        return { buffer: Buffer.from("x"), contentType: "image/png" };
      },
      async uploadMedia() {
        return {
          id: "media-1",
          kind: "image" as const,
          mime_type: "image/png",
          file_name: null,
          size_bytes: 1,
          width: null,
          height: null,
          duration_ms: null,
          thumbnail_available: false,
        };
      },
    },
    driver: {
      async launch() {
        throw new Error("not used");
      },
    },
    sessionFactory: (sessionOptions) => fakeSession(sessionOptions.accountId),
    ...(options.verifier === undefined ? {} : { loginVerifier: options.verifier }),
  });
  const app = buildServer(config, { manager });
  openApps.push(app);
  return app;
}

function startBody(overrides: Record<string, unknown> = {}) {
  return {
    source: "snapchat",
    user_id: USER_ID,
    event_url: "http://127.0.0.1:9/internal/bridge/events",
    internal_base_url: "http://127.0.0.1:9",
    credentials: sampleCredentials(),
    ...overrides,
  };
}

describe("snapchat-bridge HTTP surface", () => {
  it("serves health and root without auth", async () => {
    const app = makeApp();
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({
      status: "ok",
      service: "snapchat-bridge",
      version: "0.1.0",
    });
    const root = await app.inject({ method: "GET", url: "/" });
    expect(root.statusCode).toBe(200);
    expect(root.json()).toMatchObject({ service: "snapchat-bridge" });
  });

  it("rejects missing or wrong bridge tokens on account routes", async () => {
    const app = makeApp();
    const missing = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/status`,
    });
    expect(missing.statusCode).toBe(401);
    expect(missing.json().error.code).toBe("unauthorized");
    const wrong = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": "wrong" },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it("rejects an empty configured token even when the request omits it", async () => {
    const app = makeApp({ token: "" });
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/status`,
    });
    expect(response.statusCode).toBe(401);
  });

  it("validates account ids and returns disconnected for unknown accounts", async () => {
    const app = makeApp();
    const bad = await app.inject({
      method: "GET",
      url: "/accounts/not-a-uuid/status",
      headers: { "x-bridge-token": TOKEN },
    });
    expect(bad.statusCode).toBe(400);
    const unknown = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
  });

  it("starts, sends, reads, types, searches, resolves direct chats, and stops", async () => {
    const app = makeApp();
    const started = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: startBody(),
    });
    expect(started.statusCode).toBe(200);
    expect(started.json()).toMatchObject({
      account_id: ACCOUNT_ID,
      source: "snapchat",
      state: "connected",
      connected: true,
    });

    const sent = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: { remote_id: "conv-1", kind: "text", text: "hello" },
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toMatchObject({
      remote_message_id: "remote-conv-1",
      timestamp: expect.any(String),
    });

    const read = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/read`,
      headers: { "x-bridge-token": TOKEN },
      payload: { remote_id: "conv-1", message_remote_ids: ["1"] },
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ status: "ok" });

    const typing = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/typing`,
      headers: { "x-bridge-token": TOKEN },
      payload: { remote_id: "conv-1", is_typing: true },
    });
    expect(typing.statusCode).toBe(200);
    expect(typing.json()).toEqual({ status: "ok" });

    const contacts = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/directory/search?q=ali&limit=5`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(contacts.statusCode).toBe(200);
    expect(contacts.json()).toEqual({
      status: "ok",
      contacts: [{ remote_id: "conv-1", title: "Alice", existing_chat: true }],
    });

    const direct = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/chats/direct`,
      headers: { "x-bridge-token": TOKEN },
      payload: { username: "alice" },
    });
    expect(direct.statusCode).toBe(200);
    expect(direct.json()).toEqual({
      status: "ok",
      chat: { remote_id: "conv-1", title: "Alice" },
      created: false,
    });

    const stopped = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
      payload: {},
    });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json().state).toBe("disconnected");

    const logout = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/logout`,
      headers: { "x-bridge-token": TOKEN },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    expect(logout.json()).toMatchObject({
      status: "ok",
      account: { state: "disconnected" },
    });
  });

  it("accepts the per-account token after start for that account only", async () => {
    const app = makeApp();
    const accountToken = "per-account-token-1";
    const started = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: startBody({ account_token: accountToken }),
    });
    expect(started.statusCode).toBe(200);
    const withAccountToken = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": accountToken },
    });
    expect(withAccountToken.statusCode).toBe(200);
    const otherAccount = await app.inject({
      method: "GET",
      url: `/accounts/${SECOND_ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": accountToken },
    });
    expect(otherAccount.statusCode).toBe(401);
  });

  it("accepts the server's empty pre-login start blob as connecting", async () => {
    const app = makeApp();
    const created = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: startBody({ credentials: {} }),
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({
      account_id: ACCOUNT_ID,
      source: "snapchat",
      state: "connecting",
      connected: false,
    });
    const status = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(status.json().state).toBe("connecting");
    const stopped = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
      payload: {},
    });
    expect(stopped.json().state).toBe("disconnected");
  });

  it("serves the mobile login handshake and relays verify results", async () => {
    const app = makeApp({
      verifier: async () => ({
        result: {
          state: "connected",
          detail: "Signed in to Snapchat Web.",
          credentials: {
            mode: "user",
            cookies: [],
            user_agent: "UA",
            storage_state: { cookies: [], origins: [] },
          },
        },
        credentials: null,
        remoteUserId: null,
        displayName: null,
      }),
    });
    const start = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { source: "snapchat", credentials: {} },
    });
    expect(start.statusCode).toBe(200);
    expect(start.json()).toMatchObject({
      state: "browser_required",
      login_url: "https://accounts.snapchat.com/v2/login",
      user_agent: expect.stringContaining("Chrome/"),
      cookie_domains: [
        "accounts.snapchat.com",
        "web.snapchat.com",
        ".snapchat.com",
        "www.snapchat.com",
      ],
    });
    const verify = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/login/verify`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "snapchat",
        credentials: { cookies: sampleCredentials()["cookies"], user_agent: "UA" },
      },
    });
    expect(verify.statusCode).toBe(200);
    expect(verify.json()).toMatchObject({
      state: "connected",
      credentials: { cookies: [], user_agent: "UA" },
    });
  });

  it("rejects malformed start bodies and unsupported operations with structured errors", async () => {
    const app = makeApp();
    const malformed = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: startBody({ source: "instagram" }),
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe("bad_request");
    const attackerUrl = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: startBody({ event_url: "https://attacker.example/events" }),
    });
    expect(attackerUrl.statusCode).toBe(400);
    const unsupported = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/edit`,
      headers: { "x-bridge-token": TOKEN },
      payload: { remote_id: "conv-1", message_remote_id: "1", text: "x" },
    });
    expect(unsupported.statusCode).toBe(501);
    expect(unsupported.json().error.code).toBe("unsupported");
  });
});
