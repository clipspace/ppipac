//Co-created by ai DeepSeek V4.1 Flash 1017
import { createHash } from "node:crypto";

import sodium from "libsodium-wrappers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiscordPasswordLoginManager } from "../src/accounts/discord-login.js";
import {
  DiscordQrLoginManager,
  type DiscordKeypair,
} from "../src/accounts/discord-qr.js";
import type { LoggerLike } from "../src/events.js";
import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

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

const silentLogger: LoggerLike = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

interface FetchReply {
  status?: number;
  json?: unknown;
}

interface FetchCall {
  url: string;
  method: string;
  body: unknown;
}

/** Route-by-substring fetch double; every call is captured for assertions. */
function fakeFetch(
  routes: Array<{ match: string; reply: FetchReply }>,
): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const impl = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    let body: unknown = init.body;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, method: init.method ?? "GET", body });
    const route = routes.find((candidate) => url.includes(candidate.match));
    const status = route === undefined ? 404 : (route.reply.status ?? 200);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(),
      json: async () => route?.reply.json ?? null,
    } as unknown as Response;
  };
  return { fetchImpl: impl as typeof fetch, calls };
}

function lastSocket(): FakeSocketState["sockets"][number] {
  const socket = wsState.sockets.at(-1);
  if (socket === undefined) throw new Error("no websocket was opened");
  return socket;
}

function sent(socket: FakeSocketState["sockets"][number]): Array<Record<string, unknown>> {
  return socket.sent.map((item) => JSON.parse(item) as Record<string, unknown>);
}

const ACCOUNT_ID = "11111111-2222-4333-8444-555555555555";

describe("DiscordPasswordLoginManager", () => {
  it("signs in with username and password and returns only the user token", async () => {
    const { fetchImpl, calls } = fakeFetch([
      { match: "/auth/login", reply: { json: { token: "discord-user-token" } } },
    ]);
    const manager = new DiscordPasswordLoginManager({ logger: silentLogger, fetchImpl });

    const result = await manager.start(ACCOUNT_ID, {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    });

    expect(result.state).toBe("connected");
    expect(result.detail.toLowerCase()).not.toContain("ban");
    expect(result.credentials).toEqual({ mode: "user", user_token: "discord-user-token" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://discord.com/api/v9/auth/login");
    expect(calls[0]?.body).toEqual({
      login: "someone@example.com",
      password: "hunter2",
      captcha_key: null,
      undeclared: true,
      login_source: null,
      gift_code_sku_id: null,
    });
  });

  it("asks for the 6-digit 2FA code and finishes with it", async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        match: "/auth/login",
        reply: { json: { mfa: true, ticket: "mfa-ticket", totp: true, sms: false } },
      },
      { match: "/auth/mfa/totp", reply: { json: { token: "two-factor-token" } } },
    ]);
    const manager = new DiscordPasswordLoginManager({ logger: silentLogger, fetchImpl });

    const started = await manager.start(ACCOUNT_ID, {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    });
    expect(started.state).toBe("code_sent");
    expect(started.detail).toBe("Discord wants your 6-digit 2FA code.");
    expect(started.credentials).toBeUndefined();

    const withoutCode = await manager.verify(ACCOUNT_ID, {}, {});
    expect(withoutCode.state).toBe("code_invalid");

    const finished = await manager.verify(ACCOUNT_ID, {}, { code: "123456" });
    expect(finished.state).toBe("connected");
    expect(finished.credentials).toEqual({ mode: "user", user_token: "two-factor-token" });

    expect(calls[1]?.url).toBe("https://discord.com/api/v9/auth/mfa/totp");
    expect(calls[1]?.body).toEqual({
      code: "123456",
      ticket: "mfa-ticket",
      login_source: null,
      gift_code_sku_id: null,
    });

    // The challenge is single-use: another verify cannot replay the ticket.
    const replay = await manager.verify(ACCOUNT_ID, {}, { code: "123456" });
    expect(replay.state).toBe("error");
  });

  it("reports a captcha honestly instead of pretending to sign in", async () => {
    const { fetchImpl } = fakeFetch([
      {
        match: "/auth/login",
        reply: {
          status: 400,
          json: { captcha_key: ["captcha-required"], captcha_sitekey: "site-key" },
        },
      },
    ]);
    const manager = new DiscordPasswordLoginManager({ logger: silentLogger, fetchImpl });

    const result = await manager.start(ACCOUNT_ID, {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    });

    expect(result.state).toBe("error");
    expect(result.detail).toBe(
      "Discord wants a captcha from this server. Use the QR code instead.",
    );
    expect(result.credentials).toBeUndefined();
  });
});

