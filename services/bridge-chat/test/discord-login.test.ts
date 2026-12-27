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
  headers: Record<string, string>;
}

interface FetchRoute {
  match: string;
  reply?: FetchReply;
  /** Consumed in order before falling back to `reply`. */
  replies?: FetchReply[];
}

/** Route-by-substring fetch double; every call is captured for assertions. */
function fakeFetch(routes: FetchRoute[]): { fetchImpl: typeof fetch; calls: FetchCall[] } {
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
    const headers: Record<string, string> = {};
    if (init.headers instanceof Headers) {
      init.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
    } else if (init.headers !== undefined) {
      for (const [key, value] of Object.entries(init.headers as Record<string, string>)) {
        headers[key.toLowerCase()] = value;
      }
    }
    calls.push({ url, method: init.method ?? "GET", body, headers });
    const route = routes.find((candidate) => url.includes(candidate.match));
    const reply = route?.replies?.shift() ?? route?.reply;
    const status = reply === undefined ? 404 : (reply.status ?? 200);
    const json = reply?.json ?? null;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(),
      json: async () => json,
      text: async () => (json === null ? "" : JSON.stringify(json)),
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
    expect(started.method).toBe("totp");
    expect(started.destination).toBeUndefined();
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

  it("reports the MFA method and masks any destination Discord supplies", async () => {
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    const sms = fakeFetch([
      {
        match: "/auth/login",
        reply: {
          json: {
            mfa: true,
            ticket: "sms-ticket",
            totp: false,
            sms: true,
            phone: "+420123456789",
          },
        },
      },
    ]);
    const smsResult = await new DiscordPasswordLoginManager({
      logger: silentLogger,
      fetchImpl: sms.fetchImpl,
    }).start(ACCOUNT_ID, credentials);
    expect(smsResult.state).toBe("code_sent");
    expect(smsResult.method).toBe("sms");
    expect(smsResult.destination).toBe("+42 *** 789");
    expect(JSON.stringify(smsResult)).not.toContain("+420123456789");

    const email = fakeFetch([
      {
        match: "/auth/login",
        reply: {
          json: {
            mfa: true,
            ticket: "email-ticket",
            totp: false,
            sms: false,
            email: "jiri@gmail.com",
          },
        },
      },
    ]);
    const emailResult = await new DiscordPasswordLoginManager({
      logger: silentLogger,
      fetchImpl: email.fetchImpl,
    }).start(ACCOUNT_ID, credentials);
    expect(emailResult.method).toBe("email");
    expect(emailResult.destination).toBe("j***@gmail.com");
    expect(JSON.stringify(emailResult)).not.toContain("jiri@gmail.com");

    const unknown = fakeFetch([
      {
        match: "/auth/login",
        reply: { json: { mfa: true, ticket: "silent-ticket" } },
      },
    ]);
    const unknownResult = await new DiscordPasswordLoginManager({
      logger: silentLogger,
      fetchImpl: unknown.fetchImpl,
    }).start(ACCOUNT_ID, credentials);
    expect(unknownResult.method).toBe("unknown");
    expect(unknownResult.destination).toBeUndefined();
  });

  it("returns the captcha challenge and retries with the X-Captcha headers", async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        match: "/auth/login",
        replies: [
          {
            status: 400,
            json: {
              captcha_key: ["captcha-required"],
              captcha_service: "hcaptcha",
              captcha_sitekey: "site-key",
              captcha_session_id: "session-id",
              captcha_rqdata: "rq-data",
              captcha_rqtoken: "rq-token",
              should_serve_invisible: false,
            },
          },
          { json: { token: "captcha-user-token" } },
        ],
      },
    ]);
    const manager = new DiscordPasswordLoginManager({ logger: silentLogger, fetchImpl });
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    const started = await manager.start(ACCOUNT_ID, credentials);

    expect(started.state).toBe("captcha_required");
    expect(started.detail).toBe("Discord wants a captcha; solve it to finish signing in.");
    expect(started.detail).not.toContain("QR");
    expect(started.credentials).toBeUndefined();
    expect(started.captcha).toEqual({
      sitekey: "site-key",
      service: "hcaptcha",
      session_id: "session-id",
      rqdata: "rq-data",
      rqtoken: "rq-token",
    });

    // No token yet: the challenge stays open and nothing is sent to Discord.
    const stillWaiting = await manager.verify(ACCOUNT_ID, credentials, {});
    expect(stillWaiting.state).toBe("captcha_required");
    expect(stillWaiting.captcha).toEqual(started.captcha);
    expect(calls).toHaveLength(1);

    const finished = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "solved-token",
    });
    expect(finished.state).toBe("connected");
    expect(finished.credentials).toEqual({ mode: "user", user_token: "captcha-user-token" });
    expect(finished.detail).not.toContain("solved-token");

    expect(calls).toHaveLength(2);
    const retry = calls[1];
    expect(retry?.url).toBe("https://discord.com/api/v9/auth/login");
    // The token travels in the headers, never in the body or the detail.
    expect(retry?.headers["x-captcha-key"]).toBe("solved-token");
    expect(retry?.headers["x-captcha-session-id"]).toBe("session-id");
    expect(retry?.headers["x-captcha-rqtoken"]).toBe("rq-token");
    expect(retry?.headers["x-captcha-rqdata"]).toBeUndefined();
    expect(retry?.body).toEqual({
      login: "someone@example.com",
      password: "hunter2",
      captcha_key: null,
      undeclared: true,
      login_source: null,
      gift_code_sku_id: null,
    });
    expect(JSON.stringify(retry?.body)).not.toContain("solved-token");

    // Single use: the challenge is gone after a successful sign-in.
    const replay = await manager.verify(ACCOUNT_ID, credentials, { captcha: "solved-token" });
    expect(replay.state).toBe("error");
  });

  it("explains a rejected captcha and retries with Discord's fresh challenge", async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        match: "/auth/login",
        replies: [
          {
            status: 400,
            json: {
              captcha_key: ["captcha-required"],
              captcha_service: "hcaptcha",
              captcha_sitekey: "site-key-1",
              captcha_session_id: "session-1",
              captcha_rqdata: "rq-data-1",
              captcha_rqtoken: "rq-token-1",
            },
          },
          {
            status: 400,
            json: {
              captcha_key: ["invalid-input-response"],
              captcha_service: "hcaptcha",
              captcha_sitekey: "site-key-2",
              captcha_session_id: "session-2",
              captcha_rqdata: "rq-data-2",
              captcha_rqtoken: "rq-token-2",
            },
          },
          { json: { token: "accepted-token" } },
        ],
      },
    ]);
    const warnings: Array<{ fields: Record<string, unknown>; message: string | undefined }> = [];
    const logger: LoggerLike = {
      ...silentLogger,
      warn: (fields, message) => warnings.push({ fields, message }),
    };
    const manager = new DiscordPasswordLoginManager({ logger, fetchImpl });
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    const started = await manager.start(ACCOUNT_ID, credentials);
    expect(started.state).toBe("captcha_required");

    const rejected = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "bad-token",
    });
    expect(rejected.state).toBe("captcha_required");
    expect(rejected.code).toBe("captcha_rejected");
    expect(rejected.detail).toBe("Discord rejected that captcha; try again");
    expect(rejected.captcha).toEqual({
      sitekey: "site-key-2",
      service: "hcaptcha",
      session_id: "session-2",
      rqdata: "rq-data-2",
      rqtoken: "rq-token-2",
    });

    // The rejection reason is diagnosed without logging tokens or rq data.
    const rejectedLog = warnings.find(
      (entry) => entry.fields.state === "captcha_rejected",
    );
    expect(rejectedLog?.fields.captchaErrors).toEqual(["invalid-input-response"]);
    const logged = JSON.stringify(warnings);
    expect(logged).not.toContain("bad-token");
    expect(logged).not.toContain("rq-data");
    expect(logged).not.toContain("rq-token");

    const accepted = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "good-token",
    });
    expect(accepted.state).toBe("connected");
    expect(accepted.credentials).toEqual({
      mode: "user",
      user_token: "accepted-token",
    });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.headers["x-captcha-key"]).toBe("good-token");
    expect(calls[2]?.headers["x-captcha-session-id"]).toBe("session-2");
    expect(calls[2]?.headers["x-captcha-rqtoken"]).toBe("rq-token-2");
  });

  it("passes the mobile captcha token through login/verify to Discord", async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        match: "/auth/login",
        replies: [
          {
            status: 400,
            json: {
              captcha_key: ["captcha-required"],
              captcha_service: "hcaptcha",
              captcha_sitekey: "site-key",
            },
          },
          { json: { token: "mobile-captcha-token" } },
        ],
      },
    ]);
    const manager = new DiscordPasswordLoginManager({ logger: silentLogger, fetchImpl });
    const app = buildServer(testConfig(), { discordLogin: manager });
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };
    try {
      const started = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/login/start`,
        headers: { "x-bridge-token": "test-bridge-token" },
        payload: { source: "discord", credentials },
      });
      expect(started.statusCode).toBe(200);
      expect(started.json()).toEqual({
        state: "captcha_required",
        detail: "Discord wants a captcha; solve it to finish signing in.",
        captcha: { sitekey: "site-key", service: "hcaptcha" },
      });

      const verified = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/login/verify`,
        headers: { "x-bridge-token": "test-bridge-token" },
        payload: { source: "discord", credentials, captcha: "solved-token" },
      });
      expect(verified.statusCode).toBe(200);
      expect(verified.json()).toEqual({
        state: "connected",
        detail: "Signed in to Discord",
        credentials: { mode: "user", user_token: "mobile-captcha-token" },
      });
      expect(calls).toHaveLength(2);
      expect(calls[1]?.headers["x-captcha-key"]).toBe("solved-token");
    } finally {
      await app.close();
    }
  });

  it("reports an honest login error for a nested 50035 errors.login refusal", async () => {
    const { fetchImpl, calls } = fakeFetch([
      {
        match: "/auth/login",
        replies: [
          {
            status: 400,
            json: {
              captcha_key: ["captcha-required"],
              captcha_service: "hcaptcha",
              captcha_sitekey: "site-key",
              captcha_session_id: "session-id",
              captcha_rqtoken: "rq-token",
            },
          },
          {
            status: 400,
            json: {
              message: "Invalid Form Body",
              code: 50035,
              errors: {
                login: {
                  _errors: [
                    {
                      code: "BASE_TYPE_INVALID",
                      message: "Value \"someone@example.com\" is not valid",
                    },
                  ],
                },
              },
            },
          },
          { json: { token: "recovered-token" } },
        ],
      },
    ]);
    const warnings: Array<{ fields: Record<string, unknown>; message: string | undefined }> = [];
    const logger: LoggerLike = {
      ...silentLogger,
      warn: (fields, message) => warnings.push({ fields, message }),
    };
    const manager = new DiscordPasswordLoginManager({ logger, fetchImpl });
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    const started = await manager.start(ACCOUNT_ID, credentials);
    expect(started.state).toBe("captcha_required");

    const rejected = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "solved-secret-token",
    });
    // A 50035 form/account refusal must not masquerade as a rejected captcha.
    expect(rejected.state).toBe("error");
    expect(rejected.code).toBe("login_rejected");
    expect(rejected.detail).toBe(
      "Discord rejected the login details or requires verification — check email/password or verify in Discord",
    );
    expect(rejected.captcha).toBeUndefined();

    const refusalLog = warnings.find(
      (entry) => entry.fields.status === 400 && entry.fields.discordCode === 50035,
    );
    expect(refusalLog?.fields.discordMessage).toBe("Invalid Form Body");
    expect(refusalLog?.fields.fieldErrors).toEqual([
      { path: "login", code: "BASE_TYPE_INVALID" },
    ]);
    const logged = JSON.stringify(warnings);
    expect(logged).not.toContain("hunter2");
    expect(logged).not.toContain("someone@example.com");
    expect(logged).not.toContain("solved-secret-token");
    expect(logged).not.toContain("rq-token");

    // The challenge stays open so a retry after fixing the issue works.
    const recovered = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "fresh-token",
    });
    expect(recovered.state).toBe("connected");
    expect(recovered.credentials).toEqual({
      mode: "user",
      user_token: "recovered-token",
    });
    expect(calls).toHaveLength(3);
    expect(calls[1]?.body).toMatchObject({ captcha_key: null });
  });

  it("maps nested errors.captcha_key refusals to a rejected captcha", async () => {
    const { fetchImpl } = fakeFetch([
      {
        match: "/auth/login",
        replies: [
          {
            status: 400,
            json: {
              captcha_key: ["captcha-required"],
              captcha_service: "hcaptcha",
              captcha_sitekey: "site-key-1",
              captcha_session_id: "session-1",
              captcha_rqtoken: "rq-token-1",
            },
          },
          {
            status: 400,
            json: {
              message: "Invalid Form Body",
              code: 50035,
              errors: {
                captcha_key: {
                  _errors: [
                    { code: "CAPTCHA_INVALID", message: "token bad-token was stale" },
                  ],
                },
              },
            },
          },
        ],
      },
    ]);
    const warnings: Array<{ fields: Record<string, unknown>; message: string | undefined }> = [];
    const logger: LoggerLike = {
      ...silentLogger,
      warn: (fields, message) => warnings.push({ fields, message }),
    };
    const manager = new DiscordPasswordLoginManager({ logger, fetchImpl });
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    const started = await manager.start(ACCOUNT_ID, credentials);
    expect(started.state).toBe("captcha_required");

    const rejected = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "bad-token",
    });
    expect(rejected.state).toBe("captcha_required");
    expect(rejected.code).toBe("captcha_rejected");
    expect(rejected.detail).toBe("Discord rejected that captcha; try again");
    expect(rejected.captcha).toEqual({
      sitekey: "site-key-1",
      service: "hcaptcha",
      session_id: "session-1",
      rqtoken: "rq-token-1",
    });

    const captchaLog = warnings.find(
      (entry) => entry.fields.state === "captcha_rejected",
    );
    expect(captchaLog?.fields.captchaErrors).toEqual(["CAPTCHA_INVALID"]);
    const logged = JSON.stringify(warnings);
    expect(logged).not.toContain("bad-token");
    expect(logged).not.toContain("rq-token");
  });

  it("returns verification_required when Discord asks for an email/location check", async () => {
    const { fetchImpl } = fakeFetch([
      {
        match: "/auth/login",
        replies: [
          {
            status: 400,
            json: {
              captcha_key: ["captcha-required"],
              captcha_sitekey: "site-key",
            },
          },
          {
            status: 400,
            json: {
              message: "New login location detected, please check your e-mail.",
              code: 50035,
              errors: {
                email: {
                  _errors: [{ code: "EMAIL_VERIFICATION_REQUIRED" }],
                },
              },
            },
          },
        ],
      },
    ]);
    const manager = new DiscordPasswordLoginManager({ logger: silentLogger, fetchImpl });
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    await manager.start(ACCOUNT_ID, credentials);
    const rejected = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "solved-token",
    });
    expect(rejected.state).toBe("error");
    expect(rejected.code).toBe("verification_required");
    expect(rejected.detail).toBe(
      "Discord requires verification — check your email or verify in Discord",
    );
  });

  it("maps a 50035 refusal during initial login to login_rejected", async () => {
    const { fetchImpl } = fakeFetch([
      {
        match: "/auth/login",
        reply: {
          status: 400,
          json: {
            message: "Invalid Form Body",
            code: 50035,
            errors: {
              login: { _errors: [{ code: "BASE_TYPE_INVALID" }] },
            },
          },
        },
      },
    ]);
    const warnings: Array<Record<string, unknown>> = [];
    const logger: LoggerLike = {
      ...silentLogger,
      warn: (fields) => warnings.push(fields as Record<string, unknown>),
    };
    const manager = new DiscordPasswordLoginManager({ logger, fetchImpl });
    const result = await manager.start(ACCOUNT_ID, {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    });
    expect(result.state).toBe("error");
    expect(result.code).toBe("login_rejected");
    expect(result.detail).toContain("requires verification");
    expect(warnings[0]?.["fieldErrors"]).toEqual([
      { path: "login", code: "BASE_TYPE_INVALID" },
    ]);
    expect(JSON.stringify(warnings)).not.toContain("hunter2");
    expect(JSON.stringify(warnings)).not.toContain("someone@example.com");
  });

  it("drops a pending captcha on clear so a cancelled sign-in cannot be replayed", async () => {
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
    const credentials = {
      mode: "user",
      username: "someone@example.com",
      password: "hunter2",
    };

    const started = await manager.start(ACCOUNT_ID, credentials);
    expect(started.state).toBe("captcha_required");

    manager.clear(ACCOUNT_ID);
    const afterCancel = await manager.verify(ACCOUNT_ID, credentials, {
      captcha: "solved-token",
    });
    expect(afterCancel.state).toBe("error");
    expect(afterCancel.detail).toMatch(/no Discord login is in progress/i);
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

  it("explains the password fallback when Discord rejects remote auth", async () => {
    const pair = sodium.crypto_box_keypair();
    const keypair = { publicKey: pair.publicKey, privateKey: pair.privateKey };
    const { fetchImpl } = fakeFetch([
      {
        match: "/users/@me/remote-auth",
        reply: {
          status: 401,
          json: { message: "401: Unauthorized", code: 0 },
        },
      },
    ]);
    const warnings: Array<Record<string, unknown>> = [];
    const logger: LoggerLike = {
      ...silentLogger,
      warn: (context) => {
        warnings.push(context as Record<string, unknown>);
      },
    };
    const manager = new DiscordQrLoginManager({
      logger,
      fetchImpl,
      createKeypair: async () => keypair,
    });

    const started = await manager.start(ACCOUNT_ID);

    expect(started).toEqual({
      state: "error",
      detail: "Discord refused QR sign-in — sign in with email and password instead",
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.["status"]).toBe(401);
    expect(String(warnings[0]?.["body"])).toContain("401: Unauthorized");

    // The same explicit reason reaches the mobile client over HTTP.
    const app = buildServer(testConfig(), { discordQr: manager });
    try {
      const response = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/login/qr`,
        headers: { "x-bridge-token": "test-bridge-token" },
        payload: { source: "discord" },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        state: "error",
        detail: "Discord refused QR sign-in — sign in with email and password instead",
      });
    } finally {
      await app.close();
    }
  });

  it("truncates a huge rejection body in the log", async () => {
    const pair = sodium.crypto_box_keypair();
    const keypair = { publicKey: pair.publicKey, privateKey: pair.privateKey };
    const { fetchImpl } = fakeFetch([
      {
        match: "/users/@me/remote-auth",
        reply: { status: 401, json: { message: "x".repeat(500) } },
      },
    ]);
    const warnings: Array<Record<string, unknown>> = [];
    const logger: LoggerLike = {
      ...silentLogger,
      warn: (context) => {
        warnings.push(context as Record<string, unknown>);
      },
    };
    const manager = new DiscordQrLoginManager({
      logger,
      fetchImpl,
      createKeypair: async () => keypair,
    });

    await manager.start(ACCOUNT_ID);
    expect(String(warnings[0]?.["body"]).length).toBeLessThanOrEqual(201);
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
