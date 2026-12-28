import { describe, expect, it, vi } from "vitest";

import type { BridgeEventPayload, EventEnvelope } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig } from "./helpers.js";

const DIRECT_JID = "420735232768@s.whatsapp.net";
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
  wsHandlers: new Map<string, (payload: unknown) => void>(),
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
      ws: {
        on: (event, handler) => {
          state.wsHandlers.set(event, handler);
        },
      },
      sendMessage: vi.fn(async () => ({
        key: { remoteJid: DIRECT_JID, id: "sent", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      relayMessage: vi.fn(async () => "relayed"),
      readMessages: vi.fn(async () => {}),
      sendPresenceUpdate: vi.fn(async () => {}),
      groupMetadata: vi.fn(async () => ({ id: DIRECT_JID, subject: "x", participants: [] })),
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

function historyMessage(index: number) {
  return {
    key: {
      remoteJid: DIRECT_JID,
      fromMe: false,
      id: `HIST-MSG-${index}`,
      participant: SENDER_JID,
    },
    messageTimestamp: 1_800_000_000 + index,
    pushName: "Alice",
    message: { conversation: `history ${index}` },
  };
}

describe("WhatsApp history batching", () => {
  it("emits chunked history events with deterministic ids instead of per-message events", async () => {
    const emitted: Array<{ event: BridgeEventPayload; eventId?: string }> = [];
    const context: SessionContext = {
      userId: "2f1c0000-0000-4000-8000-000000000001",
      internalBaseUrl: "http://127.0.0.1:8080",
      config: testConfig({ historyMessageBatchSize: 2 }),
      logger: {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
      },
      server: {
        getCreds: async () => null,
        saveCreds: async () => {},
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
        onEvent: (event, eventId) => emitted.push({ event, eventId }),
        onDisconnect: () => {},
      },
    };
    state.handlers.clear();
    state.wsHandlers.clear();
    const session = new BaileysWhatsAppAdapter().createSession(context);
    await session.start();
    try {
      const internals = session as unknown as {
        handleHistory: (history: {
          chats: never[];
          contacts: never[];
          messages: ReturnType<typeof historyMessage>[];
        }) => Promise<void>;
      };
      const messages = [0, 1, 2, 3, 4].map(historyMessage);
      const data = { chats: [], contacts: [], messages };

      await internals.handleHistory(data);
      expect(emitted.some((entry) => entry.event.type === "message")).toBe(false);
      const historyEvents = emitted.filter(
        (
          entry,
        ): entry is {
          event: Extract<BridgeEventPayload, { type: "history" }>;
          eventId?: string;
        } => entry.event.type === "history",
      );
      expect(historyEvents).toHaveLength(3);
      const batchIds = historyEvents.map((entry) =>
        entry.event.data.messages.map((message) => message.message.remote_id),
      );
      expect(batchIds).toEqual([
        ["HIST-MSG-0", "HIST-MSG-1"],
        ["HIST-MSG-2", "HIST-MSG-3"],
        ["HIST-MSG-4"],
      ]);
      const firstIds = historyEvents.map((entry) => entry.eventId);
      for (const eventId of firstIds) {
        expect(eventId).toMatch(/^hist-[0-9a-f]{40}$/);
      }
      expect(new Set(firstIds).size).toBe(3);

      emitted.length = 0;
      await internals.handleHistory(data);
      const replayIds = emitted
        .filter((entry) => entry.event.type === "history")
        .map((entry) => entry.eventId);
      expect(replayIds).toEqual(firstIds);
    } finally {
      await session.stop();
    }
  });

  it("keeps the author of group history messages from top-level message.participant", async () => {
    const emitted: Array<{ event: BridgeEventPayload; eventId?: string }> = [];
    const groupJid = "120363041208266147@g.us";
    const context: SessionContext = {
      userId: "2f1c0000-0000-4000-8000-000000000001",
      internalBaseUrl: "http://127.0.0.1:8080",
      config: testConfig({ historyMessageBatchSize: 50 }),
      logger: {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
      },
      server: {
        getCreds: async () => null,
        saveCreds: async () => {},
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
        onEvent: (event, eventId) => emitted.push({ event, eventId }),
        onDisconnect: () => {},
      },
    };
    state.handlers.clear();
    state.wsHandlers.clear();
    const session = new BaileysWhatsAppAdapter().createSession(context);
    await session.start();
    try {
      const internals = session as unknown as {
        handleHistory: (history: {
          chats: never[];
          contacts: never[];
          messages: Array<Record<string, unknown>>;
        }) => Promise<void>;
      };
      const groupHistoryMessage = {
        key: {
          remoteJid: groupJid,
          fromMe: false,
          id: "HIST-GROUP-1",
        },
        participant: SENDER_JID,
        messageTimestamp: 1_800_000_100,
        pushName: "Alice",
        message: { conversation: "group history" },
      };
      await internals.handleHistory({
        chats: [],
        contacts: [],
        messages: [groupHistoryMessage],
      });
      const history = emitted.find(
        (
          entry,
        ): entry is {
          event: Extract<BridgeEventPayload, { type: "history" }>;
          eventId?: string;
        } => entry.event.type === "history",
      );
      expect(history).toBeDefined();
      const entry = history?.event.data.messages[0];
      expect(entry?.chat.remote_id).toBe(groupJid);
      expect(entry?.message.sender_remote_id).toBe(SENDER_JID);
      expect(entry?.message.sender_name).toBe("Alice");
    } finally {
      await session.stop();
    }
  });
});
