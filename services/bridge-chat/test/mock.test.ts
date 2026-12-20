import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pollUuid } from "../src/polls.js";
import { buildServer } from "../src/server.js";
import type { EventEnvelope, Source } from "../src/types.js";
import {
  startEventCollector,
  startRedirector,
  testConfig,
  waitFor,
  type EventCollector,
} from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
const ACCOUNT_IDS: Record<Source, string> = {
  telegram: "2f1c0000-0000-4000-8000-000000000101",
  discord: "2f1c0000-0000-4000-8000-000000000102",
  slack: "2f1c0000-0000-4000-8000-000000000103",
  matrix: "2f1c0000-0000-4000-8000-000000000104",
};

const SOURCES: Source[] = ["telegram", "discord", "slack", "matrix"];

let app: ReturnType<typeof buildServer>;
let collector: EventCollector;

beforeAll(async () => {
  app = buildServer(testConfig());
  collector = await startEventCollector();
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

function authHeaders(): Record<string, string> {
  return { "x-bridge-token": TOKEN };
}

function events(
  accountId: string,
  source: Source,
  type: EventEnvelope["type"],
): EventEnvelope[] {
  return collector.events.filter(
    (event) =>
      event.account_id === accountId &&
      event.source === source &&
      event.type === type,
  );
}

describe("bridge-chat auth and validation", () => {
  it("serves health without a token", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      service: "bridge-chat",
      mock: true,
    });
  });

  it("rejects account routes without or with a wrong token", async () => {
    const missing = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_IDS.telegram}/status`,
    });
    expect(missing.statusCode).toBe(401);
    expect(missing.json().error.code).toBe("unauthorized");

    const wrong = await app.inject({
      method: "GET",
      url: `/accounts/${ACCOUNT_IDS.telegram}/status`,
      headers: { "x-bridge-token": "wrong" },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it("rejects a non-UUID account id", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/accounts/not-a-uuid/status",
      headers: authHeaders(),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("rejects malformed start bodies", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.telegram}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        event_url: "not-a-url",
        internal_base_url: "also-not-a-url",
        credentials: {},
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("fails closed when the configured token is empty", async () => {
    const emptyApp = buildServer(testConfig({ bridgeToken: "" }));
    try {
      const response = await emptyApp.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_IDS.telegram}/status`,
        headers: { "x-bridge-token": "" },
      });
      expect(response.statusCode).toBe(401);
    } finally {
      await emptyApp.close();
    }
  });

  it("rejects overlong credential blobs before adapters see them", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.telegram}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        event_url: collector.url,
        internal_base_url: collector.url,
        credentials: { bot_token: "x".repeat(5_000) },
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("reports disconnected for an unknown account", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/accounts/2f1c0000-0000-4000-8000-000000000999/status",
      headers: authHeaders(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      state: "disconnected",
      connected: false,
      source: null,
    });
  });
});

