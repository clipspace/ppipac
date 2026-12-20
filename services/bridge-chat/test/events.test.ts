import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";
import {
  EventDispatcher,
  createEventEnvelope,
  validateEventEnvelope,
  type LoggerLike,
} from "../src/events.js";
import type { EventEnvelope } from "../src/types.js";

const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
const ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000101";
const EVENT_ID = "2f1c0000-0000-4000-8000-000000000201";

function messageEnvelope(overrides: Partial<Record<string, unknown>> = {}): EventEnvelope {
  const message = {
    remote_id: "m1",
    sender_remote_id: "u1",
    sender_name: "Alice",
    timestamp: "2026-01-01T00:00:00.000Z",
    direction: "incoming",
    kind: "text",
    text: "hello",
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
    ...overrides,
  };
  return {
    type: "message",
    user_id: USER_ID,
    account_id: ACCOUNT_ID,
    source: "telegram",
    event_id: EVENT_ID,
    timestamp: "2026-01-01T00:00:00.000Z",
    data: {
      chat: { remote_id: "c1", title: "Alice", kind: "direct" },
      message,
    },
  } as EventEnvelope;
}

describe("event envelope validation", () => {
  it("accepts a well-formed message", () => {
    expect(validateEventEnvelope(messageEnvelope())).toBeNull();
  });

  it("rejects invalid account, user, event ids, and source", () => {
    expect(
      validateEventEnvelope({ ...messageEnvelope(), user_id: "not-a-uuid" } as EventEnvelope),
    ).toMatch(/user_id/);
    expect(
      validateEventEnvelope({ ...messageEnvelope(), account_id: "nope" } as EventEnvelope),
    ).toMatch(/account_id/);
    expect(
      validateEventEnvelope({ ...messageEnvelope(), event_id: "nope" } as EventEnvelope),
    ).toMatch(/event_id/);
    expect(
      validateEventEnvelope({ ...messageEnvelope(), source: "irc" } as unknown as EventEnvelope),
    ).toMatch(/source/);
  });

  it("rejects future timestamps and oversized text", () => {
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(validateEventEnvelope({ ...messageEnvelope(), timestamp: future } as EventEnvelope)).toMatch(
      /future/,
    );
    expect(
      validateEventEnvelope(messageEnvelope({ text: "x".repeat(65_537) })),
    ).toMatch(/message.text/);
  });

  it("rejects malformed media refs and mentions", () => {
    expect(
      validateEventEnvelope(
        messageEnvelope({
          media: { id: "m", kind: "executable", mime_type: "x", file_name: null, size_bytes: 1 },
        }),
      ),
    ).toMatch(/media.kind/);
    expect(
      validateEventEnvelope(messageEnvelope({ media: { id: "", kind: "image" } })),
    ).toMatch(/media.id/);
    expect(
      validateEventEnvelope(
        messageEnvelope({
          mentions: Array.from({ length: 101 }, (_, index) => ({ id: `u${index}` })),
        }),
      ),
    ).toMatch(/mentions/);
  });

  it("rejects malformed polls", () => {
    expect(
      validateEventEnvelope(
        messageEnvelope({
          kind: "poll",
          poll: {
            id: "p",
            question: "Q",
            options: [{ id: "a", text: "A" }],
            multiple: false,
            anonymous: true,
            expires_at: null,
            closed: false,
            native: true,
            votes: [],
            totals: [],
          },
        }),
      ),
    ).toMatch(/2-10/);
  });

  it("rejects oversized envelopes with the configured byte cap", () => {
    expect(validateEventEnvelope(messageEnvelope(), 64)).toMatch(/too large/);
  });
});

const silentLogger: LoggerLike = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function validEnvelope(): EventEnvelope {
  return createEventEnvelope({
    userId: USER_ID,
    accountId: ACCOUNT_ID,
    source: "telegram",
    type: "message",
    data: messageEnvelope().data,
  });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("timed out waiting for condition");
}

describe("EventDispatcher delivery", () => {
  it("defaults event concurrency to 1", () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).eventConcurrency).toBe(1);
  });

  it("delivers events one at a time by default", async () => {
    const resolvers: Array<() => void> = [];
    const started: string[] = [];
    let active = 0;
    let maxActive = 0;
    const dispatcher = new EventDispatcher({
      token: "t",
      retryAttempts: 0,
      logger: silentLogger,
      fetchImpl: (async (_url, init) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const body = JSON.parse(String(init?.body)) as { event_id: string };
        started.push(body.event_id);
        await new Promise<void>((resolve) => resolvers.push(resolve));
        active -= 1;
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    dispatcher.enqueue("http://127.0.0.1:1/events", validEnvelope());
    dispatcher.enqueue("http://127.0.0.1:1/events", validEnvelope());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toHaveLength(1);
    expect(maxActive).toBe(1);
    resolvers.shift()?.();
    await waitFor(() => started.length === 2);
    expect(maxActive).toBe(1);
    resolvers.shift()?.();
    await waitFor(() => dispatcher.size === 0);
    dispatcher.close();
  });

  it("retries a 425 Too Early response and succeeds", async () => {
    const statuses = [425, 200];
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: "t",
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      maxRetryDelayMs: 5,
      logger: silentLogger,
      fetchImpl: (async () => {
        const status = statuses[calls] ?? 500;
        calls += 1;
        return new Response(
          status === 200
            ? "{}"
            : JSON.stringify({
                error: { code: "too_early", message: "message row not ready" },
              }),
          { status },
        );
      }) as typeof fetch,
    });
    dispatcher.enqueue("http://127.0.0.1:1/events", validEnvelope());
    await waitFor(() => calls === 2 && dispatcher.size === 0);
    expect(calls).toBe(2);
    dispatcher.close();
  });

  it("drops a 409 and logs the server's error code and message", async () => {
    const warnings: Array<{ obj: Record<string, unknown>; message?: string }> =
      [];
    const logger: LoggerLike = {
      debug: () => undefined,
      info: () => undefined,
      warn: (obj, message) => {
        warnings.push({ obj, message });
      },
      error: () => undefined,
    };
    let calls = 0;
    const dispatcher = new EventDispatcher({
      token: "t",
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      maxRetryDelayMs: 5,
      logger,
      fetchImpl: (async () => {
        calls += 1;
        return new Response(
          JSON.stringify({
            error: {
              code: "chat_not_found",
              message: "chat row does not exist",
            },
          }),
          { status: 409 },
        );
      }) as typeof fetch,
    });
    dispatcher.enqueue("http://127.0.0.1:1/events", validEnvelope());
    await waitFor(() =>
      warnings.some(
        (entry) => entry.message === "event rejected by server; dropping",
      ),
    );
    expect(calls).toBe(1);
    const drop = warnings.find(
      (entry) => entry.message === "event rejected by server; dropping",
    );
    expect(drop?.obj).toMatchObject({
      status: 409,
      errorCode: "chat_not_found",
      reason: "chat row does not exist",
    });
    dispatcher.close();
  });
});
