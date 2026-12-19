import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { loadConfig, type BridgeConfig } from "../src/config.js";
import type { EventEnvelope } from "../src/types.js";

export function testConfig(overrides: Partial<BridgeConfig> = {}): BridgeConfig {
  const base = loadConfig({
    ...process.env,
    MOCK_WHATSAPP: "1",
    BRIDGE_TOKEN: "test-bridge-token",
    LOG_LEVEL: "silent",
  } as NodeJS.ProcessEnv);
  // Tests must never touch the real `.run/polls-*.json`; pass an explicit
  // pollStateDir override when a test exercises file persistence.
  return { ...base, pollStateDir: "", ...overrides };
}

export interface EventCollector {
  url: string;
  events: EventEnvelope[];
  close(): Promise<void>;
}

/** Minimal stand-in for the Rust server's `/internal/bridge/events` route. */
export async function startEventCollector(): Promise<EventCollector> {
  const events: EventEnvelope[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        events.push(JSON.parse(body) as EventEnvelope);
      } catch {
        // Ignore malformed bodies; the test asserts on what it expects.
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
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 4_000,
  intervalMs = 25,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("timed out waiting for condition");
}