describe.each(SOURCES)("mock %s adapter through the full HTTP surface", (source) => {
  const accountId = ACCOUNT_IDS[source];

  it("rejects a start without the owner user_id", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.telegram}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        event_url: collector.url,
        internal_base_url: collector.url,
        credentials: {},
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("starts, reports capabilities, and emits an authenticated envelope", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/start`,
      headers: authHeaders(),
      payload: {
        source,
        event_url: collector.url,
        internal_base_url: collector.url,
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      account_id: accountId,
      source,
      state: "connected",
      connected: true,
      capabilities: expect.objectContaining({ text: true, media: true }),
    });

    await waitFor(
      () =>
        events(accountId, source, "connection").length > 0 &&
        events(accountId, source, "message").length > 0,
    );
    const messageEvent = collector.events.find(
      (event) => event.account_id === accountId && event.type === "message",
    );
    expect(messageEvent).toMatchObject({
      type: "message",
      user_id: USER_ID,
      account_id: accountId,
      source,
      event_id: expect.any(String),
      timestamp: expect.any(String),
    });
    expect(
      collector.received.find((item) => item.envelope.account_id === accountId)
        ?.token,
    ).toBe(TOKEN);
  });

  it("sends text and returns a deterministic remote id", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/send`,
      headers: authHeaders(),
      payload: { remote_id: `mock-${source}-chat`, kind: "text", text: "hello" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().remote_message_id).toMatch(
      new RegExp(`^mock-${source}-out-\\d+$`),
    );

    await waitFor(() =>
      events(accountId, source, "message").some(
        (event) =>
          event.data.message.direction === "outgoing" &&
          event.data.message.text === "hello",
      ),
    );
  });

  it("creates, votes on, and closes a poll", async () => {
    const send = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/send`,
      headers: authHeaders(),
      payload: {
        remote_id: `mock-${source}-chat`,
        kind: "poll",
        poll: {
          id: `poll-${source}`,
          question: "Lunch?",
          options: ["Pizza", "Soup"],
          multiple: false,
          anonymous: true,
        },
      },
    });
    expect(send.statusCode).toBe(200);
    const messageId = send.json().remote_message_id as string;

    await waitFor(() =>
      events(accountId, source, "poll").some(
        (event) => event.data.poll.id === pollUuid(`poll-${source}`),
      ),
    );
    const created = events(accountId, source, "poll").find(
      (event) => event.data.poll.id === pollUuid(`poll-${source}`),
    );
    expect(created?.data.poll.native).toBe(
      source === "telegram" || source === "discord" || source === "matrix",
    );

    const vote = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/vote`,
      headers: authHeaders(),
      payload: { remote_id: `mock-${source}-chat`, message_remote_id: messageId, option_ids: ["opt-1"] },
    });
    expect(vote.statusCode).toBe(200);

    await waitFor(() =>
      events(accountId, source, "poll_update").some(
        (event) =>
          event.data.message_remote_id === messageId &&
          event.data.poll.totals.some(
            (total) => total.option_id === "opt-1" && total.count === 1,
          ),
      ),
    );

    const close = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/poll/close`,
      headers: authHeaders(),
      payload: { remote_id: `mock-${source}-chat`, message_remote_id: messageId },
    });
    expect(close.statusCode).toBe(200);
    await waitFor(() =>
      events(accountId, source, "poll_update").some(
        (event) =>
          event.data.message_remote_id === messageId && event.data.poll.closed,
      ),
    );
  });

  it("sends voice media with duration, waveform, and view-once flags", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/send`,
      headers: authHeaders(),
      payload: {
        remote_id: `mock-${source}-chat`,
        kind: "voice",
        text: "voice note",
        view_once: true,
        media: {
          id: "media-voice-1",
          kind: "voice",
          mime_type: "audio/ogg",
          file_name: "voice.ogg",
          duration_ms: 4_200,
          waveform: [0, 40, 100, 20],
        },
      },
    });
    expect(response.statusCode).toBe(200);
    await waitFor(() =>
      events(accountId, source, "message").some(
        (event) =>
          event.data.message.media?.id === "media-voice-1" &&
          event.data.message.kind === "voice",
      ),
    );
    const event = events(accountId, source, "message").find(
      (item) => item.data.message.media?.id === "media-voice-1",
    );
    expect(event?.data.message).toMatchObject({
      voice_duration_ms: 4_200,
      waveform: [0, 40, 100, 20],
      view_once: true,
      ephemeral: false,
    });
    expect(event?.data.message.media).toMatchObject({
      duration_ms: 4_200,
      kind: "voice",
    });
  });

  it("emits edit, delete, reaction, typing, and receipt events", async () => {
    const messageId = `mock-${source}-out-1`;
    const routes: Array<[string, Record<string, unknown>]> = [
      ["edit", { remote_id: `mock-${source}-chat`, message_remote_id: messageId, text: "edited" }],
      ["delete", { remote_id: `mock-${source}-chat`, message_remote_id: messageId }],
      ["react", { remote_id: `mock-${source}-chat`, message_remote_id: messageId, emoji: "👍" }],
      ["typing", { remote_id: `mock-${source}-chat`, is_typing: true }],
      ["read", { remote_id: `mock-${source}-chat`, message_remote_ids: [messageId] }],
      ["leave", { remote_id: `mock-${source}-chat` }],
    ];
    for (const [route, payload] of routes) {
      const response = await app.inject({
        method: "POST",
        url: `/accounts/${accountId}/${route}`,
        headers: authHeaders(),
        payload,
      });
      expect(response.statusCode, route).toBe(200);
    }

    await waitFor(
      () =>
        events(accountId, source, "message_update").length > 0 &&
        events(accountId, source, "message_delete").length > 0 &&
        events(accountId, source, "reaction").length > 0 &&
        events(accountId, source, "typing").length > 0 &&
        events(accountId, source, "receipt").length > 0,
    );
    expect(
      events(accountId, source, "reaction")[0]?.data.emoji,
    ).toBe("👍");
    expect(
      events(accountId, source, "message_delete")[0]?.data.message_remote_id,
    ).toBe(messageId);
  });

  it("stops and logs out cleanly", async () => {
    const stop = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/stop`,
      headers: authHeaders(),
      payload: {},
    });
    expect(stop.statusCode).toBe(200);
    expect(stop.json()).toMatchObject({ state: "disconnected", connected: false });

    const logout = await app.inject({
      method: "POST",
      url: `/accounts/${accountId}/logout`,
      headers: authHeaders(),
      payload: {},
    });
    expect(logout.statusCode).toBe(200);

    const status = await app.inject({
      method: "GET",
      url: `/accounts/${accountId}/status`,
      headers: authHeaders(),
    });
    expect(status.json()).toMatchObject({ state: "disconnected", source: null });
  });
});

describe("source capability honesty", () => {
  it("does not advertise Slack native polls or Telegram read receipts", async () => {
    const slack = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.slack}/start`,
      headers: authHeaders(),
      payload: {
        source: "slack",
        event_url: collector.url,
        internal_base_url: collector.url,
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(slack.json().capabilities).toMatchObject({
      native_polls: false,
      local_polls: true,
      typing: false,
    });
    await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.slack}/stop`,
      headers: authHeaders(),
      payload: {},
    });

    const telegram = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.telegram}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        event_url: collector.url,
        internal_base_url: collector.url,
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(telegram.json().capabilities).toMatchObject({
      read_receipts: false,
      native_polls: true,
    });
    await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_IDS.telegram}/stop`,
      headers: authHeaders(),
      payload: {},
    });
  });
});


