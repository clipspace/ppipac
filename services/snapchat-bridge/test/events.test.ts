import { describe, expect, it } from "vitest";

import {
  EventDispatcher,
  createEventEnvelope,
  snapchatMessageEventId,
  validateEnvelope,
} from "../src/events.js";
import type { EventEnvelope } from "../src/types.js";
import { ACCOUNT_ID, TOKEN, USER_ID, testLogger } from "./helpers.js";

function messageEnvelope(overrides: Partial<EventEnvelope> = {}): EventEnvelope {
  return {
    type: "message",
    user_id: USER_ID,
    account_id: ACCOUNT_ID,
    source: "snapchat",
    event_id: snapchatMessageEventId(ACCOUNT_ID, "conv-1", "100"),
    timestamp: new Date().toISOString(),
    data: {
      chat: { remote_id: "conv-1", title: "Alice", kind: "direct" },
      message: {
        remote_id: "100",
        sender_remote_id: "friend-1",
        sender_name: "Alice",
        timestamp: new Date().toISOString(),
        direction: "incoming",
        kind: "text",
        text: "hi",
        media: null,
        reply_to_remote_id: null,
        thread_id: null,
        mentions: [],
        poll: null,
        status: null,
        historical: false,
        voice_duration_ms: null,
        waveform: null,
        view_once: false,
        ephemeral: false,
        expires_at: null,
      },
    },
    ...overrides,
  };
}

describe("event envelopes", () => {
  it("builds deterministic, server-valid snapchat message event ids", () => {
    const first = snapchatMessageEventId(ACCOUNT_ID, "conv-1", "100");
    const second = snapchatMessageEventId(ACCOUNT_ID, "conv-1", "100");
    const other = snapchatMessageEventId(ACCOUNT_ID, "conv-1", "101");
    expect(first).toBe(second);
    expect(first).not.toBe(other);
    expect(first).toMatch(/^[A-Za-z0-9._:-]{8,200}$/);
    expect(first.startsWith(`snapchat:${ACCOUNT_ID}:msg:`)).toBe(true);
  });

  it("creates envelopes with snapchat source and user/account ids", () => {
    const envelope = createEventEnvelope({
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      source: "snapchat",
      type: "connection",
      data: { state: "connected" },
      eventId: "snapchat:event:1234",
      timestamp: "2026-01-01T00:00:00.000Z",
    });
    expect(envelope).toEqual({
      type: "connection",
      user_id: USER_ID,
      account_id: ACCOUNT_ID,
      source: "snapchat",
      event_id: "snapchat:event:1234",
      timestamp: "2026-01-01T00:00:00.000Z",
      data: { state: "connected" },
    });
  });

  it("rejects envelopes with wrong source, invalid event id, or missing message fields", () => {
    expect(validateEnvelope(messageEnvelope(), 1_000_000)).toBeNull();
    expect(
      validateEnvelope(messageEnvelope({ event_id: "bad id!" }), 1_000_000),
    ).not.toBeNull();
    expect(
      validateEnvelope(
        messageEnvelope({ source: "whatsapp" as unknown as "snapchat" }),
        1_000_000,
      ),
    ).not.toBeNull();
    expect(
      validateEnvelope(
        messageEnvelope({
          data: {
            chat: { remote_id: "conv-1", title: "Alice", kind: "direct" },
            message: {
              ...messageEnvelope().data.message,
              remote_id: "",
            },
          } as never,
        }),
        1_000_000,
      ),
    ).not.toBeNull();
  });
});

