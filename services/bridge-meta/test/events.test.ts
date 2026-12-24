import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";
import {
  EventDispatcher,
  createEventEnvelope,
  type LoggerLike,
} from "../src/events.js";
import type { EventEnvelope } from "../src/types.js";
import { waitFor } from "./helpers.js";

function envelope(eventId: string): EventEnvelope {
  return createEventEnvelope(
    "acc",
    "user",
    "instagram",
    "connection",
    { state: "connected", capabilities: {} } as never,
    eventId,
  );
}

const silentLogger: LoggerLike = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

describe("EventDispatcher", () => {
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
    dispatcher.enqueue("http://127.0.0.1:1/events", envelope("e1"));
    dispatcher.enqueue("http://127.0.0.1:1/events", envelope("e2"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).toEqual(["e1"]);
    expect(maxActive).toBe(1);
    resolvers.shift()?.();
    await waitFor(() => started.length === 2);
    expect(started).toEqual(["e1", "e2"]);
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
                error: { code: "too_early", message: "chat not ready" },
              }),
          { status },
        );
      }) as typeof fetch,
    });
    dispatcher.enqueue("http://127.0.0.1:1/events", envelope("e1"));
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
    dispatcher.enqueue("http://127.0.0.1:1/events", envelope("e1"));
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

  it("aborts in-flight deliveries on shutdown close without retrying", async () => {
    let calls = 0;
    let aborted = false;
    const dispatcher = new EventDispatcher({
      token: "t",
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      maxRetryDelayMs: 5,
      logger: silentLogger,
      fetchImpl: (async (_url, init) => {
        calls += 1;
        await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(new Error("aborted"));
            },
            { once: true },
          );
        });
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    dispatcher.enqueue("http://127.0.0.1:1/events", envelope("e1"));
    await waitFor(() => calls === 1);
    dispatcher.close({ abortInFlight: true });
    await waitFor(() => aborted && dispatcher.size === 0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(1);
  });
});
