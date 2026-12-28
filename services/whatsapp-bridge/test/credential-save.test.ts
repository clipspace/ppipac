import { describe, expect, it, vi } from "vitest";

import {
  MAX_PROCESSED_HISTORY_MESSAGES,
  MAX_STORED_MESSAGE_SECRETS,
  compactCredsForSave,
  credentialSaveRetryDelay,
} from "../src/whatsapp/baileys.js";
import type { LoggerLike } from "../src/events.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig } from "./helpers.js";

const SENDER_JID = "420792266256@s.whatsapp.net";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  ws: { on: (event: string, handler: (payload: unknown) => void) => void };
  sendMessage: ReturnType<typeof vi.fn>;
  relayMessage: ReturnType<typeof vi.fn>;
  readMessages: ReturnType<typeof vi.fn>;
  sendPresenceUpdate: ReturnType<typeof vi.fn>;
  groupMetadata: ReturnType<typeof vi.fn>;
  signalRepository: {
    lidMapping: { getPNForLID: ReturnType<typeof vi.fn> };
  };
  user: { id: string };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
}

const state = vi.hoisted(() => ({
  socket: undefined as FakeSocket | undefined,
  handlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = () => {
    const socket: FakeSocket = {
      ev: {
        on: (event, handler) => {
          state.handlers.set(event, handler);
        },
      },
      ws: { on: () => {} },
      sendMessage: vi.fn(async () => ({
        key: { remoteJid: SENDER_JID, id: "sent", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      relayMessage: vi.fn(async () => "relayed"),
      readMessages: vi.fn(async () => {}),
      sendPresenceUpdate: vi.fn(async () => {}),
      groupMetadata: vi.fn(async () => ({
        id: SENDER_JID,
        subject: "x",
        participants: [],
      })),
      signalRepository: { lidMapping: { getPNForLID: vi.fn(async () => null) } },
      user: { id: SENDER_JID },
      end: vi.fn(async () => {}),
      logout: vi.fn(async () => {}),
    };
    state.socket = socket;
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

describe("credential compaction", () => {
  it("trims history markers and message secrets so the blob stays small", () => {
    const processedHistoryMessages = Array.from({ length: 5_000 }, (_, index) => ({
      key: { remoteJid: "15550000000@s.whatsapp.net", fromMe: false, id: `MSG-${index}` },
      messageTimestamp: 1_700_000_000 + index,
    }));
    const secrets: Record<string, unknown> = {};
    for (let index = 0; index < 3_000; index += 1) {
      secrets[`15550000000@s.whatsapp.net:MSG-${index}`] = {
        secret: { type: "Buffer", data: new Array(32).fill(index % 255) },
        timestampS: 1_000 + index,
        ...(index === 0 ? { expiresAtS: 5_000 } : {}),
      };
    }
    const creds = { noiseKey: { x: 1 }, processedHistoryMessages };
    const keys: Record<string, Record<string, unknown>> = { "message-secret": secrets };
    const before = JSON.stringify({ creds, keys }).length;

    const stats = compactCredsForSave(creds, keys, 1_500);
    expect(stats.trimmedHistoryMessages).toBe(5_000 - MAX_PROCESSED_HISTORY_MESSAGES);
    expect(stats.trimmedMessageSecrets).toBe(3_000 - MAX_STORED_MESSAGE_SECRETS);
    expect(processedHistoryMessages).toHaveLength(MAX_PROCESSED_HISTORY_MESSAGES);
    expect(processedHistoryMessages[0]?.key.id).toBe("MSG-4800");
    expect(processedHistoryMessages.at(-1)?.key.id).toBe("MSG-4999");
    const keptSecrets = keys["message-secret"] ?? {};
    expect(Object.keys(keptSecrets)).toHaveLength(MAX_STORED_MESSAGE_SECRETS);
    expect(keptSecrets["15550000000@s.whatsapp.net:MSG-0"]).toBeDefined();
    expect(keptSecrets["15550000000@s.whatsapp.net:MSG-1"]).toBeUndefined();
    expect(keptSecrets["15550000000@s.whatsapp.net:MSG-2999"]).toBeDefined();
    const after = JSON.stringify({ creds, keys }).length;
    expect(after).toBeLessThan(before / 5);
  });

  it("backs off exponentially and caps at one minute", () => {
    expect(credentialSaveRetryDelay(1, 500)).toBe(1_000);
    expect(credentialSaveRetryDelay(2, 500)).toBe(2_000);
    expect(credentialSaveRetryDelay(3, 500)).toBe(4_000);
    expect(credentialSaveRetryDelay(7, 500)).toBe(60_000);
    expect(credentialSaveRetryDelay(20, 0)).toBe(60_000);
  });
});

describe("credential save retry", () => {
  it("logs once per failure streak and retries with growing delays", async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const warnings: string[] = [];
      const infos: string[] = [];
      const logger: LoggerLike = {
        debug: () => {},
        info: (_obj, message) => {
          if (message?.includes("persisted again")) infos.push(message);
        },
        warn: (_obj, message) => {
          if (message?.includes("failed to persist")) warnings.push(message);
        },
        error: () => {},
      };
      const timestamps: number[] = [];
      const context: SessionContext = {
        userId: "2f1c0000-0000-4000-8000-000000000001",
        internalBaseUrl: "http://127.0.0.1:8080",
        config: testConfig({ credentialSaveDebounceMs: 10 }),
        logger,
        server: {
          getCreds: async () => null,
          saveCreds: async () => {
            attempts += 1;
            timestamps.push(Date.now());
            if (attempts < 3) throw new Error("upload rejected (413)");
          },
          deleteCreds: async () => {},
          fetchMedia: async () => {
            throw new Error("not used");
          },
          uploadMedia: async () => {
            throw new Error("not used");
          },
          listMissingMedia: async () => [],
        } as unknown as SessionContext["server"],
        callbacks: {
          onQr: () => {},
          onPairingCode: () => {},
          onStatus: () => {},
          onEvent: () => {},
          onDisconnect: () => {},
        },
      };
      state.handlers.clear();
      const session = new BaileysWhatsAppAdapter().createSession(context);
      await session.start();
      try {
        const credsUpdate = state.handlers.get("creds.update");
        if (credsUpdate === undefined) throw new Error("creds.update not wired");
        credsUpdate({ accountSyncCounter: 1 });
        await vi.advanceTimersByTimeAsync(10);
        expect(attempts).toBe(1);
        expect(warnings).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(999);
        expect(attempts).toBe(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toBe(2);
        expect(warnings).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1_999);
        expect(attempts).toBe(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toBe(3);
        expect(warnings).toHaveLength(1);
        expect(infos).toHaveLength(1);
        expect(timestamps[1]! - timestamps[0]!).toBeGreaterThanOrEqual(1_000);
        expect(timestamps[2]! - timestamps[1]!).toBeGreaterThanOrEqual(2_000);
      } finally {
        await session.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
