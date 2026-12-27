import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { parseCredentials } from "../src/credentials.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import type { EventEnvelope } from "../src/types.js";
import {
  FACEBOOK_ACCOUNT_ID,
  INSTAGRAM_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  facebookCredentials,
  instagramCredentials,
  startEventCollector,
  testConfig,
  waitFor,
} from "./helpers.js";

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

type Collector = Awaited<ReturnType<typeof startEventCollector>>;

let collector: Collector | null = null;

afterEach(async () => {
  await collector?.close();
  collector = null;
});

function connectionStates(events: EventEnvelope[]): string[] {
  return events
    .filter((event) => event.type === "connection")
    .map((event) => String((event.data as { state?: unknown }).state));
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function waitForHealth(port: number, child: ReturnType<typeof spawn>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error("bridge-meta exited before becoming healthy");
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {
      // Still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for bridge-meta health");
}

describe("graceful shutdown disconnect reporting", () => {
  it("stops all sessions without reporting a user disconnect", async () => {
    collector = await startEventCollector();
    const config = testConfig({
      mockBridges: true,
      allowedOrigins: [new URL(collector.url).origin],
    });
    const manager = new MetaSessionManager({ config, logger });
    await manager.start(FACEBOOK_ACCOUNT_ID, {
      source: "facebook",
      user_id: USER_ID,
      event_url: collector.url,
      internal_base_url: collector.url,
      credentials: parseCredentials(facebookCredentials(), config),
    });
    await manager.start(INSTAGRAM_ACCOUNT_ID, {
      source: "instagram",
      user_id: USER_ID,
      event_url: collector.url,
      internal_base_url: collector.url,
      credentials: parseCredentials(instagramCredentials(), config),
    });
    await waitFor(
      () =>
        connectionStates(collector!.events).filter((state) => state === "connected")
          .length === 2,
    );
    collector.events.length = 0;

    await manager.shutdown();
    // Shutdown is idempotent and must not emit a second event path.
    await manager.shutdown();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(connectionStates(collector.events)).toEqual([]);
    expect(manager.status(FACEBOOK_ACCOUNT_ID)).toMatchObject({
      state: "disconnected",
    });
    expect(manager.status(INSTAGRAM_ACCOUNT_ID)).toMatchObject({
      state: "disconnected",
    });
  });

  it("keeps reporting an explicit user-requested stop", async () => {
    collector = await startEventCollector();
    const config = testConfig({
      mockBridges: true,
      allowedOrigins: [new URL(collector.url).origin],
    });
    const manager = new MetaSessionManager({ config, logger });
    await manager.start(FACEBOOK_ACCOUNT_ID, {
      source: "facebook",
      user_id: USER_ID,
      event_url: collector.url,
      internal_base_url: collector.url,
      credentials: parseCredentials(facebookCredentials(), config),
    });
    await waitFor(() => connectionStates(collector!.events).includes("connected"));
    collector.events.length = 0;

    await manager.stop(FACEBOOK_ACCOUNT_ID);
    await waitFor(() =>
      connectionStates(collector!.events).includes("disconnected"),
    );
    expect(connectionStates(collector.events)).toEqual(["disconnected"]);
    await manager.shutdown();
  });

  it("does not POST disconnected when the process receives SIGTERM", async () => {
    collector = await startEventCollector();
    const origin = new URL(collector.url).origin;
    const port = await freePort();
    const root = fileURLToPath(new URL("..", import.meta.url));
    const child = spawn(
      join(root, "node_modules", ".bin", "tsx"),
      ["src/index.ts"],
      {
        cwd: root,
        env: {
          ...process.env,
          BRIDGE_PORT: String(port),
          BRIDGE_BIND_ADDR: "127.0.0.1",
          BRIDGE_TOKEN: TOKEN,
          MOCK_BRIDGES: "1",
          LOG_LEVEL: "silent",
          BRIDGE_ALLOWED_ORIGINS: origin,
          BRIDGE_META_STATE_DIR: "",
          RESOLVE_PROFILES: "false",
        },
        stdio: ["ignore", "ignore", "ignore"],
      },
    );
    try {
      await waitForHealth(port, child);
      const start = await fetch(
        `http://127.0.0.1:${port}/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-bridge-token": TOKEN,
          },
          body: JSON.stringify({
            source: "facebook",
            user_id: USER_ID,
            event_url: collector.url,
            internal_base_url: collector.url,
            credentials: facebookCredentials(),
          }),
        },
      );
      expect(start.status).toBe(200);
      await waitFor(() =>
        connectionStates(collector!.events).includes("connected"),
      );
      collector.events.length = 0;

      const exited = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
      }>((resolve) => {
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });
      child.kill("SIGTERM");
      const result = await Promise.race([
        exited,
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("bridge-meta did not exit after SIGTERM")),
            5_000,
          );
          timer.unref?.();
        }),
      ]);
      expect(result).toEqual({ code: 0, signal: null });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(connectionStates(collector.events)).toEqual([]);
      expect(collector.events).toEqual([]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }
  }, 15_000);
});