describe("DiscordQrLoginManager", () => {
  let keypair: DiscordKeypair;

  beforeEach(async () => {
    wsState.sockets.length = 0;
    await sodium.ready;
    const pair = sodium.crypto_box_keypair();
    keypair = { publicKey: pair.publicKey, privateKey: pair.privateKey };
  });

  afterEach(() => {
    wsState.sockets.length = 0;
  });

  function qrManager(now: () => number = Date.now): {
    manager: DiscordQrLoginManager;
    calls: FetchCall[];
  } {
    const { fetchImpl, calls } = fakeFetch([
      { match: "/users/@me/remote-auth", reply: { json: { ticket: "remote-ticket" } } },
    ]);
    const manager = new DiscordQrLoginManager({
      logger: silentLogger,
      fetchImpl,
      now,
      createKeypair: async () => keypair,
    });
    return { manager, calls };
  }

  function sealedPayload(payload: unknown): string {
    const message = Buffer.from(JSON.stringify(payload), "utf8");
    return sodium.to_base64(
      sodium.crypto_box_seal(message, keypair.publicKey),
      sodium.base64_variants.ORIGINAL,
    );
  }

  it("starts a remote-auth handshake and returns the scannable URL", async () => {
    const { manager, calls } = qrManager();

    const started = await manager.start(ACCOUNT_ID);

    expect(started).toEqual({
      state: "pending",
      qr: "https://discord.com/ra/remote-ticket",
      expires_in: 120,
    });
    expect(calls[0]?.url).toBe("https://discord.com/api/v9/users/@me/remote-auth");
    const body = calls[0]?.body as Record<string, unknown>;
    expect(body["fingerprint"]).toBe(
      createHash("sha256").update(keypair.publicKey).digest("base64"),
    );

    const socket = lastSocket();
    socket.emit("open");
    expect(sent(socket)[0]).toEqual({
      op: "init",
      encoded_fingerprint: body["fingerprint"],
    });
  });

  it("turns the scanned ticket into credentials once the phone confirms", async () => {
    const { manager } = qrManager();
    await manager.start(ACCOUNT_ID);
    const socket = lastSocket();
    socket.emit("open");

    socket.emit("message", Buffer.from(JSON.stringify({ op: "pending_remote_init" })));
    const fingerprint = sent(socket)[1];
    expect(fingerprint?.["op"]).toBe("fingerprint");
    // 32 random bytes, base64 without line breaks.
    expect(String(fingerprint?.["fingerprint"])).toMatch(/^[A-Za-z0-9+/]{43}=$/);

    socket.emit(
      "message",
      Buffer.from(JSON.stringify({ op: "pending_ticket", encrypted_user_payload: "ignored" })),
    );
    expect(sent(socket)).toHaveLength(2);

    socket.emit(
      "message",
      Buffer.from(JSON.stringify({ op: "pending_login", ticket: "login-ticket" })),
    );
    expect(sent(socket)[2]).toEqual({ op: "login", ticket: "login-ticket" });

    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          op: "pending_finish",
          encrypted_user_payload: sealedPayload({ token: "qr-user-token", user_id: "42" }),
        }),
      ),
    );

    const status = manager.status(ACCOUNT_ID);
    expect(status.state).toBe("connected");
    expect(status.credentials).toEqual({ mode: "user", user_token: "qr-user-token" });
    // The token is delivered once the server collects it, never logged.
    expect(socket.readyState).toBe(3);
  });

  it("expires the QR code and drops any token after the window closes", async () => {
    let nowMs = 1_000;
    const { manager } = qrManager(() => nowMs);

    await manager.start(ACCOUNT_ID);
    expect(manager.status(ACCOUNT_ID).state).toBe("pending");

    nowMs += 121_000;
    const expired = manager.status(ACCOUNT_ID);
    expect(expired.state).toBe("expired");
    expect(expired.credentials).toBeUndefined();
    expect(expired.detail).toContain("expired");

    // A connected token is wiped by the same deadline.
    const other = qrManager(() => nowMs);
    await other.manager.start("22222222-3333-4444-8555-666666666666");
    const socket = lastSocket();
    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          op: "pending_finish",
          encrypted_user_payload: sealedPayload({ token: "short-lived-token" }),
        }),
      ),
    );
    expect(other.manager.status("22222222-3333-4444-8555-666666666666").state).toBe("connected");
    nowMs += 121_000;
    const afterWindow = other.manager.status("22222222-3333-4444-8555-666666666666");
    expect(afterWindow.state).toBe("expired");
    expect(afterWindow.credentials).toBeUndefined();
  });

  it("exposes the frozen start and status JSON over HTTP", async () => {
    const { manager } = qrManager();
    const app = buildServer(testConfig(), { discordQr: manager });
    try {
      const started = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/login/qr`,
        headers: { "x-bridge-token": "test-bridge-token" },
        payload: { source: "discord" },
      });
      expect(started.statusCode).toBe(200);
      expect(started.json()).toEqual({
        state: "pending",
        qr: "https://discord.com/ra/remote-ticket",
        expires_in: 120,
      });

      const pending = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/login/qr`,
        headers: { "x-bridge-token": "test-bridge-token" },
      });
      expect(pending.statusCode).toBe(200);
      expect(pending.json()).toEqual({
        state: "pending",
        detail: "open the QR code in the Discord phone app to confirm",
      });

      const other = await app.inject({
        method: "POST",
        url: "/accounts/33333333-4444-4555-8666-777777777777/login/qr",
        headers: { "x-bridge-token": "test-bridge-token" },
        payload: { source: "telegram" },
      });
      expect(other.statusCode).toBe(400);
      expect(other.json()).toEqual({
        error: { code: "login_not_supported", message: "QR sign-in is only available for Discord" },
      });
    } finally {
      await app.close();
    }
  });
});
