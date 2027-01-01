import { generateWAMessageFromContent } from "baileys";
import { describe, expect, it, vi } from "vitest";

import { buildServer } from "../src/server.js";
import type { BridgeEventPayload, BridgeEventDataMap, EventEnvelope } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig, startEventCollector, waitFor } from "./helpers.js";

const GROUP_JID = "120363041208266147@g.us";
const OTHER_GROUP_JID = "120363041208266148@g.us";
const DIRECT_JID = "420735232768@s.whatsapp.net";
const DIRECT_LID = "125413296730353@lid";
const SENDER_JID = "420792266256@s.whatsapp.net";
const SENDER_LID = "998877665544332@lid";
const SELF_JID = "420700000001@s.whatsapp.net";
const SOURCE_ID = "3EB090C72340AC502C4C1F";
const STUB_ID = "3EB090C72340AC502C4C20";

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
        key: { remoteJid: DIRECT_JID, id: "3EB0SENTBYBAILEYS", fromMe: true },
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
        lidMapping: {
          getPNForLID: vi.fn(async () => null),
          getPNsForLIDs: vi.fn(async () => []),
          getLIDsForPNs: vi.fn(async () => []),
          storeLIDPNMappings: vi.fn(async () => {}),
        },
      },
      user: { id: SELF_JID },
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
    downloadMediaMessage: vi.fn(async () => Buffer.from([0, 1, 2, 3])),
  };
});