describe("SSRF and token exfiltration hardening", () => {
  const SSRF_ACCOUNT = "2f1c0000-0000-4000-8000-000000000301";
  const SINK_ACCOUNT = "2f1c0000-0000-4000-8000-000000000302";
  const TOKEN_ACCOUNT = "2f1c0000-0000-4000-8000-000000000303";
  const ACCOUNT_TOKEN = "acct-token-0123456789abcdef";

  it("rejects an external event_url before creating a session or delivering events", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${SSRF_ACCOUNT}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        event_url: "https://example.com/steal-events",
        internal_base_url: collector.url,
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toMatch(/allowed server origin/);

    await new Promise((resolve) => setTimeout(resolve, 75));
    expect(collector.events.filter((event) => event.account_id === SSRF_ACCOUNT)).toHaveLength(0);
  });

  it("rejects an external internal_base_url", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${SSRF_ACCOUNT}/start`,
      headers: authHeaders(),
      payload: {
        source: "telegram",
        event_url: collector.url,
        internal_base_url: "http://169.254.169.254",
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toMatch(/allowed server origin/);
  });

  it("cannot redirect a running account's event sink to another origin", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/accounts/${SINK_ACCOUNT}/start`,
      headers: authHeaders(),
      payload: {
        source: "discord",
        event_url: collector.url,
        internal_base_url: collector.url,
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(start.statusCode).toBe(200);

    const hijack = await app.inject({
      method: "POST",
      url: `/accounts/${SINK_ACCOUNT}/start`,
      headers: authHeaders(),
      payload: {
        source: "discord",
        event_url: "https://attacker.invalid/events",
        internal_base_url: collector.url,
        user_id: USER_ID,
        credentials: {},
      },
    });
    expect(hijack.statusCode).toBe(400);
    expect(hijack.json().error.message).toMatch(/allowed server origin/);

    const status = await app.inject({
      method: "GET",
      url: `/accounts/${SINK_ACCOUNT}/status`,
      headers: authHeaders(),
    });
    expect(status.json()).toMatchObject({ state: "connected", source: "discord" });

    await app.inject({
      method: "POST",
      url: `/accounts/${SINK_ACCOUNT}/logout`,
      headers: authHeaders(),
      payload: {},
    });
  });

  it("does not follow an event redirect to another origin", async () => {
    const external = await startEventCollector();
    const redirector = await startRedirector(external.url);
    try {
      const start = await app.inject({
        method: "POST",
        url: `/accounts/${SSRF_ACCOUNT}/start`,
        headers: authHeaders(),
        payload: {
          source: "telegram",
          event_url: redirector.url,
          internal_base_url: collector.url,
          user_id: USER_ID,
          credentials: {},
        },
      });
      expect(start.statusCode).toBe(200);
      await waitFor(() => redirector.requests > 0);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(external.events).toHaveLength(0);
    } finally {
      await app.inject({
        method: "POST",
        url: `/accounts/${SSRF_ACCOUNT}/logout`,
        headers: authHeaders(),
        payload: {},
      });
      await redirector.close();
      await external.close();
    }
  });

  it("uses and accepts a per-account token without weakening the shared token", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/accounts/${TOKEN_ACCOUNT}/start`,
      headers: authHeaders(),
      payload: {
        source: "matrix",
        event_url: collector.url,
        internal_base_url: collector.url,
        user_id: USER_ID,
        account_token: ACCOUNT_TOKEN,
        credentials: {},
      },
    });
    expect(start.statusCode).toBe(200);

    const withAccountToken = await app.inject({
      method: "GET",
      url: `/accounts/${TOKEN_ACCOUNT}/status`,
      headers: { "x-bridge-token": ACCOUNT_TOKEN },
    });
    expect(withAccountToken.statusCode).toBe(200);
    expect(withAccountToken.json()).toMatchObject({ source: "matrix", connected: true });

    const withSharedToken = await app.inject({
      method: "GET",
      url: `/accounts/${TOKEN_ACCOUNT}/status`,
      headers: authHeaders(),
    });
    expect(withSharedToken.statusCode).toBe(200);

    const wrongAccountToken = await app.inject({
      method: "GET",
      url: `/accounts/${TOKEN_ACCOUNT}/status`,
      headers: { "x-bridge-token": "acct-token-not-this-account" },
    });
    expect(wrongAccountToken.statusCode).toBe(401);

    const otherAccount = await app.inject({
      method: "GET",
      url: `/accounts/${SINK_ACCOUNT}/status`,
      headers: { "x-bridge-token": ACCOUNT_TOKEN },
    });
    expect(otherAccount.statusCode).toBe(401);

    await waitFor(() =>
      collector.received.some(
        (item) => item.envelope.account_id === TOKEN_ACCOUNT && item.token === ACCOUNT_TOKEN,
      ),
    );

    const logout = await app.inject({
      method: "POST",
      url: `/accounts/${TOKEN_ACCOUNT}/logout`,
      headers: { "x-bridge-token": ACCOUNT_TOKEN },
      payload: {},
    });
    expect(logout.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: "GET",
      url: `/accounts/${TOKEN_ACCOUNT}/status`,
      headers: { "x-bridge-token": ACCOUNT_TOKEN },
    });
    expect(afterLogout.statusCode).toBe(401);
  });
});
