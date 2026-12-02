import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HEARTBEAT_INTERVAL_MS,
  RealtimeClient,
  deriveWebSocketUrl,
  nextReconnectDelay,
} from "../src/realtime.js";
import type { RealtimeEvent, RealtimeStatus } from "../src/realtime.js";

type Listener = (event: unknown) => void;

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = 0;
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.emit("close", {});
  }

  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }

  serverClose(): void {
    this.readyState = 3;
    this.emit("close", {});
  }

  message(data: string): void {
    this.emit("message", { data });
  }

  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

const Impl = FakeWebSocket as unknown as typeof WebSocket;

function latest(): FakeWebSocket {
  const socket = FakeWebSocket.instances.at(-1);
  if (!socket) throw new Error("no socket created");
  return socket;
}

function makeClient(
  overrides: {
    reconnect?: boolean;
    onEvent?: (event: RealtimeEvent) => void;
    onStatus?: (status: RealtimeStatus) => void;
  } = {},
): RealtimeClient {
  return new RealtimeClient({
    baseUrl: "https://chat.test/",
    getToken: () => "a b&c",
    WebSocketImpl: Impl,
    onEvent: overrides.onEvent ?? (() => {}),
    ...(overrides.onStatus ? { onStatus: overrides.onStatus } : {}),
    ...(overrides.reconnect === undefined ? {} : { reconnect: overrides.reconnect }),
  });
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("deriveWebSocketUrl", () => {
  it("maps http(s) to ws(s) and encodes the token", () => {
    expect(deriveWebSocketUrl("https://chat.test", "a b&c")).toBe(
      "wss://chat.test/api/v1/ws?token=a%20b%26c",
    );
    expect(deriveWebSocketUrl("http://localhost:3000/", "t")).toBe(
      "ws://localhost:3000/api/v1/ws?token=t",
    );
    expect(deriveWebSocketUrl("https://chat.test")).toBe(
      "wss://chat.test/api/v1/ws",
    );
  });
});

describe("nextReconnectDelay", () => {
  it("grows exponentially and stays within 500ms..30s", () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const delay = nextReconnectDelay(attempt);
      expect(delay).toBeGreaterThanOrEqual(500);
      expect(delay).toBeLessThanOrEqual(30_000);
    }
    expect(nextReconnectDelay(0)).toBeLessThanOrEqual(600);
  });
});

describe("RealtimeClient", () => {
  it("connects, reports status and sends heartbeats", () => {
    const events: RealtimeEvent[] = [];
    const statuses: RealtimeStatus[] = [];
    const client = makeClient({
      onEvent: (event) => events.push(event),
      onStatus: (status) => statuses.push(status),
    });

    client.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(latest().url).toBe("wss://chat.test/api/v1/ws?token=a%20b%26c");
    expect(client.getStatus()).toBe("connecting");

    latest().open();
    expect(client.isOpen()).toBe(true);
    expect(statuses).toEqual(["connecting", "open"]);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(latest().sent).toEqual([JSON.stringify({ type: "ping" })]);

    latest().message(JSON.stringify({ type: "pong" }));
    expect(events).toEqual([]);

    latest().message(JSON.stringify({ type: "message.new", data: { id: "m1" } }));
    latest().message("not json");
    latest().message(JSON.stringify({ nope: true }));
    expect(events).toEqual([{ type: "message.new", data: { id: "m1" } }]);
  });

  it("reconnects with growing backoff and stops after close()", () => {
    const client = makeClient();
    client.connect();
    latest().open();

    latest().serverClose();
    // First retry: 500-600ms.
    vi.advanceTimersByTime(700);
    expect(FakeWebSocket.instances).toHaveLength(2);

    // Second retry is ~800-1200ms, so 700ms is not enough.
    latest().serverClose();
    vi.advanceTimersByTime(700);
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(600);
    expect(FakeWebSocket.instances).toHaveLength(3);

    client.close();
    expect(client.getStatus()).toBe("closed");
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  it("does not reconnect when disabled", () => {
    const client = makeClient({ reconnect: false });
    client.connect();
    latest().open();
    latest().serverClose();

    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(client.getStatus()).toBe("closed");
  });

  it("does not let a throwing event callback break the socket", () => {
    const client = makeClient({
      onEvent: () => {
        throw new Error("consumer bug");
      },
    });
    client.connect();
    latest().open();

    expect(() =>
      latest().message(JSON.stringify({ type: "ready", data: {} })),
    ).not.toThrow();
    expect(client.isOpen()).toBe(true);
  });
});