function context(
  events: BridgeEventPayload[],
  outgoing?: { buffer: Buffer; contentType: string },
): SessionContext {
  return {
    userId: "2f1c0000-0000-4000-8000-000000000001",
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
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
        if (outgoing === undefined) throw new Error("not used");
        return outgoing;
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
  events: BridgeEventPayload[] = [],
  outgoing?: { buffer: Buffer; contentType: string },
) {
  state.handlers.clear();
  state.wsHandlers.clear();
  const session = new BaileysWhatsAppAdapter().createSession(
    context(events, outgoing),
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

function baseRequest(overrides: Record<string, unknown> = {}) {
  return {
    remote_id: DIRECT_JID,
    text: "private reply",
    reply_to_remote_id: SOURCE_ID,
    reply_to_chat_remote_id: GROUP_JID,
    reply_to_participant: SENDER_JID,
    reply_to_snapshot: {
      kind: "text",
      text_snippet: "group message",
      from_me: false,
    },
    view_once: false,
    media: null,
    poll: null,
    ...overrides,
  } as unknown as Parameters<Awaited<ReturnType<typeof startedSession>>["send"]>[0];
}

function lastCall(socket: FakeSocket) {
  const call = socket.sendMessage.mock.calls.at(-1);
  if (call === undefined) throw new Error("sendMessage not called");
  return {
    jid: call[0] as string,
    content: call[1] as Record<string, unknown>,
    options: (call[2] ?? {}) as Record<string, unknown>,
  };
}

async function seedMessage(
  events: BridgeEventPayload[],
  message: Record<string, unknown>,
) {
  const handler = state.handlers.get("messages.upsert");
  if (handler === undefined) throw new Error("messages.upsert not wired");
  const before = messageEvents(events).length;
  handler({ type: "notify", messages: [message] });
  await waitFor(() => messageEvents(events).length > before);
}

describe("native cross-chat quote for private replies", () => {
  it("builds explicit contextInfo from a snapshot on cache miss", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(baseRequest());

      const { jid, content, options } = lastCall(socket);
      expect(jid).toBe(DIRECT_JID);
      expect(content).toEqual({
        text: "private reply",
        contextInfo: {
          stanzaId: SOURCE_ID,
          remoteJid: GROUP_JID,
          participant: SENDER_JID,
          quotedMessage: { conversation: "group message" },
        },
      });
      expect(options).toEqual({});

      // Verify real Baileys protobuf generation accepts the explicit context.
      const built = generateWAMessageFromContent(
        DIRECT_JID,
        {
          extendedTextMessage: {
            text: "private reply",
            contextInfo: content.contextInfo as never,
          },
        },
        { userJid: SELF_JID },
      );
      const contextInfo = built.message.extendedTextMessage?.contextInfo;
      expect(contextInfo).toMatchObject({
        stanzaId: SOURCE_ID,
        remoteJid: GROUP_JID,
        participant: SENDER_JID,
      });
      expect(contextInfo?.quotedMessage?.conversation).toBe("group message");
    } finally {
      await session.stop();
    }
  });

  it("prefers the real cached message payload over the snapshot", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_JID,
        },
        messageTimestamp: 1_800_000_100,
        pushName: "Alice",
        message: { conversation: "cached truth" },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_snapshot: { kind: "text", text_snippet: "stale snapshot" },
        }),
      );
      const { content } = lastCall(socket);
      expect(content["contextInfo"]).toEqual({
        stanzaId: SOURCE_ID,
        remoteJid: GROUP_JID,
        participant: SENDER_JID,
        quotedMessage: { conversation: "cached truth" },
      });
    } finally {
      await session.stop();
    }
  });

  it("lets deleted/view-once snapshots override a usable cached original", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_JID,
        },
        messageTimestamp: 1_800_000_100,
        message: { conversation: "original still cached" },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");

      await session.send(
        baseRequest({
          reply_to_snapshot: {
            deleted: true,
            text_snippet: "original still cached",
          },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "This message was deleted" },
      });
      expect(JSON.stringify(lastCall(socket).content)).not.toContain(
        "original still cached",
      );

      await session.send(
        baseRequest({
          reply_to_snapshot: {
            kind: "image",
            media_kind: "image",
            view_once: true,
            text_snippet: "secret",
          },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "View-once media" },
      });
      expect(JSON.stringify(lastCall(socket).content)).not.toContain("secret");
    } finally {
      await session.stop();
    }
  });

  it("sanitizes cached media and link-preview payloads for cross-chat quotes", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_JID,
        },
        messageTimestamp: 1_800_000_101,
        message: {
          imageMessage: {
            mimetype: "image/jpeg",
            caption: "cached caption",
            url: "https://secret.local/image",
            directPath: "/home/jachym/secret.jpg",
            mediaKey: Buffer.from([1, 2, 3]),
            fileSha256: Buffer.from([4, 5]),
            jpegThumbnail: Buffer.from([6, 7, 8]),
            fileName: "/tmp/secret.jpg",
            contextInfo: { stanzaId: "inner" },
          },
        },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_snapshot: { kind: "text", text_snippet: "snapshot" },
        }),
      );
      const media = lastCall(socket).content;
      expect(media["contextInfo"]).toMatchObject({
        quotedMessage: {
          imageMessage: {
            mimetype: "image/jpeg",
            caption: "cached caption",
          },
        },
      });
      const serialized = JSON.stringify(media);
      for (const secret of [
        "secret.local",
        "/home/jachym",
        "mediaKey",
        "fileSha256",
        "jpegThumbnail",
        "fileName",
        "inner",
      ]) {
        expect(serialized).not.toContain(secret);
      }

      await seedMessage(events, {
        key: {
          remoteJid: OTHER_GROUP_JID,
          fromMe: false,
          id: STUB_ID,
          participant: SENDER_JID,
        },
        messageTimestamp: 1_800_000_102,
        message: {
          extendedTextMessage: {
            text: "link text",
            matchedText: "https://example.test",
            title: "preview title",
            description: "preview description",
            jpegThumbnail: Buffer.from([9, 9, 9]),
            mediaKey: Buffer.from([8, 8]),
            thumbnailDirectPath: "/secret/thumb.jpg",
          },
        },
      });
      await session.send(
        baseRequest({
          reply_to_remote_id: STUB_ID,
          reply_to_chat_remote_id: OTHER_GROUP_JID,
        }),
      );
      const preview = lastCall(socket).content;
      expect(preview["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "link text" },
      });
      const previewJson = JSON.stringify(preview);
      for (const secret of [
        "preview title",
        "preview description",
        "jpegThumbnail",
        "mediaKey",
        "thumbnailDirectPath",
        "/secret/thumb",
      ]) {
        expect(previewJson).not.toContain(secret);
      }
    } finally {
      await session.stop();
    }
  });

  it("does not treat an outgoing remoteJidAlt sender twin as the chat", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: OTHER_GROUP_JID,
          remoteJidAlt: SELF_JID,
          fromMe: true,
          id: SOURCE_ID,
        },
        messageTimestamp: 1_800_000_100,
        message: { conversation: "outgoing secret" },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");

      await session.send(
        baseRequest({
          remote_id: SELF_JID,
          reply_to_chat_remote_id: GROUP_JID,
          reply_to_snapshot: { kind: "text", text_snippet: "safe" },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "safe" },
      });
      expect(JSON.stringify(lastCall(socket).content)).not.toContain(
        "outgoing secret",
      );

      await session.send({
        remote_id: SELF_JID,
        text: "normal self chat reply",
        reply_to_remote_id: SOURCE_ID,
        view_once: false,
        media: null,
        poll: null,
      });
      expect(lastCall(socket).options["quoted"]).toEqual({
        key: { remoteJid: SELF_JID, fromMe: false, id: SOURCE_ID },
        message: { conversation: "" },
      });
    } finally {
      await session.stop();
    }
  });

  it("keeps same-chat replies unchanged and blocks cross-chat cache leaks", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_JID,
        },
        messageTimestamp: 1_800_000_100,
        message: { conversation: "group only" },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");

      // Normal same-chat reply keeps options.quoted and adds no content contextInfo.
      await session.send(
        baseRequest({
          remote_id: GROUP_JID,
          reply_to_chat_remote_id: undefined,
          reply_to_participant: undefined,
          reply_to_snapshot: undefined,
        }),
      );
      const same = lastCall(socket);
      expect(same.content).toEqual({ text: "private reply" });
      expect(same.options["quoted"]).toMatchObject({
        key: {
          remoteJid: GROUP_JID,
          id: SOURCE_ID,
          fromMe: false,
          participant: SENDER_JID,
        },
        message: { conversation: "group only" },
      });

      // A normal reply in another chat must not quote the cached group message.
      await session.send({
        remote_id: DIRECT_JID,
        text: "normal reply",
        reply_to_remote_id: SOURCE_ID,
        view_once: false,
        media: null,
        poll: null,
      });
      const normal = lastCall(socket);
      expect(normal.content).toEqual({ text: "normal reply" });
      expect(normal.options["quoted"]).toEqual({
        key: { remoteJid: DIRECT_JID, fromMe: false, id: SOURCE_ID },
        message: { conversation: "" },
      });

      // Explicit source naming the target chat is still a same-chat reply.
      await session.send(baseRequest({ remote_id: GROUP_JID }));
      const explicitSame = lastCall(socket);
      expect(explicitSame.content).toEqual({ text: "private reply" });
      expect(explicitSame.options["quoted"]).toMatchObject({
        key: { remoteJid: GROUP_JID, id: SOURCE_ID },
        message: { conversation: "group only" },
      });
    } finally {
      await session.stop();
    }
  });

  it("ignores a cached message from a different source chat", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: OTHER_GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_JID,
        },
        messageTimestamp: 1_800_000_100,
        message: { conversation: "wrong chat secret" },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_chat_remote_id: GROUP_JID,
          reply_to_snapshot: { kind: "text", text_snippet: "safe snapshot" },
        }),
      );
      const { content } = lastCall(socket);
      const contextInfo = content["contextInfo"] as Record<string, unknown>;
      expect(contextInfo).toMatchObject({
        remoteJid: GROUP_JID,
        quotedMessage: { conversation: "safe snapshot" },
      });
      expect(JSON.stringify(content)).not.toContain("wrong chat secret");
    } finally {
      await session.stop();
    }
  });

  it("falls back to the snapshot when the cached entry is an empty stub", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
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
              id: STUB_ID,
              participant: SENDER_JID,
            },
            messageTimestamp: 1_800_000_101,
            message: {},
          },
        ],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_remote_id: STUB_ID,
          reply_to_snapshot: { kind: "text", text_snippet: "snapshot fallback" },
        }),
      );
      const { content } = lastCall(socket);
      expect(content["contextInfo"]).toMatchObject({
        stanzaId: STUB_ID,
        quotedMessage: { conversation: "snapshot fallback" },
      });
    } finally {
      await session.stop();
    }
  });

  it("normalizes LID/PN participant aliases and target chat aliases", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      socket.signalRepository.lidMapping.getPNForLID.mockImplementation(
        async (lid: string) => {
          if (lid === SENDER_LID) return SENDER_JID;
          if (lid === DIRECT_LID) return DIRECT_JID;
          return null;
        },
      );
      await session.send(
        baseRequest({
          remote_id: DIRECT_LID,
          reply_to_participant: SENDER_LID,
          reply_to_snapshot: { kind: "text", text_snippet: "alias ok" },
        }),
      );
      const { jid, content } = lastCall(socket);
      expect(jid).toBe(DIRECT_JID);
      expect(content["contextInfo"]).toMatchObject({
        remoteJid: GROUP_JID,
        participant: SENDER_JID,
        quotedMessage: { conversation: "alias ok" },
      });
    } finally {
      await session.stop();
    }
  });

  it("resolves a cached LID participant through the LID/PN mapping store", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_LID,
          participantAlt: SENDER_JID,
        },
        messageTimestamp: 1_800_000_103,
        message: { conversation: "from lid" },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      socket.signalRepository.lidMapping.getPNForLID.mockImplementation(
        async (lid: string) => (lid === SENDER_LID ? SENDER_JID : null),
      );
      await session.send(
        baseRequest({
          reply_to_participant: undefined,
          reply_to_snapshot: { kind: "text", text_snippet: "snapshot" },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toMatchObject({
        participant: SENDER_JID,
        quotedMessage: { conversation: "from lid" },
      });
    } finally {
      await session.stop();
    }
  });

  it("quotes a status@broadcast message in a private reply", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_chat_remote_id: "status@broadcast",
          reply_to_snapshot: { kind: "text", text_snippet: "status text" },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toEqual({
        stanzaId: SOURCE_ID,
        remoteJid: "status@broadcast",
        participant: SENDER_JID,
        quotedMessage: { conversation: "status text" },
      });
    } finally {
      await session.stop();
    }
  });

  it("allows explicit same-chat context on a newsletter without cross-chat quoting", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      const newsletter = "123456789@newsletter";
      await session.send(
        baseRequest({
          remote_id: newsletter,
          reply_to_chat_remote_id: newsletter,
          reply_to_remote_id: "NOT-CACHED",
        }),
      );
      const call = lastCall(socket);
      expect(call.jid).toBe(newsletter);
      expect(call.content).toEqual({ text: "private reply" });
      expect(call.options["quoted"]).toEqual({
        key: { remoteJid: newsletter, fromMe: false, id: "NOT-CACHED" },
        message: { conversation: "" },
      });
    } finally {
      await session.stop();
    }
  });

  it("uses our own JID as participant when quoting our own group message", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_participant: SENDER_JID,
          reply_to_from_me: true,
          reply_to_snapshot: { kind: "text", text_snippet: "mine" },
        }),
      );
      const { content } = lastCall(socket);
      expect(content["contextInfo"]).toMatchObject({
        participant: SELF_JID,
        quotedMessage: { conversation: "mine" },
      });
    } finally {
      await session.stop();
    }
  });

  it("builds safe media/view-once/deleted placeholders without secrets or paths", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");

      await session.send(
        baseRequest({
          reply_to_snapshot: {
            kind: "image",
            text_snippet: "caption snippet",
            media_kind: "image",
            media_mime_type: "image/jpeg",
            url: "https://secret.local/media",
            directPath: "/home/jachym/secret.jpg",
            fileName: "/tmp/secret.jpg",
          },
        }),
      );
      const media = lastCall(socket).content;
      expect(media["contextInfo"]).toMatchObject({
        quotedMessage: {
          imageMessage: { mimetype: "image/jpeg", caption: "caption snippet" },
        },
      });
      const serialized = JSON.stringify(media);
      expect(serialized).not.toContain("secret.local");
      expect(serialized).not.toContain("/home/jachym");
      expect(serialized).not.toContain("fileName");

      await session.send(
        baseRequest({
          reply_to_snapshot: {
            kind: "image",
            media_kind: "image",
            text_snippet: "TOP-SECRET-VIEW-ONCE",
            view_once: true,
          },
        }),
      );
      const viewOnce = lastCall(socket).content;
      expect(viewOnce["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "View-once media" },
      });
      expect(JSON.stringify(viewOnce)).not.toContain("TOP-SECRET");

      await session.send(
        baseRequest({
          reply_to_snapshot: { deleted: true, text_snippet: "gone" },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "This message was deleted" },
      });

      await session.send(
        baseRequest({
          reply_to_snapshot: { kind: "document", media_kind: "document" },
          reply_to_participant: undefined,
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toEqual({
        stanzaId: SOURCE_ID,
        remoteJid: GROUP_JID,
        participant: GROUP_JID,
        quotedMessage: {
          documentMessage: { mimetype: "application/octet-stream" },
        },
      });
    } finally {
      await session.stop();
    }
  });

  it("keeps a cached view-once quote private for cross-chat replies", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      await seedMessage(events, {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: SOURCE_ID,
          participant: SENDER_JID,
          isViewOnce: true,
        },
        messageTimestamp: 1_800_000_102,
        message: {
          viewOnceMessageV2: {
            message: {
              imageMessage: {
                mimetype: "image/jpeg",
                caption: "TOP-SECRET-PHOTO",
                viewOnce: true,
              },
            },
          },
        },
      });
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_snapshot: { kind: "image", text_snippet: "TOP-SECRET-SNAP" },
        }),
      );
      const { content } = lastCall(socket);
      expect(content["contextInfo"]).toMatchObject({
        quotedMessage: { conversation: "View-once media" },
      });
      const serialized = JSON.stringify(content);
      expect(serialized).not.toContain("TOP-SECRET");
      expect(serialized).not.toContain("imageMessage");
    } finally {
      await session.stop();
    }
  });

  it("attaches the quote context to captioned media and polls", async () => {
    const image = { buffer: Buffer.from([1, 2, 3]), contentType: "image/png" };
    const session = await startedSession([], image);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          text: "photo caption",
          media: {
            id: "2f1c0000-0000-4000-8000-000000000123",
            kind: "image",
            mime_type: "image/png",
            file_name: "photo.png",
            view_once: false,
          },
          reply_to_snapshot: { kind: "text", text_snippet: "quoted text" },
        }),
      );
      const media = lastCall(socket);
      expect(media.content).toMatchObject({
        image: image.buffer,
        caption: "photo caption",
        contextInfo: {
          stanzaId: SOURCE_ID,
          remoteJid: GROUP_JID,
          participant: SENDER_JID,
          quotedMessage: { conversation: "quoted text" },
        },
      });
      expect(media.options).toEqual({});

      await session.send(
        baseRequest({
          text: null,
          poll: { question: "Lunch?", options: ["Pizza", "Sushi"] },
          reply_to_snapshot: { kind: "text", text_snippet: "quoted poll reply" },
        }),
      );
      const poll = lastCall(socket);
      expect(poll.content).toMatchObject({
        poll: { name: "Lunch?" },
      });
      expect(poll.content).not.toHaveProperty("contextInfo");
      expect(poll.options).toMatchObject({
        quoted: {
          key: {
            remoteJid: GROUP_JID,
            fromMe: false,
            id: SOURCE_ID,
            participant: SENDER_JID,
          },
          message: { conversation: "quoted poll reply" },
        },
      });
      // Baileys turns this synthetic quoted key into the exact cross-chat
      // contextInfo when it builds the poll stanza.
      const built = generateWAMessageFromContent(
        DIRECT_JID,
        {
          pollCreationMessageV3: {
            name: "Lunch?",
            selectableOptionsCount: 1,
            options: [
              { optionName: "Pizza" },
              { optionName: "Sushi" },
            ],
          },
        },
        {
          userJid: SELF_JID,
          quoted: (poll.options as { quoted: never }).quoted,
        },
      );
      expect(built.message.pollCreationMessageV3?.contextInfo).toMatchObject({
        stanzaId: SOURCE_ID,
        remoteJid: GROUP_JID,
        participant: SENDER_JID,
      });
    } finally {
      await session.stop();
    }
  });

  it("rejects invalid source JID or stanza id and ignores invalid participants", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await expect(
        session.send(baseRequest({ reply_to_chat_remote_id: "not a jid" })),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        session.send(baseRequest({ reply_to_remote_id: "bad id with spaces" })),
      ).rejects.toMatchObject({ statusCode: 400 });
      await session.send(
        baseRequest({
          reply_to_participant: "not a jid",
          reply_to_snapshot: { kind: "text", text_snippet: "ok" },
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toMatchObject({
        participant: GROUP_JID,
        quotedMessage: { conversation: "ok" },
      });
    } finally {
      await session.stop();
    }
  });

  it("handles missing optional fields with a safe empty quote", async () => {
    const session = await startedSession();
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      await session.send(
        baseRequest({
          reply_to_participant: undefined,
          reply_to_snapshot: undefined,
        }),
      );
      expect(lastCall(socket).content["contextInfo"]).toEqual({
        stanzaId: SOURCE_ID,
        remoteJid: GROUP_JID,
        participant: GROUP_JID,
        quotedMessage: { conversation: "" },
      });
    } finally {
      await session.stop();
    }
  });
});

