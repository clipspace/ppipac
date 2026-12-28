import {
  generateWAMessageFromContent,
  getContentType,
  normalizeMessageContent,
} from "baileys";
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
  downloadBuffer: Buffer.from([0, 1, 2, 3]),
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
    downloadMediaMessage: vi.fn(async () => state.downloadBuffer),
  };
});

function context(
  events: BridgeEventPayload[],
  warnings: Array<Record<string, unknown>>,
  serverOverrides: Partial<SessionContext["server"]> = {},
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
      ...serverOverrides,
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
  serverOverrides: Partial<SessionContext["server"]> = {},
) {
  state.handlers.clear();
  state.wsHandlers.clear();
  const session = new BaileysWhatsAppAdapter().createSession(
    context(events, warnings, serverOverrides),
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
        kind: "system",
        view_once: true,
        text: "View-once media",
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
        kind: "system",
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

describe("view-once video intake and outbound", () => {
  it("upserts a viewOnceMessageV2 video as kind video with mime and duration", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const uploads: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings, {
      uploadMedia: async (_base, _user, input) => {
        uploads.push(input as unknown as Record<string, unknown>);
        return {
          id: "2f1c0000-0000-4000-8000-000000000099",
          kind: input.kind,
          mime_type: input.mimeType,
          file_name: input.fileName ?? "file.mp4",
          size_bytes: input.buffer.length,
          width: input.width,
          height: input.height,
          duration_ms: input.durationMs,
          thumbnail_available: false,
          view_once: input.viewOnce,
        } as never;
      },
    });
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      const mediaKey = new Uint8Array(32).fill(7);
      handler({
        type: "notify",
        messages: [
          {
            key: {
              remoteJid: DIRECT_JID,
              fromMe: false,
              id: "VIEW-ONCE-VIDEO-1",
            },
            messageTimestamp: 1_800_000_500,
            pushName: "Alice",
            message: {
              viewOnceMessageV2: {
                message: {
                  videoMessage: {
                    mimetype: "video/mp4",
                    seconds: 7,
                    mediaKey,
                    url: "https://mmg.whatsapp.net/v.mp4",
                    directPath: "/v.mp4",
                    viewOnce: true,
                    caption: "secret video caption",
                  },
                },
              },
            },
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);
      const event = messageEvents(events)[0];
      if (event === undefined) throw new Error("missing message event");
      expect(event.data.message).toMatchObject({
        remote_id: "VIEW-ONCE-VIDEO-1",
        kind: "video",
        view_once: true,
        text: "secret video caption",
      });
      expect(event.data.message.media).toMatchObject({
        kind: "video",
        mime_type: "video/mp4",
        duration_ms: 7_000,
        view_once: true,
      });
      expect(uploads).toHaveLength(1);
      expect(uploads[0]).toMatchObject({
        kind: "video",
        mimeType: "video/mp4",
        durationMs: 7_000,
        viewOnce: true,
      });
    } finally {
      await session.stop();
    }
  });

  it("sends a view-once video with viewOnce:true on the wire", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings, {
      fetchMedia: async () => ({
        buffer: Buffer.from([9, 8, 7, 6]),
        contentType: "video/mp4",
      }),
    });
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.send({
        remote_id: DIRECT_JID,
        text: "caption",
        reply_to_remote_id: null,
        view_once: true,
        media: {
          id: "2f1c0000-0000-4000-8000-000000000098",
          kind: "video",
          mime_type: "video/mp4",
          file_name: "clip.mp4",
          view_once: false,
        },
        poll: null,
      });
      const call = socket.sendMessage.mock.calls.at(-1);
      expect(call?.[0]).toBe(DIRECT_JID);
      const content = call?.[1] as Record<string, unknown>;
      expect(content["video"]).toBeInstanceOf(Buffer);
      expect(content["mimetype"]).toBe("video/mp4");
      expect(content["viewOnce"]).toBe(true);
      expect(content["caption"]).toBe("caption");
    } finally {
      await session.stop();
    }
  });
});

