import { describe, expect, it } from "vitest";

import {
  EventDispatcher,
  createEventEnvelope,
  type LoggerLike,
} from "../src/events.js";
import type { EventEnvelope } from "../src/types.js";
import { waitFor } from "./helpers.js";

const logger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

describe("event envelope", () => {
  it("keeps the supplied event id and timestamp", () => {
    const envelope = createEventEnvelope(
      "2f1c0000-0000-4000-8000-000000000001",
      "connection",
      { state: "connected" },
      "fixed-event-id",
      "2026-12-02T18:00:00.000Z",
    );

    expect(envelope).toEqual({
      type: "connection",
      user_id: "2f1c0000-0000-4000-8000-000000000001",
      account_id: null,
      source: "whatsapp",
      event_id: "fixed-event-id",
      timestamp: "2026-12-02T18:00:00.000Z",
      data: { state: "connected" },
    });
  });

  it("carries the beta routing fields the server validates", () => {
    // The server's BridgeEventEnvelope deserializes account_id/source; legacy
    // user-level WhatsApp events must be `account_id: null` plus
    // `source: "whatsapp"` (any other source is rejected as non-legacy).
    const envelope = createEventEnvelope(
      "2f1c0000-0000-4000-8000-000000000001",
      "status",
      {
        chat: { remote_id: "status@broadcast", title: "Status", kind: "unknown" },
        message: {
          remote_id: "status-message-1",
          sender_remote_id: "2f1c0000-0000-4000-8000-000000000001",
          sender_name: "Me",
          timestamp: "2026-12-02T18:00:00.000Z",
          direction: "incoming",
          kind: "text",
          view_once: false,
          text: "status body",
        },
      },
      "status-event-id",
    );

    expect(envelope.account_id).toBeNull();
    expect(envelope.source).toBe("whatsapp");
    // Server-side event_id rules: 8..200 chars of [A-Za-z0-9._:-].
    expect(envelope.event_id.length).toBeGreaterThanOrEqual(8);
    expect(envelope.event_id).toMatch(/^[A-Za-z0-9._:-]+$/);
    expect(new Date(envelope.timestamp).toISOString()).toBe(envelope.timestamp);
  });

  it("generates server-acceptable event ids by default", () => {
    const envelope = createEventEnvelope(
      "2f1c0000-0000-4000-8000-000000000001",
      "connection",
      { state: "connected" },
    );
    expect(envelope.event_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(envelope.event_id.length).toBeLessThanOrEqual(200);
  });
});

describe("event dispatcher", () => {
  it("retries transient failures with the same event_id", async () => {
    const seenIds: string[] = [];
    let attempts = 0;

    const fetchImpl = (async (
      _url: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      attempts += 1;
      const body = JSON.parse(String(init?.body)) as EventEnvelope;
      seenIds.push(body.event_id);
      if (attempts < 3) {
        return new Response("temporarily unavailable", { status: 503 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const dispatcher = new EventDispatcher({
      token: "test-token",
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      maxRetryDelayMs: 5,
      requestTimeoutMs: 1_000,
      fetchImpl,
      logger,
    });

    const envelope = createEventEnvelope(
      "2f1c0000-0000-4000-8000-000000000001",
      "qr",
      { qr: "qr-payload", expires_at: "2026-12-02T18:01:00.000Z" },
      "stable-event-id",
    );

    expect(dispatcher.enqueue("http://127.0.0.1:1/events", envelope)).toBe(true);
    await waitFor(() => attempts >= 3);

    expect(seenIds).toEqual([
      "stable-event-id",
      "stable-event-id",
      "stable-event-id",
    ]);
    dispatcher.close();
  });

  it("drops non-retryable responses without retrying", async () => {
    let attempts = 0;
    const fetchImpl = (async (): Promise<Response> => {
      attempts += 1;
      return new Response("bad request", { status: 400 });
    }) as typeof fetch;

    const dispatcher = new EventDispatcher({
      token: "test-token",
      retryAttempts: 5,
      retryBaseDelayMs: 1,
      fetchImpl,
      logger,
    });

    const envelope = createEventEnvelope(
      "2f1c0000-0000-4000-8000-000000000001",
      "connection",
      { state: "disconnected" },
    );

    dispatcher.enqueue("http://127.0.0.1:1/events", envelope);
    await waitFor(() => attempts >= 1);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(attempts).toBe(1);
    dispatcher.close();
  });

  it("retries 425 Too Early: the target row is not stored yet", async () => {
    let attempts = 0;
    const seenCodes: unknown[] = [];
    const recordingLogger: LoggerLike = {
      ...logger,
      warn: (obj: Record<string, unknown>) => {
        seenCodes.push(obj["errorCode"]);
      },
    };
    const fetchImpl = (async (): Promise<Response> => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            error: { code: "retry_later", message: "message not stored yet" },
          }),
          { status: 425, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const dispatcher = new EventDispatcher({
      token: "test-token",
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      maxRetryDelayMs: 5,
      fetchImpl,
      logger: recordingLogger,
    });

    const envelope = createEventEnvelope(
      "2f1c0000-0000-4000-8000-000000000001",
      "reaction",
      {
        chat_remote_id: "15550002222@s.whatsapp.net",
        message_remote_id: "wa-1",
        emoji: "👍",
        sender_remote_id: "15550003333@s.whatsapp.net",
        timestamp: "2026-12-14T09:35:00.000Z",
      },
      "reaction-event-id",
    );

    dispatcher.enqueue("http://127.0.0.1:1/events", envelope);
    await waitFor(() => attempts >= 2);
    expect(attempts).toBe(2);
    // The server's reason is in the log, not just the status code.
    expect(seenCodes).toContain("retry_later");
    dispatcher.close();
  });

  it("delivers events in order so a receipt cannot overtake its message", async () => {
    const started: string[] = [];
    const fetchImpl = (async (
      _url: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as EventEnvelope;
      started.push(body.event_id);
      if (started.length === 1) {
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const dispatcher = new EventDispatcher({
      token: "test-token",
      retryAttempts: 1,
      retryBaseDelayMs: 1,
      fetchImpl,
      logger,
    });

    dispatcher.enqueue(
      "http://127.0.0.1:1/events",
      createEventEnvelope(
        "2f1c0000-0000-4000-8000-000000000001",
        "message_update",
        {
          chat_remote_id: "15550002222@s.whatsapp.net",
          message_remote_id: "wa-1",
          text: "edited",
          edited_at: "2026-12-14T09:35:00.000Z",
        },
        "first-event-id",
      ),
    );
    dispatcher.enqueue(
      "http://127.0.0.1:1/events",
      createEventEnvelope(
        "2f1c0000-0000-4000-8000-000000000001",
        "receipt",
        {
          chat_remote_id: "15550002222@s.whatsapp.net",
          message_remote_ids: ["wa-1"],
          status: "read",
          timestamp: "2026-12-14T09:35:01.000Z",
        },
        "second-event-id",
      ),
    );

    await waitFor(() => started.length >= 2);
    expect(started).toEqual(["first-event-id", "second-event-id"]);
    dispatcher.close();
  });
});