describe("mock bridge accepts cross-chat quote payloads", () => {
  const TOKEN = "test-bridge-token";
  const USER_ID = "2f1c0000-0000-4000-8000-000000000031";

  it("accepts snake and camel keys and echoes a sanitized snapshot", async () => {
    const app = buildServer(testConfig());
    const collector = await startEventCollector();
    try {
      await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          event_url: collector.url,
          internal_base_url: collector.url,
        },
      });
      await waitFor(() =>
        collector.events.some(
          (event) =>
            event.type === "connection" &&
            (event.data as BridgeEventDataMap["connection"]).state === "connected",
        ),
      );

      const snake = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          text: "private reply",
          reply_to_remote_id: SOURCE_ID,
          reply_to_chat_remote_id: GROUP_JID,
          reply_to_participant: SENDER_JID,
          reply_to_snapshot: {
            kind: "text",
            text_snippet: "snapshot text",
            from_me: false,
          },
          view_once: false,
          media: null,
          poll: null,
        },
      });
      expect(snake.statusCode).toBe(200);

      const camel = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          text: "private reply 2",
          reply_to_remote_id: SOURCE_ID,
          replyToChatRemoteId: GROUP_JID,
          replyToParticipant: SENDER_JID,
          replyToSnapshot: {
            kind: "image",
            mediaKind: "image",
            mediaMimeType: "image/jpeg",
            textSnippet: "caption",
            viewOnce: false,
          },
          view_once: false,
          media: null,
          poll: null,
        },
      });
      expect(camel.statusCode).toBe(200);

      const sameChat = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          text: "same chat",
          reply_to_remote_id: SOURCE_ID,
          reply_to_chat_remote_id: DIRECT_JID,
          reply_to_snapshot: { kind: "text", text_snippet: "ignored" },
          view_once: false,
          media: null,
          poll: null,
        },
      });
      expect(sameChat.statusCode).toBe(200);

      const invalidJid = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          text: "bad",
          reply_to_remote_id: SOURCE_ID,
          reply_to_chat_remote_id: "not a jid",
          view_once: false,
          media: null,
          poll: null,
        },
      });
      expect(invalidJid.statusCode).toBe(400);

      const invalidStanza = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          text: "bad",
          reply_to_remote_id: "bad id",
          reply_to_chat_remote_id: GROUP_JID,
          view_once: false,
          media: null,
          poll: null,
        },
      });
      expect(invalidStanza.statusCode).toBe(400);

      await waitFor(
        () =>
          collector.events.filter(
            (event): event is EventEnvelope<"message"> =>
              event.type === "message" &&
              (event.data.message.text === "private reply" ||
                event.data.message.text === "private reply 2" ||
                event.data.message.text === "same chat"),
          ).length === 3,
      );
      const echoes = collector.events.filter(
        (event): event is EventEnvelope<"message"> =>
          event.type === "message" &&
          (event.data.message.text === "private reply" ||
            event.data.message.text === "private reply 2" ||
            event.data.message.text === "same chat"),
      );
      const first = echoes.find(
        (event) => event.data.message.text === "private reply",
      );
      expect(first?.data.message.reply_to_remote_id).toBe(SOURCE_ID);
      expect(first?.data.message.quoted_snapshot).toMatchObject({
        remote_id: SOURCE_ID,
        sender_remote_id: SENDER_JID,
        kind: "text",
        text_snippet: "snapshot text",
      });
      const second = echoes.find(
        (event) => event.data.message.text === "private reply 2",
      );
      expect(second?.data.message.quoted_snapshot).toMatchObject({
        remote_id: SOURCE_ID,
        sender_remote_id: SENDER_JID,
        kind: "image",
        media_kind: "image",
        media_mime_type: "image/jpeg",
        text_snippet: "caption",
      });
      const same = echoes.find(
        (event) => event.data.message.text === "same chat",
      );
      expect(same?.data.message.reply_to_remote_id).toBe(SOURCE_ID);
      expect(same?.data.message.quoted_snapshot).toBeUndefined();
    } finally {
      await app.close();
      await collector.close();
    }
  });
});
