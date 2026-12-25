import { describe, expect, it } from "vitest";

import { verifyBridgeToken } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { parseLoginBody, parseSendRequest, parseStartRequest } from "../src/validation.js";
import { BadRequestError } from "../src/errors.js";
import { ACCOUNT_ID, TOKEN, USER_ID, sampleCredentials, testConfig } from "./helpers.js";

describe("config", () => {
  it("uses snapchat defaults and scoped env vars", () => {
    const config = loadConfig({} as NodeJS.ProcessEnv);
    expect(config.port).toBe(18103);
    expect(config.bindAddr).toBe("127.0.0.1");
    expect(config.bridgeToken).toBe("");
    expect(config.maxMediaBytes).toBe(25 * 1024 * 1024);
    expect(config.allowLoopbackServerUrls).toBe(true);
    expect(config.snapchatPollIntervalMs).toBe(1_500);
    expect(config.snapchatSendMinIntervalMs).toBe(1_000);
  });

  it("uses server budget-compatible timeout defaults", () => {
    const config = loadConfig({} as NodeJS.ProcessEnv);
    expect(config.snapchatLaunchTimeoutMs + config.snapchatNavigationTimeoutMs + config.snapchatStartTimeoutMs).toBeLessThanOrEqual(25_000);
    expect(config.snapchatSentReceiptDelayMs).toBe(300);
    expect(config.snapchatSendCorrelationTimeoutMs).toBe(1_500);
    expect(config.snapchatMediaUploadRetries).toBe(2);
    expect(config.snapchatMaxConcurrentLogins).toBe(2);
  });

  it("prefers BRIDGE_TOKEN_SNAPCHAT over BRIDGE_TOKEN and BRIDGE_SNAPCHAT_PORT over PORT", () => {
    const config = loadConfig({
      BRIDGE_TOKEN_SNAPCHAT: "snap-token",
      BRIDGE_TOKEN: "shared-token",
      BRIDGE_SNAPCHAT_PORT: "19103",
      BRIDGE_PORT: "3100",
      PORT: "3000",
      BRIDGE_BIND_ADDR: "0.0.0.0",
      EVENT_URL: "http://127.0.0.1:8080/internal/bridge/events",
      INTERNAL_URL: "http://127.0.0.1:8080",
    } as NodeJS.ProcessEnv);
    expect(config.bridgeToken).toBe("snap-token");
    expect(config.port).toBe(19103);
    expect(config.bindAddr).toBe("0.0.0.0");
    expect(config.defaultEventUrl).toBe("http://127.0.0.1:8080/internal/bridge/events");
    expect(config.defaultInternalBaseUrl).toBe("http://127.0.0.1:8080");
  });

  it("falls back to BRIDGE_TOKEN and PORT", () => {
    const config = loadConfig({
      BRIDGE_TOKEN: "shared",
      PORT: "19400",
    } as NodeJS.ProcessEnv);
    expect(config.bridgeToken).toBe("shared");
    expect(config.port).toBe(19400);
  });

  it("rejects invalid ports and integer ranges", () => {
    expect(() => loadConfig({ PORT: "abc" } as NodeJS.ProcessEnv)).toThrow();
    expect(() =>
      loadConfig({ EVENT_RETRY_ATTEMPTS: "99" } as NodeJS.ProcessEnv),
    ).toThrow();
    expect(() =>
      loadConfig({ BRIDGE_ALLOW_LOOPBACK_SERVER_URLS: "maybe" } as NodeJS.ProcessEnv),
    ).toThrow();
  });
});

describe("bridge token auth", () => {
  it("compares tokens in constant time semantics and fails closed", () => {
    expect(verifyBridgeToken("abc", "abc")).toBe(true);
    expect(verifyBridgeToken("abc", "abd")).toBe(false);
    expect(verifyBridgeToken(undefined, "abc")).toBe(false);
    expect(verifyBridgeToken("", "")).toBe(false);
    expect(verifyBridgeToken("abc", "")).toBe(false);
  });
});

