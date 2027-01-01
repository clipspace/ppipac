import { describe, expect, it, vi } from "vitest";

import type { LoggerLike } from "../src/events.js";
import type { BridgeEventPayload, WhatsAppStatus } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig, waitFor } from "./helpers.js";

interface FakeSocket {
  handlers: Map<string, (payload: unknown) => void>;
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  ws: { on: (event: string, handler: (payload: unknown) => void) => void };
  sendMessage: ReturnType<typeof vi.fn>;
  relayMessage: ReturnType<typeof vi.fn>;
  readMessages: ReturnType<typeof vi.fn>;
  sendPresenceUpdate: ReturnType<typeof vi.fn>;
  groupMetadata: ReturnType<typeof vi.fn>;
  requestPairingCode: ReturnType<typeof vi.fn>;
  signalRepository: {
    lidMapping: { getPNForLID: ReturnType<typeof vi.fn> };
  };
  user: { id: string };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
}

const baileysState = vi.hoisted(() => ({
  sockets: [] as FakeSocket[],
  configs: [] as Array<Record<string, unknown>>,
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = (config: Record<string, unknown>) => {
    baileysState.configs.push(config);
    const handlers = new Map<string, (payload: unknown) => void>();
    const socket: FakeSocket = {
      handlers,
      ev: {
        on: (event, handler) => {
          handlers.set(event, handler);
        },
      },
      ws: { on: () => {} },
      sendMessage: vi.fn(async () => ({
        key: { remoteJid: "420777000000@s.whatsapp.net", id: "SENT", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      relayMessage: vi.fn(async () => "RELAYED"),
      readMessages: vi.fn(async () => {}),
      sendPresenceUpdate: vi.fn(async () => {}),
      groupMetadata: vi.fn(async () => ({
        id: "120363041208266147@g.us",
        subject: "group",
        participants: [],
      })),
      requestPairingCode: vi.fn(async () => "ABCDEFGH"),
      signalRepository: {
        lidMapping: { getPNForLID: vi.fn(async () => null) },
      },
      user: { id: "420777000000@s.whatsapp.net" },
      end: vi.fn(async () => {}),
      logout: vi.fn(async () => {}),
    };
    baileysState.sockets.push(socket);
    return socket;
  };
  return {
    ...actual,
    default: makeWASocket,
    makeWASocket,
    fetchLatestBaileysVersion: async () => ({
      version: [2, 3000, 0] as [number, number, number],
      isLatest: true,
    }),
  };
});

const logger: LoggerLike = {
  level: "silent",
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

function registeredCreds(): Record<string, unknown> {
  return {
    creds: {
      registered: true,
      noiseKey: { public: "noise-public", private: "noise-private" },
      signedIdentityKey: { public: "id-public", private: "id-private" },
      registrationId: 1,
      account: { details: "420777000000" },
    },
    keys: {},
  };
}

interface ContextCapture {
  context: SessionContext;
  statuses: WhatsAppStatus[];
  disconnects: Array<{ loggedOut: boolean; error: string | null }>;
  qrs: Array<{ qr: string; expires_at: string }>;
  codes: Array<{ code: string; phone_number: string; expires_at: string }>;
  events: BridgeEventPayload[];
  deleted: number;
  stored: { value: unknown | null };
}

function makeContext(storedCreds: unknown | null): ContextCapture {
  const capture: ContextCapture = {
    context: undefined as unknown as SessionContext,
    statuses: [],
    disconnects: [],
    qrs: [],
    codes: [],
    events: [],
    deleted: 0,
    stored: { value: storedCreds },
  };
  capture.context = {
    userId: "2f1c0000-0000-4000-8000-000000000001",
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
    logger,
    server: {
      getCreds: async () => capture.stored.value,
      saveCreds: async () => {},
      deleteCreds: async () => {
        capture.deleted += 1;
        capture.stored.value = null;
      },
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      listMissingMedia: async () => [],
    } as unknown as SessionContext["server"],
    callbacks: {
      onQr: (qr) => capture.qrs.push(qr),
      onPairingCode: (code) => capture.codes.push(code),
      onStatus: (status) => capture.statuses.push(status),
      onEvent: (event) => capture.events.push(event),
      onDisconnect: (info) => capture.disconnects.push(info),
    },
  };
  return capture;
}

function updateFor(socket: FakeSocket): (payload: unknown) => void {
  const handler = socket.handlers.get("connection.update");
  if (handler === undefined) throw new Error("connection.update not wired");
  return handler;
}

describe("Baileys connection status", () => {
  it("starts a registered reconnect as reconnecting, not pairing", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start();
      expect(capture.statuses.at(-1)?.state).toBe("reconnecting");
      expect(capture.statuses.some((status) => status.state === "pairing")).toBe(false);
    } finally {
      await session.stop();
    }
  });

  it("starts an unregistered phone pairing as pairing", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(null);
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start({ phoneNumber: "+420 777 000 000" });
      expect(capture.statuses.at(-1)?.state).toBe("pairing");
      const socket = baileysState.sockets[0];
      if (socket === undefined) throw new Error("socket not created");
      updateFor(socket)({ qr: "pairing-qr" });
      await waitFor(() => capture.codes.length === 1);
      expect(capture.codes[0]).toMatchObject({
        code: "ABCDEFGH",
        phone_number: "+420777000000",
      });
    } finally {
      await session.stop();
    }
  });

  it("maps a retryable registered close to reconnecting without disconnected", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start();
      const socket = baileysState.sockets[0];
      if (socket === undefined) throw new Error("socket not created");
      const update = updateFor(socket);
      update({ connection: "open" });
      expect(session.status().state).toBe("connected");
      update({
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 428 } } },
      });
      await waitFor(() => capture.disconnects.length === 1);
      expect(session.status().state).toBe("reconnecting");
      expect(session.status().connected).toBe(false);
      expect(capture.statuses.some((status) => status.state === "disconnected")).toBe(false);
      expect(capture.disconnects[0]?.loggedOut).toBe(false);
    } finally {
      await session.stop();
    }
  });

  it("keeps a 401 logged_out as a terminal error and wipes credentials", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start();
      const socket = baileysState.sockets[0];
      if (socket === undefined) throw new Error("socket not created");
      updateFor(socket)({ connection: "open" });
      updateFor(socket)({
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 401 } } },
      });
      await waitFor(() => capture.disconnects.length === 1);
      expect(session.status()).toMatchObject({
        state: "error",
        last_error_code: "logged_out",
        connected: false,
      });
      expect(capture.deleted).toBe(1);
      expect(capture.disconnects[0]?.loggedOut).toBe(true);
    } finally {
      await session.stop();
    }
  });

  it("keeps device_removed as a terminal error and wipes credentials", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start();
      const socket = baileysState.sockets[0];
      if (socket === undefined) throw new Error("socket not created");
      updateFor(socket)({ connection: "open" });
      updateFor(socket)({
        connection: "close",
        lastDisconnect: {
          error: {
            output: {
              statusCode: 401,
              data: { attrs: { type: "device_removed" } },
            },
          },
        },
      });
      await waitFor(() => capture.disconnects.length === 1);
      expect(session.status()).toMatchObject({
        state: "error",
        last_error_code: "device_removed",
      });
      expect(capture.deleted).toBe(1);
      expect(capture.disconnects[0]?.loggedOut).toBe(true);
    } finally {
      await session.stop();
    }
  });

  it("ignores a delayed close from a superseded socket", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start();
      const first = baileysState.sockets[0];
      if (first === undefined) throw new Error("first socket not created");
      updateFor(first)({ connection: "open" });
      await session.stop();
      await session.start();
      const second = baileysState.sockets[1];
      if (second === undefined) throw new Error("second socket not created");
      updateFor(second)({ connection: "open" });
      expect(session.status().state).toBe("connected");
      const statusCount = capture.statuses.length;
      const disconnectCount = capture.disconnects.length;
      updateFor(first)({
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 401 } } },
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(session.status().state).toBe("connected");
      expect(capture.statuses.length).toBe(statusCount);
      expect(capture.disconnects.length).toBe(disconnectCount);
    } finally {
      await session.stop();
    }
  });

  it("refuses phone pairing over registered creds unless replace is explicit", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await expect(
        session.start({ phoneNumber: "420777000000" }),
      ).rejects.toThrow(/already linked/i);
      expect(baileysState.sockets).toHaveLength(0);
      expect(capture.deleted).toBe(0);
    } finally {
      await session.stop();
    }
  });

  it("replaces registered creds on explicit phone pairing so a fresh code is issued", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start({ phoneNumber: "420777000000", replace: true });
      expect(capture.deleted).toBe(1);
      expect(session.status().state).toBe("pairing");
      const socket = baileysState.sockets[0];
      if (socket === undefined) throw new Error("socket not created");
      updateFor(socket)({ qr: "fresh-pairing-qr" });
      await waitFor(() => capture.codes.length === 1);
      expect(socket.requestPairingCode).toHaveBeenCalledWith("420777000000");
      expect(capture.codes[0]).toMatchObject({
        code: "ABCDEFGH",
        phone_number: "+420777000000",
      });
    } finally {
      await session.stop();
    }
  });

  it("marks a timed-out phone pairing as expired, clears code state and wipes creds", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(null);
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    try {
      await session.start({ phoneNumber: "+420 777 000 000" });
      const socket = baileysState.sockets[0];
      if (socket === undefined) throw new Error("socket not created");
      updateFor(socket)({ qr: "pairing-qr" });
      await waitFor(() => capture.codes.length === 1);
      expect(session.pairingState()).toMatchObject({
        phase: "code_ready",
        code: "ABCDEFGH",
        phone_number: "+420777000000",
        can_refresh: true,
      });
      updateFor(socket)({
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 408 } } },
      });
      await waitFor(() => capture.disconnects.length === 1);
      expect(session.status()).toMatchObject({
        state: "error",
        last_error_code: "pairing_expired",
      });
      expect(session.pairingState()).toMatchObject({
        phase: "failed",
        code: null,
        last_error_code: "pairing_expired",
        can_refresh: false,
      });
      expect(capture.deleted).toBe(1);
    } finally {
      await session.stop();
    }
  });

  it("emits disconnected status on explicit logout", async () => {
    baileysState.sockets.length = 0;
    const capture = makeContext(registeredCreds());
    const session = new BaileysWhatsAppAdapter().createSession(capture.context);
    await session.start();
    await session.logout();
    expect(session.status()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
  });
});
