import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { loadConfig, type MetaConfig } from "../src/config.js";
import type { EventEnvelope } from "../src/types.js";

export const TOKEN = "test-bridge-token";
export const APP_SECRET = "test-app-secret";
export const VERIFY_TOKEN = "test-verify-token";
export const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
export const FACEBOOK_ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000010";
export const INSTAGRAM_ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000011";
export const PAGE_ID = "page-12345";
export const IG_USER_ID = "ig-67890";
export const CHAT_ID = "psid-12345";

export function testConfig(overrides: Partial<MetaConfig> = {}): MetaConfig {
  const base = loadConfig({
    ...process.env,
    MOCK_BRIDGES: "1",
    BRIDGE_TOKEN: TOKEN,
    LOG_LEVEL: "silent",
    RESOLVE_PROFILES: "false",
  } as NodeJS.ProcessEnv);
  return { ...base, stateDir: "", ...overrides };
}

export function facebookCredentials(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    app_id: "app-1",
    app_secret: APP_SECRET,
    verify_token: VERIFY_TOKEN,
    page_id: PAGE_ID,
    page_access_token: "page-access-token",
    ...overrides,
  };
}

export function instagramCredentials(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    app_id: "app-1",
    app_secret: APP_SECRET,
    verify_token: VERIFY_TOKEN,
    page_id: PAGE_ID,
    ig_user_id: IG_USER_ID,
    access_token: "ig-access-token",
    ...overrides,
  };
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
