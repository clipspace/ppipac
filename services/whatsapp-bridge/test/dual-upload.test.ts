import { describe, expect, it, vi } from "vitest";

import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig, waitFor } from "./helpers.js";

const GROUP_JID = "120363041208266147@g.us";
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

interface DebugRecord {
  record: Record<string, unknown>;
  message: string | undefined;
}

function context(
  events: BridgeEventPayload[],
  debugLogs: DebugRecord[],
): SessionContext {
  return {
    userId: "2f1c0000-0000-4000-8000-000000000002",
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
    logger: {
      debug: (record: Record<string, unknown>, message?: string) => {
        debugLogs.push({ record, message });
      },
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
      onEvent: (event) => events.push(event),
      onDisconnect: () => {},
    },
  };
}

async function startedSession(
  events: BridgeEventPayload[],
  debugLogs: DebugRecord[],
) {
  state.handlers.clear();
  state.wsHandlers.clear();
  const session = new BaileysWhatsAppAdapter().createSession(
    context(events, debugLogs),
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

function baseMessage(id: string, message: Record<string, unknown>) {
  return {
    key: {
      remoteJid: GROUP_JID,
      fromMe: false,
      id,
      participant: SENDER_JID,
    },
    messageTimestamp: 1_800_000_000,
    pushName: "Alice",
    message,
  };
}

function skipLogs(debugLogs: DebugRecord[]): DebugRecord[] {
  return debugLogs.filter(
    (entry) => entry.message === "skipping media dual-upload companion message",
  );
}

describe("HD media dual-upload companion messages", () => {
  it("skips a wrapped HD image companion and emits its parent once", async () => {
    const events: BridgeEventPayload[] = [];
    const debugLogs: DebugRecord[] = [];
    const session = await startedSession(events, debugLogs);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "notify",
        messages: [
          baseMessage("hd-image-child", {
            associatedChildMessage: {
              message: {
                imageMessage: {
                  mimetype: "image/jpeg",
                  caption: "private caption",
                  width: 2160,
                  height: 3840,
                  fileLength: 1_970_000,
                },
              },
            },
            messageContextInfo: {
              messageAssociation: {
                associationType: 10, // HD_IMAGE_DUAL_UPLOAD
                parentMessageKey: { id: "hd-image-parent" },
              },
            },
          }),
          baseMessage("hd-image-parent", {
            imageMessage: {
              mimetype: "image/jpeg",
              caption: "private caption",
              width: 899,
              height: 1599,
              fileLength: 148_000,
            },
          }),
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);

      const emitted = messageEvents(events);
      expect(emitted.map((event) => event.data.message.remote_id)).toEqual([
        "hd-image-parent",
      ]);
      expect(emitted[0]?.data.message).toMatchObject({
        kind: "image",
        text: "private caption",
      });

      const logs = skipLogs(debugLogs);
      expect(logs).toHaveLength(1);
      expect(logs[0]?.record).toEqual({
        messageId: "hd-image-child",
        associationType: 10,
        parentKey: "hd-image-parent",
      });
      expect(JSON.stringify(logs[0]?.record)).not.toContain("private caption");
    } finally {
      await session.stop();
    }
  });

  it("skips an unwrapped HD video companion and keeps the parent", async () => {
    const events: BridgeEventPayload[] = [];
    const debugLogs: DebugRecord[] = [];
    const session = await startedSession(events, debugLogs);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "notify",
        messages: [
          baseMessage("hd-video-child", {
            videoMessage: {
              mimetype: "video/mp4",
              caption: "video caption",
              width: 2160,
              height: 3840,
            },
            messageContextInfo: {
              messageAssociation: {
                associationType: 5, // HD_VIDEO_DUAL_UPLOAD
                parentMessageKey: { id: "hd-video-parent" },
              },
            },
          }),
          baseMessage("hd-video-parent", {
            videoMessage: {
              mimetype: "video/mp4",
              caption: "video caption",
              width: 720,
              height: 1280,
            },
          }),
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);

      expect(
        messageEvents(events).map((event) => event.data.message.remote_id),
      ).toEqual(["hd-video-parent"]);
      expect(skipLogs(debugLogs)[0]?.record).toMatchObject({
        messageId: "hd-video-child",
        associationType: 5,
        parentKey: "hd-video-parent",
      });
    } finally {
      await session.stop();
    }
  });

  it("also rejects companions inside buildMessageEvent for history/backfill paths", async () => {
    const events: BridgeEventPayload[] = [];
    const debugLogs: DebugRecord[] = [];
    const session = await startedSession(events, debugLogs);
    try {
      const internals = session as unknown as {
        buildMessageEvent: (
          message: ReturnType<typeof baseMessage>,
          options: { historical: boolean },
        ) => Promise<unknown>;
      };
      const result = await internals.buildMessageEvent(
        baseMessage("hevc-child", {
          videoMessage: { mimetype: "video/mp4" },
          messageContextInfo: {
            messageAssociation: {
              associationType: 19, // HEVC_VIDEO_DUAL_UPLOAD
              parentMessageKey: { id: "hevc-parent" },
            },
          },
        }),
        { historical: true },
      );
      expect(result).toBeNull();
      expect(messageEvents(events)).toHaveLength(0);
      expect(skipLogs(debugLogs)[0]?.record).toEqual({
        messageId: "hevc-child",
        associationType: 19,
        parentKey: "hevc-parent",
      });
    } finally {
      await session.stop();
    }
  });

  it("keeps plain media, album children, quoted replies and polls", async () => {
    const events: BridgeEventPayload[] = [];
    const debugLogs: DebugRecord[] = [];
    const session = await startedSession(events, debugLogs);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "notify",
        messages: [
          baseMessage("plain-image", {
            imageMessage: { mimetype: "image/jpeg", caption: "plain" },
          }),
          baseMessage("album-child", {
            imageMessage: { mimetype: "image/jpeg", caption: "album" },
            messageContextInfo: {
              messageAssociation: {
                associationType: 1, // MEDIA_ALBUM
                parentMessageKey: { id: "album-parent" },
              },
            },
          }),
          baseMessage("quoted-reply", {
            extendedTextMessage: {
              text: "reply",
              contextInfo: {
                stanzaId: "quoted-id",
                participant: SENDER_JID,
                quotedMessage: {
                  extendedTextMessage: { text: "original quoted text" },
                },
              },
            },
          }),
          baseMessage("poll-message", {
            pollCreationMessageV3: {
              name: "Lunch?",
              options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
              selectableOptionsCount: 1,
            },
          }),
        ],
      });
      await waitFor(() => messageEvents(events).length === 4);

      expect(
        messageEvents(events)
          .map((event) => event.data.message.remote_id)
          .sort(),
      ).toEqual(["album-child", "plain-image", "poll-message", "quoted-reply"]);
      const quoted = messageEvents(events).find(
        (event) => event.data.message.remote_id === "quoted-reply",
      );
      expect(quoted?.data.message.reply_to_remote_id).toBe("quoted-id");
      expect(quoted?.data.message.quoted_snapshot).toMatchObject({
        remote_id: "quoted-id",
        sender_remote_id: SENDER_JID,
        kind: "text",
        text_snippet: "original quoted text",
      });
      expect(skipLogs(debugLogs)).toHaveLength(0);
    } finally {
      await session.stop();
    }
  });
});