describe("EventDispatcher", () => {
  it("posts events with x-bridge-token and bearer auth and preserves event_id on retries", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    let attempt = 0;
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      attempt += 1;
      calls.push({
        url: String(url),
        headers: init?.headers as Record<string, string>,
        body: String(init?.body),
      });
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: { code: "internal_error", message: "busy" } }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 2,
      retryBaseDelayMs: 5,
      maxRetryDelayMs: 10,
      fetchImpl,
      logger: testLogger(),
    });
    const envelope = messageEnvelope();
    expect(
      dispatcher.enqueue("http://127.0.0.1:9/internal/bridge/events", envelope),
    ).toBe(true);
    const deadline = Date.now() + 1_000;
    while (calls.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(calls).toHaveLength(2);
    expect(calls[0]?.headers["x-bridge-token"]).toBe(TOKEN);
    expect(calls[0]?.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.headers["content-type"]).toBe("application/json");
    expect(calls[0]?.body).toBe(calls[1]?.body);
    expect(JSON.parse(calls[1]?.body ?? "{}").event_id).toBe(envelope.event_id);
    dispatcher.close();
  });

  it("drops permanent 4xx rejections instead of retrying", async () => {
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      fetchImpl: (async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ error: { code: "bad_request", message: "bad envelope" } }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(1);
    dispatcher.close();
  });

  it("retries 425 Too Early and 429", async () => {
    let calls = 0;
    const statuses = [425, 429, 200];
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      maxRetryDelayMs: 2,
      fetchImpl: (async () => {
        const status = statuses[calls] ?? 200;
        calls += 1;
        return new Response("{}", { status });
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope());
    const deadline = Date.now() + 1_000;
    while (calls < 3 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(calls).toBe(3);
    dispatcher.close();
  });

  it("bounds the queue and rejects invalid envelopes before delivery", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 0,
      queueLimit: 1,
      fetchImpl: (async () => {
        calls += 1;
        await gate;
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    expect(dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope())).toBe(true);
    expect(dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope())).toBe(false);
    expect(
      dispatcher.enqueue(
        "http://127.0.0.1:9/events",
        messageEnvelope({ source: "whatsapp" as unknown as "snapchat" }),
      ),
    ).toBe(false);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(1);
    dispatcher.close();
  });

  it("keeps strict order when an older event is retrying (head-of-line blocking)", async () => {
    const bodies: string[] = [];
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 2,
      retryBaseDelayMs: 2,
      maxRetryDelayMs: 4,
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        calls += 1;
        const body = String(init?.body ?? "");
        if (calls === 1) {
          return new Response("{}", { status: 503 });
        }
        bodies.push(body);
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    const first = messageEnvelope({
      event_id: "snapchat:test:order-1",
      data: {
        ...messageEnvelope().data,
        message: {
          ...messageEnvelope().data.message,
          remote_id: "first",
        },
      },
    });
    const second = messageEnvelope({
      event_id: "snapchat:test:order-2",
      data: {
        ...messageEnvelope().data,
        message: {
          ...messageEnvelope().data.message,
          remote_id: "second",
        },
      },
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", first);
    dispatcher.enqueue("http://127.0.0.1:9/events", second);
    const deadline = Date.now() + 1_000;
    while (bodies.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toContain('"first"');
    expect(bodies[1]).toContain('"second"');
    dispatcher.close();
  });

  it("drain waits through retry backoff and flushes the event", async () => {
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 2,
      retryBaseDelayMs: 20,
      maxRetryDelayMs: 20,
      fetchImpl: (async () => {
        calls += 1;
        return new Response("{}", { status: calls === 1 ? 503 : 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope());
    await dispatcher.drain(300);
    expect(calls).toBe(2);
    expect(dispatcher.size).toBe(0);
    dispatcher.close();
  });

  it("evicts a queued message rather than a critical connection/receipt event when full", async () => {
    const delivered: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 0,
      queueLimit: 2,
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        if (first) {
          first = false;
          await gate;
        }
        delivered.push(String(init?.body ?? ""));
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope({ event_id: "snapchat:test:active-1" }));
    dispatcher.enqueue(
      "http://127.0.0.1:9/events",
      messageEnvelope({
        event_id: "snapchat:test:queued-2",
        data: {
          ...messageEnvelope().data,
          message: { ...messageEnvelope().data.message, remote_id: "queued" },
        },
      }),
    );
    const receiptAccepted = dispatcher.enqueue(
      "http://127.0.0.1:9/events",
      createEventEnvelope({
        userId: USER_ID,
        accountId: ACCOUNT_ID,
        source: "snapchat",
        type: "receipt",
        eventId: "snapchat:test:receipt-3",
        data: {
          chat_remote_id: "conv-1",
          message_remote_ids: ["remote-1"],
          status: "sent",
          timestamp: new Date().toISOString(),
        },
      }),
    );
    expect(receiptAccepted).toBe(true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(delivered).toHaveLength(2);
    expect(delivered.join("\n")).not.toContain('"queued"');
    expect(delivered.join("\n")).toContain('"receipt"');
    dispatcher.close();
  });

  it("uses the bounded critical reserve when no queued message can be evicted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 0,
      queueLimit: 1,
      fetchImpl: (async () => {
        if (first) {
          first = false;
          await gate;
        }
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope());
    const accepted = dispatcher.enqueue(
      "http://127.0.0.1:9/events",
      createEventEnvelope({
        userId: USER_ID,
        accountId: ACCOUNT_ID,
        source: "snapchat",
        type: "connection",
        eventId: "snapchat:test:conn-reserve",
        data: { state: "error" },
      }),
    );
    expect(accepted).toBe(true);
    release();
    await dispatcher.drain(200);
    dispatcher.close();
  });

  it("extends drain for pending critical receipt/connection events", async () => {
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 0,
      fetchImpl: (async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 80));
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue(
      "http://127.0.0.1:9/events",
      createEventEnvelope({
        userId: USER_ID,
        accountId: ACCOUNT_ID,
        source: "snapchat",
        type: "receipt",
        eventId: "snapchat:test:receipt-drain",
        data: {
          chat_remote_id: "conv-1",
          message_remote_ids: ["remote-1"],
          status: "sent",
          timestamp: new Date().toISOString(),
        },
      }),
    );
    // Base budget 20 ms would drop it; the critical budget keeps waiting.
    await dispatcher.drain(20, 500);
    expect(calls).toBe(1);
    expect(dispatcher.size).toBe(0);
    dispatcher.close();
  });

  it("validates receipt event envelopes", () => {
    const receipt = createEventEnvelope({
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      source: "snapchat",
      type: "receipt",
      eventId: "snapchat:test:receipt-1",
      data: {
        chat_remote_id: "conv-1",
        message_remote_ids: ["remote-1"],
        status: "sent",
        timestamp: new Date().toISOString(),
      },
    });
    expect(validateEnvelope(receipt, 1_000_000)).toBeNull();
    expect(
      validateEnvelope(
        createEventEnvelope({
          userId: USER_ID,
          accountId: ACCOUNT_ID,
          source: "snapchat",
          type: "receipt",
          eventId: "snapchat:test:receipt-2",
          data: {
            chat_remote_id: "conv-1",
            message_remote_ids: [],
            status: "sent",
            timestamp: new Date().toISOString(),
          },
        }),
        1_000_000,
      ),
    ).not.toBeNull();
  });

  it("drain waits for a queued event to finish before close", async () => {
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 0,
      fetchImpl: (async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope());
    await dispatcher.drain(100);
    expect(calls).toBe(1);
    expect(dispatcher.size).toBe(0);
    dispatcher.close();
  });

  it("close aborts in-flight delivery and drops pending events", async () => {
    let aborted = false;
    const dispatcher = new EventDispatcher({
      token: TOKEN,
      retryAttempts: 0,
      fetchImpl: ((_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        })) as typeof fetch,
      logger: testLogger(),
    });
    dispatcher.enqueue("http://127.0.0.1:9/events", messageEnvelope());
    await new Promise((resolve) => setTimeout(resolve, 10));
    dispatcher.close({ abortInFlight: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(aborted).toBe(true);
    expect(dispatcher.size).toBe(0);
  });
});
