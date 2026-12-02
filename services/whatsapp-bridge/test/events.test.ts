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
      event_id: "fixed-event-id",
      timestamp: "2026-12-02T18:00:00.000Z",
      data: { state: "connected" },
    });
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
});
