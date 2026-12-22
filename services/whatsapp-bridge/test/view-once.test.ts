import { describe, expect, it, vi } from "vitest";

import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig, waitFor } from "./helpers.js";

const GROUP_JID = "120363041208266147@g.us";
const DIRECT_JID = "420735232768@s.whatsapp.net";
const SENDER_JID = "420792266256@s.whatsapp.net";
const VIEW_ONCE_ID = "3EB090C72340AC502C4C1F";
const RAW_ID = "3EB090C72340AC502C4C20";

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
        key: { remoteJid: GROUP_JID, id: "3EB0SENTBYBAILEYS", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      relayMessage: vi.fn(async () => "3EB0RELAYED"),
      readMessages: vi.fn(async () => {}),
      sendPresenceUpdate: vi.fn(async () => {}),
      groupMetadata: vi.fn(async () => ({
        id: GROUP_JID,
        subject: "group",
        participants: [{ id: SENDER_JID }],
      })),
      signalRepository: {
        lidMapping: { getPNForLID: vi.fn(async () => null) },
      },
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

function context(
  events: BridgeEventPayload[],
  warnings: Array<Record<string, unknown>>,
): SessionContext {
  return {
    userId: "2f1c0000-0000-4000-8000-000000000001",
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
    logger: {
      debug: () => {},
      info: () => {},
      warn: (record: Record<string, unknown>) => {
        warnings.push(record);
      },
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
      onEvent: (event) => events.push(event),
      onDisconnect: () => {},
    },
  };
}

async function startedSession(
  events: BridgeEventPayload[],
  warnings: Array<Record<string, unknown>>,
) {
  state.handlers.clear();
  state.wsHandlers.clear();
  const session = new BaileysWhatsAppAdapter().createSession(
    context(events, warnings),
  );
  await session.start();
  return session;
}

function messageEvents(events: BridgeEventPayload[]) {
  return events.filter(
    (event): event is Extract<BridgeEventPayload, { type: "message" }> =>
      event.type === "message",
  );
}

describe("unavailable view-once stubs", () => {
  it("emits a placeholder instead of dropping a Baileys view-once stub", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "notify",
        messages: [
          {
            key: {
              remoteJid: GROUP_JID,
              fromMe: false,
              id: VIEW_ONCE_ID,
              participant: "+15550001111".replace("+", "") + "@s.whatsapp.net",
              isViewOnce: true,
            },
            messageTimestamp: 1_800_000_123,
            pushName: "Alice",
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);

      const event = messageEvents(events)[0];
      if (event === undefined) throw new Error("missing message event");
      expect(event.data.chat).toMatchObject({
        remote_id: GROUP_JID,
        kind: "group",
      });
      expect(event.data.message).toMatchObject({
        remote_id: VIEW_ONCE_ID,
        sender_remote_id: "15550001111@s.whatsapp.net",
        sender_name: "Alice",
        direction: "incoming",
        kind: "image",
        view_once: true,
        text: "View-once photo",
      });
      expect(event.data.message.media).toBeUndefined();
      expect(event.data.raw_metadata).toMatchObject({
        source: "baileys",
        content_type: "view_once_unavailable",
        media_unavailable: true,
        media_unavailable_reason: "view_once_unavailable",
      });
      expect(
        warnings.some(
          (warning) =>
            warning["messageId"] === VIEW_ONCE_ID &&
            warning["isViewOnce"] === true,
        ),
      ).toBe(true);
    } finally {
      await session.stop();
    }
  });

  it("keeps group participant attribution and direct sender fields", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "notify",
        messages: [
          {
            key: {
              remoteJid: DIRECT_JID,
              fromMe: false,
              id: "DIRECT-VIEW-ONCE",
            },
            messageTimestamp: 1_800_000_456,
            messageStubParameters: ["Message absent from node", "view_once"],
            pushName: "Bob",
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);
      const event = messageEvents(events)[0];
      if (event === undefined) throw new Error("missing message event");
      expect(event.data.chat.remote_id).toBe(DIRECT_JID);
      expect(event.data.message).toMatchObject({
        remote_id: "DIRECT-VIEW-ONCE",
        sender_remote_id: DIRECT_JID,
        sender_name: "Bob",
        view_once: true,
      });
    } finally {
      await session.stop();
    }
  });

  it("surfaces a raw view_once_unavailable_fanout stanza Baileys drops", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings);
    try {
      const handler = state.wsHandlers.get("CB:message");
      if (handler === undefined) throw new Error("raw CB:message not wired");
      handler({
        tag: "message",
        attrs: {
          id: RAW_ID,
          from: GROUP_JID,
          participant: "420792266257@s.whatsapp.net",
          notify: "Carol",
          t: "1800000789",
        },
        content: [
          { tag: "unavailable", attrs: { type: "view_once_unavailable_fanout" } },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);
      const event = messageEvents(events)[0];
      if (event === undefined) throw new Error("missing message event");
      expect(event.data.message).toMatchObject({
        remote_id: RAW_ID,
        sender_remote_id: "420792266257@s.whatsapp.net",
        sender_name: "Carol",
        kind: "image",
        view_once: true,
      });
      expect(event.data.message.media).toBeUndefined();
      expect(event.data.raw_metadata).toMatchObject({
        media_unavailable: true,
        media_unavailable_reason: "view_once_unavailable",
      });
      expect(
        warnings.some((warning) => warning["messageId"] === RAW_ID),
      ).toBe(true);
    } finally {
      await session.stop();
    }
  });

  it("leaves an ordinary non-view-once image unaffected", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "append",
        messages: [
          {
            key: {
              remoteJid: DIRECT_JID,
              fromMe: false,
              id: "PLAIN-IMAGE",
            },
            messageTimestamp: 1_800_000_999,
            pushName: "Dave",
            message: {
              imageMessage: {
                mimetype: "image/jpeg",
                fileLength: 4096,
              },
            },
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);
      const event = messageEvents(events)[0];
      if (event === undefined) throw new Error("missing message event");
      expect(event.data.message).toMatchObject({
        remote_id: "PLAIN-IMAGE",
        kind: "image",
        view_once: false,
      });
      expect(event.data.raw_metadata?.["media_unavailable_reason"]).toBe(
        "history_skipped",
      );
    } finally {
      await session.stop();
    }
  });
});
