import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { EventDispatcher, createEventEnvelope, type LoggerLike } from "../src/events.js";
import { safeErrorMessage } from "../src/errors.js";
import { HttpServerClient } from "../src/server-client.js";
import { buildServer } from "../src/server.js";
import {
  assertAllowedBridgeUrl,
  isAllowedBridgeUrl,
} from "../src/urls.js";
import type { BridgeEventDataMap, EventEnvelope } from "../src/types.js";
import { startEventCollector, testConfig, waitFor } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000040";
const ATTACKER_URL = "http://198.51.100.7:8080/events";

const logger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

describe("URL allowlist", () => {
  it("allows loopback and configured origins only", () => {
    expect(isAllowedBridgeUrl("http://127.0.0.1:3000/events", [])).toBe(true);
    expect(isAllowedBridgeUrl("http://localhost:8080", [])).toBe(true);
    expect(isAllowedBridgeUrl("http://[::1]:8080", [])).toBe(true);
    expect(isAllowedBridgeUrl(ATTACKER_URL, [])).toBe(false);
    expect(
      isAllowedBridgeUrl(ATTACKER_URL, ["http://198.51.100.7:8080"]),
    ).toBe(true);
    expect(isAllowedBridgeUrl("ftp://127.0.0.1/", [])).toBe(false);
    expect(
      isAllowedBridgeUrl("http://user:pass@127.0.0.1:3000/", []),
    ).toBe(false);
    expect(() =>
      assertAllowedBridgeUrl(ATTACKER_URL, "event_url", []),
    ).toThrow(/configured ppipac server or loopback/);
  });

  it("refuses to enqueue events for an external sink", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const dispatcher = new EventDispatcher({
      token: "secret-token",
      retryAttempts: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      logger,
    });
    const envelope = createEventEnvelope(
      USER_ID,
      "connection",
      { state: "connected" },
      "event-1",
    );
    expect(dispatcher.enqueue(ATTACKER_URL, envelope)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(fetchImpl).not.toHaveBeenCalled();
    dispatcher.close();
  });

  it("never sends the bridge token to a non-allowlisted host", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const client = new HttpServerClient({
      token: "secret-token",
      allowedOrigins: [],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(client.getCreds("http://203.0.113.9", USER_ID)).rejects.toThrow(
      /non-allowlisted URL/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("token and redirect handling", () => {
  it("disables redirects and never logs the token or event payload", async () => {
    const seen: { init?: RequestInit } = {};
    const logged: string[] = [];
    const captureLogger: LoggerLike = {
      debug: (obj) => logged.push(JSON.stringify(obj)),
      info: (obj) => logged.push(JSON.stringify(obj)),
      warn: (obj) => logged.push(JSON.stringify(obj)),
      error: (obj) => logged.push(JSON.stringify(obj)),
    };
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      seen.init = init;
      return new Response("{}", { status: 200 });
    });
    const dispatcher = new EventDispatcher({
      token: "secret-token-value",
      retryAttempts: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      logger: captureLogger,
    });

    const envelope = createEventEnvelope(USER_ID, "message", {
      chat: { remote_id: "15551234567@s.whatsapp.net", title: "Ada", kind: "direct" },
      message: {
        remote_id: "BAE5-secret",
        sender_remote_id: "15551234567@s.whatsapp.net",
        sender_name: "Ada",
        timestamp: "2026-12-02T18:00:00.000Z",
        direction: "incoming",
        kind: "text",
        text: "private message body",
        view_once: false,
      },
      raw_metadata: { source: "test" },
    });

    expect(dispatcher.enqueue("http://127.0.0.1:1/events", envelope)).toBe(true);
    await waitFor(() => fetchImpl.mock.calls.length > 0);

    // A redirect would follow the bearer token to another host.
    expect(seen.init?.redirect).toBe("error");
    expect(JSON.stringify(seen.init?.headers)).toContain(
      "Bearer secret-token-value",
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    dispatcher.close();

    const logs = logged.join("\n");
    expect(logs).not.toContain("secret-token-value");
    expect(logs).not.toContain("private message body");
    expect(logs).not.toContain("15551234567@s.whatsapp.net");
  });

  it("redacts URLs and caps length in logged error messages", () => {
    const withUrl = new Error(
      "failed to download media from https://mmg.whatsapp.net/v/abc123?hash=secret-token",
    );
    const logged = safeErrorMessage(withUrl);
    expect(logged).not.toContain("mmg.whatsapp.net");
    expect(logged).not.toContain("secret-token");
    expect(logged).toContain("[url-redacted]");

    expect(safeErrorMessage(new Error("x".repeat(5_000))).length).toBeLessThanOrEqual(
      500,
    );
    expect(safeErrorMessage("not an error")).toBe("unknown error");
  });
});

let app: ReturnType<typeof buildServer>;
let collector: Awaited<ReturnType<typeof startEventCollector>>;

beforeAll(async () => {
  app = buildServer(testConfig());
  collector = await startEventCollector();
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

function isType<T extends keyof BridgeEventDataMap>(
  event: EventEnvelope,
  type: T,
): event is EventEnvelope<T> {
  return event.type === type;
}

describe("start URL validation", () => {
  it("rejects an external event sink without starting a session", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        event_url: ATTACKER_URL,
        internal_base_url: collector.url,
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
    expect(collector.events).toHaveLength(0);
  });

  it("rejects an external server base URL", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        event_url: collector.url,
        internal_base_url: "http://203.0.113.9:3000",
      },
    });
    expect(response.statusCode).toBe(400);
    expect(collector.events).toHaveLength(0);
  });

  it("cannot redirect an active session to an external sink", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: collector.url, internal_base_url: collector.url },
    });
    expect(start.statusCode).toBe(200);
    await waitFor(() =>
      collector.events.some(
        (event) => isType(event, "connection") && event.data.state === "connected",
      ),
    );

    const redirect = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        event_url: ATTACKER_URL,
        internal_base_url: collector.url,
      },
    });
    expect(redirect.statusCode).toBe(400);

    const send = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: "still private",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
      },
    });
    expect(send.statusCode).toBe(200);
    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "message") &&
          event.data.message.text === "still private",
      ),
    );

    await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
  });
});