describe("quoted view-once privacy", () => {
  it("never forwards inner media or caption when quoting a live view-once photo or video", async () => {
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
            key: { remoteJid: DIRECT_JID, fromMe: false, id: "LIVE-VO-PHOTO" },
            messageTimestamp: 1_800_000_600,
            pushName: "Alice",
            message: {
              viewOnceMessageV2: {
                message: {
                  imageMessage: {
                    mimetype: "image/jpeg",
                    caption: "TOP-SECRET-PHOTO-CAPTION",
                    viewOnce: true,
                    url: "https://mmg.whatsapp.net/p.jpg",
                    directPath: "/p.jpg",
                    // No mediaKey: the archive path fails fast, but the raw
                    // stanza (with caption) is still cached for quoting.
                  },
                },
              },
            },
          },
          {
            key: { remoteJid: DIRECT_JID, fromMe: false, id: "LIVE-VO-VIDEO" },
            messageTimestamp: 1_800_000_601,
            pushName: "Alice",
            message: {
              viewOnceMessageV2: {
                message: {
                  videoMessage: {
                    mimetype: "video/mp4",
                    caption: "TOP-SECRET-VIDEO-CAPTION",
                    viewOnce: true,
                    url: "https://mmg.whatsapp.net/v.mp4",
                    directPath: "/v.mp4",
                  },
                },
              },
            },
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 2);

      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      for (const id of ["LIVE-VO-PHOTO", "LIVE-VO-VIDEO"]) {
        await session.send({
          remote_id: DIRECT_JID,
          text: "reply",
          reply_to_remote_id: id,
          view_once: false,
          media: null,
          poll: null,
        });
        const options = socket.sendMessage.mock.calls.at(-1)?.[2] as
          | {
              quoted?: {
                key: Record<string, unknown>;
                message: Record<string, unknown>;
              };
            }
          | undefined;
        expect(options?.quoted?.key).toMatchObject({
          remoteJid: DIRECT_JID,
          id,
          fromMe: false,
        });
        expect(options?.quoted?.message).toEqual({
          conversation: "View-once media",
        });
        const serialized = JSON.stringify(options?.quoted?.message ?? {});
        expect(serialized).not.toContain("imageMessage");
        expect(serialized).not.toContain("videoMessage");
        expect(serialized).not.toContain("TOP-SECRET");
      }
    } finally {
      await session.stop();
    }
  });
});

