import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { loadConfig, type BridgeConfig } from "../src/config.js";
import type { EventEnvelope } from "../src/types.js";

export function testConfig(overrides: Partial<BridgeConfig> = {}): BridgeConfig {
  const base = loadConfig({
    ...process.env,
    MOCK_BRIDGES: "1",
    BRIDGE_TOKEN: "test-bridge-token",
    BRIDGE_LOG_LEVEL: "silent",
    EVENT_RETRY_ATTEMPTS: "1",
    EVENT_REQUEST_TIMEOUT_MS: "2000",
  } as NodeJS.ProcessEnv);
  return { ...base, ...overrides };
}

export interface ReceivedEvent {
  envelope: EventEnvelope;
  token: string | undefined;
  authorization: string | undefined;
}

export interface EventCollector {
  url: string;
  events: EventEnvelope[];
  received: ReceivedEvent[];
  close(): Promise<void>;
}

/** Minimal stand-in for the Rust server's `/internal/bridge/events` route. */
export async function startEventCollector(): Promise<EventCollector> {
  const events: EventEnvelope[] = [];
  const received: ReceivedEvent[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        const envelope = JSON.parse(body) as EventEnvelope;
        events.push(envelope);
        received.push({
          envelope,
          token:
            typeof request.headers["x-bridge-token"] === "string"
              ? request.headers["x-bridge-token"]
              : undefined,
          authorization:
            typeof request.headers.authorization === "string"
              ? request.headers.authorization
              : undefined,
        });
      } catch {
        // Ignore malformed bodies; tests assert only on expected events.
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/internal/bridge/events`,
    events,
    received,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 5_000,
  intervalMs = 20,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("timed out waiting for condition");
}


export interface Redirector {
  url: string;
  requests: number;
  close(): Promise<void>;
}

/** A loopback sink that redirects event deliveries to another origin. */
export async function startRedirector(location: string): Promise<Redirector> {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.writeHead(302, { location });
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/internal/bridge/events`,
    get requests(): number {
      return requests;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