describe("request validation", () => {
  it("parses a start request with normalized credentials", () => {
    const request = parseStartRequest(
      {
        source: "snapchat",
        user_id: USER_ID,
        event_url: "http://127.0.0.1:9/events",
        internal_base_url: "http://127.0.0.1:9",
        credentials: sampleCredentials(),
        account_token: "per-account-token",
      },
      testConfig(),
    );
    expect(request.source).toBe("snapchat");
    expect(request.user_id).toBe(USER_ID);
    expect(request.account_token).toBe("per-account-token");
    expect(request.credentials.cookies).toHaveLength(2);
  });

  it("falls back to configured event/internal URLs", () => {
    const config = testConfig({
      defaultEventUrl: "http://127.0.0.1:8080/internal/bridge/events",
      defaultInternalBaseUrl: "http://127.0.0.1:8080?user_id=" + USER_ID,
    });
    const request = parseStartRequest(
      { source: "snapchat", credentials: sampleCredentials() },
      config,
    );
    expect(request.event_url).toBe("http://127.0.0.1:8080/internal/bridge/events");
    expect(request.internal_base_url).toBe("http://127.0.0.1:8080/?user_id=" + USER_ID);
    expect(request.user_id).toBe(USER_ID);
  });

  it("rejects wrong source, malformed URLs, and bad user ids", () => {
    const config = testConfig();
    expect(() =>
      parseStartRequest(
        {
          source: "whatsapp",
          user_id: USER_ID,
          event_url: "http://127.0.0.1:9/events",
          internal_base_url: "http://127.0.0.1:9",
          credentials: sampleCredentials(),
        },
        config,
      ),
    ).toThrow(BadRequestError);
    expect(() =>
      parseStartRequest(
        {
          source: "snapchat",
          user_id: USER_ID,
          event_url: "ftp://example.com",
          internal_base_url: "http://127.0.0.1:9",
          credentials: sampleCredentials(),
        },
        config,
      ),
    ).toThrow(BadRequestError);
    expect(() =>
      parseStartRequest(
        {
          source: "snapchat",
          user_id: "nope",
          event_url: "http://127.0.0.1:9/events",
          internal_base_url: "http://127.0.0.1:9",
          credentials: sampleCredentials(),
        },
        config,
      ),
    ).toThrow(BadRequestError);
  });

  it("parses login bodies with nested or top-level cookies", () => {
    const nested = parseLoginBody({
      source: "snapchat",
      credentials: { cookies: [{ name: "sc-a-nonce", value: "1" }] },
    });
    expect(nested.credentials["cookies"]).toBeDefined();
    const topLevel = parseLoginBody({
      cookies: [{ name: "sc-a-nonce", value: "1" }],
      user_agent: "UA",
    });
    expect(topLevel.credentials["user_agent"]).toBe("UA");

    const overridden = parseLoginBody({
      credentials: {
        cookies: [{ name: "sc-a-nonce", value: "stale" }],
        user_agent: "old",
      },
      cookies: [{ name: "sc-a-nonce", value: "fresh" }],
      user_agent: "new",
    });
    expect(overridden.credentials["user_agent"]).toBe("new");
    expect(overridden.credentials["cookies"]).toEqual([
      { name: "sc-a-nonce", value: "fresh" },
    ]);
    expect(() => parseLoginBody({ source: "telegram", credentials: {} })).toThrow(
      BadRequestError,
    );
  });

  it("validates send requests", () => {
    const text = parseSendRequest({
      remote_id: "conv-1",
      kind: "text",
      text: "hello",
      client_id: "client-1",
    });
    expect(text).toMatchObject({
      remote_id: "conv-1",
      kind: "text",
      text: "hello",
      client_id: "client-1",
      view_once: false,
    });
    expect(() =>
      parseSendRequest({ remote_id: "conv-1", kind: "text" }),
    ).toThrow(BadRequestError);
    expect(() =>
      parseSendRequest({ remote_id: "conv-1", kind: "nope" }),
    ).toThrow(BadRequestError);
    expect(() =>
      parseSendRequest({
        remote_id: "conv-1",
        kind: "text",
        text: "hi",
        thread_id: "t1",
      }),
    ).toThrow(BadRequestError);
    expect(() =>
      parseSendRequest({
        remote_id: "conv-1",
        kind: "image",
        media: { id: "m1" },
      }),
    ).not.toThrow();
  });
});

describe("account token authorization", () => {
  it("accepts shared tokens and per-account tokens", async () => {
    const { SnapchatSessionManager } = await import("../src/accounts/manager.js");
    const { FakeMediaClient } = await import("./helpers.js");
    const manager = new SnapchatSessionManager({
      config: testConfig(),
      logger: {
        debug() {},
        info() {},
        warn() {},
        error() {},
      },
      media: new FakeMediaClient(),
      driver: {
        async launch() {
          throw new Error("not used");
        },
      },
      sessionFactory: () => ({
        start: async () => {},
        stop: async () => {},
        logout: async () => {},
        status: () => {
          throw new Error("not used");
        },
        send: async () => ({ remote_message_id: "m", timestamp: new Date().toISOString() }),
        read: async () => {},
        typing: async () => {},
        searchDirectory: async () => [],
        resolveDirectChat: async () => ({ chat: { remote_id: "c", title: "C" }, created: false }),
      }),
    });
    expect(manager.authorize(ACCOUNT_ID, TOKEN)).toBe(true);
    expect(manager.authorize(ACCOUNT_ID, "wrong")).toBe(false);
    expect(manager.authorize(ACCOUNT_ID, undefined)).toBe(false);
  });
});