describe("replying to cached content-less stubs", () => {
  it("quotes an unavailable view-once stub with a synthetic conversation", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings);
    try {
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      const participant = "420792266256@lid";
      const participantAlt = "420792266256@s.whatsapp.net";
      handler({
        type: "notify",
        messages: [
          {
            key: {
              remoteJid: GROUP_JID,
              fromMe: false,
              id: VIEW_ONCE_ID,
              participant,
              participantAlt,
              isViewOnce: true,
            },
            messageTimestamp: 1_800_000_123,
            pushName: "Alice",
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);

      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.send({
        remote_id: GROUP_JID,
        text: "dík",
        reply_to_remote_id: VIEW_ONCE_ID,
        view_once: false,
        media: null,
        poll: null,
      });
      const call = socket.sendMessage.mock.calls.at(-1);
      expect(call?.[0]).toBe(GROUP_JID);
      const options = call?.[2] as
        | { quoted?: { key: Record<string, unknown>; message: Record<string, unknown> } }
        | undefined;
      expect(options?.quoted?.key).toMatchObject({
        remoteJid: GROUP_JID,
        id: VIEW_ONCE_ID,
        fromMe: false,
        participant,
        participantAlt,
      });
      expect(options?.quoted?.message).toEqual({
        conversation: "View-once media",
      });
      const normalized = normalizeMessageContent(options?.quoted?.message);
      expect(getContentType(normalized)).toBe("conversation");
      if (options?.quoted === undefined) throw new Error("missing quoted");
      // This is the exact Baileys call that used to throw synchronously.
      const built = generateWAMessageFromContent(
        GROUP_JID,
        { conversation: "dík" },
        {
          quoted: options.quoted as never,
          userJid: SENDER_JID,
        },
      );
      expect(
        built.message.extendedTextMessage?.contextInfo?.quotedMessage,
      ).toEqual({ conversation: "View-once media" });
      expect(
        built.message.extendedTextMessage?.contextInfo?.stanzaId,
      ).toBe(VIEW_ONCE_ID);
    } finally {
      await session.stop();
    }
  });

  it("quotes cached entries with missing/null/empty messages safely", async () => {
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
            key: { remoteJid: DIRECT_JID, fromMe: false, id: "MISSING-MSG" },
            messageTimestamp: 1_800_000_200,
          },
          {
            key: { remoteJid: DIRECT_JID, fromMe: false, id: "NULL-MSG" },
            message: null,
            messageTimestamp: 1_800_000_201,
          },
          {
            key: { remoteJid: GROUP_JID, fromMe: false, id: "EMPTY-MSG", participant: SENDER_JID },
            message: {},
            messageTimestamp: 1_800_000_202,
          },
        ],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      for (const [remoteId, id, chat] of [
        ["MISSING-MSG", "MISSING-MSG", DIRECT_JID],
        ["NULL-MSG", "NULL-MSG", DIRECT_JID],
        ["EMPTY-MSG", "EMPTY-MSG", GROUP_JID],
      ] as const) {
        await session.send({
          remote_id: chat,
          text: "reply",
          reply_to_remote_id: id,
          view_once: false,
          media: null,
          poll: null,
        });
        const call = socket.sendMessage.mock.calls.at(-1);
        const options = call?.[2] as
          | { quoted?: { key: Record<string, unknown>; message: Record<string, unknown> } }
          | undefined;
        expect(options?.quoted?.key).toMatchObject({
          remoteJid: chat,
          id: remoteId,
          fromMe: false,
        });
        expect(options?.quoted?.message).toEqual({ conversation: "" });
        expect(
          getContentType(normalizeMessageContent(options?.quoted?.message)),
        ).toBe("conversation");
      }
    } finally {
      await session.stop();
    }
  });

  it("leaves a normal cached quoted message unchanged", async () => {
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
            key: { remoteJid: DIRECT_JID, fromMe: false, id: "NORMAL-MSG" },
            messageTimestamp: 1_800_000_300,
            pushName: "Bob",
            message: { conversation: "ahoj" },
          },
        ],
      });
      await waitFor(() => messageEvents(events).length === 1);

      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.send({
        remote_id: DIRECT_JID,
        text: "nazdar",
        reply_to_remote_id: "NORMAL-MSG",
        view_once: false,
        media: null,
        poll: null,
      });
      const options = socket.sendMessage.mock.calls.at(-1)?.[2] as
        | { quoted?: { key: Record<string, unknown>; message: Record<string, unknown> } }
        | undefined;
      expect(options?.quoted?.key).toMatchObject({
        remoteJid: DIRECT_JID,
        id: "NORMAL-MSG",
        fromMe: false,
      });
      expect(options?.quoted?.message).toEqual({ conversation: "ahoj" });
    } finally {
      await session.stop();
    }
  });

  it("falls back safely when the quoted message is not cached", async () => {
    const events: BridgeEventPayload[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const session = await startedSession(events, warnings);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.send({
        remote_id: DIRECT_JID,
        text: "reply",
        reply_to_remote_id: "NOT-CACHED",
        view_once: false,
        media: null,
        poll: null,
      });
      const options = socket.sendMessage.mock.calls.at(-1)?.[2] as
        | { quoted?: { key: Record<string, unknown>; message: Record<string, unknown> } }
        | undefined;
      expect(options?.quoted).toEqual({
        key: { remoteJid: DIRECT_JID, fromMe: false, id: "NOT-CACHED" },
        message: { conversation: "" },
      });
    } finally {
      await session.stop();
    }
  });
});
