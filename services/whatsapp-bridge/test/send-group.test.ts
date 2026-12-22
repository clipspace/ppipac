import { describe, expect, it, vi } from "vitest";

import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig } from "./helpers.js";

/**
 * The group send bug: `makeWASocket` was given a `cachedGroupMetadata` that
 * answered every known group with `participants: []`. Baileys treats that
 * answer as authoritative (`lib/Socket/messages-send.js`, `isGroupOrStatus`):
 * it skips `groupMetadata(jid)`, so the device list is empty, no
 * `senderKeyDistributionMessage` is built and no `<participants>` nodes are
 * attached. The stanza then carries a lone `<enc type="skmsg">` that no other
 * client — not even our own phone — can decrypt, which renders as "Waiting for
 * this message". 1:1 chats never consult that callback, which is why only
 * groups broke.
 */
const GROUP_JID = "120363041208266147@g.us";
const DIRECT_JID = "420735232768@s.whatsapp.net";
const FAILED_ID = "3EB090C72340AC502C4C1F";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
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
  config: undefined as Record<string, unknown> | undefined,
  socket: undefined as FakeSocket | undefined,
  handlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = (config: Record<string, unknown>) => {
    state.config = config;
    const socket: FakeSocket = {
      ev: {
        on: (event, handler) => {
          state.handlers.set(event, handler);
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
        participants: [{ id: "420792266256@s.whatsapp.net" }],
      })),
      signalRepository: {
        lidMapping: { getPNForLID: vi.fn(async () => null) },
      },
      user: { id: "420792266256@s.whatsapp.net" },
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
  events: BridgeEventPayload[],
  outgoing?: { buffer: Buffer; contentType: string },
) {
  const session = new BaileysWhatsAppAdapter().createSession(context(events, outgoing));
  await session.start();
  return session;
}

describe("group sends go through Baileys' own sendMessage", () => {
  it("does not hand Baileys group metadata it cannot populate", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      // A callback here is authoritative for Baileys; it must be absent so
      // `groupMetadata(jid)` is queried and the sender key is distributed.
      expect(state.config?.cachedGroupMetadata).toBeUndefined();
    } finally {
      await session.stop();
    }
  });

  it("sends a group message through sock.sendMessage, not relayMessage", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.send({
        remote_id: GROUP_JID,
        text: "testuju jestli funguje pipac",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: null,
      });
      // `sendMessage` is where Baileys builds `deviceSentMessage`, fetches the
      // participant devices and attaches the sender-key distribution nodes.
      // Building the proto here instead would skip all of that.
      expect(socket.sendMessage).toHaveBeenCalledWith(
        GROUP_JID,
        { text: "testuju jestli funguje pipac" },
        {},
      );
      expect(socket.relayMessage).not.toHaveBeenCalled();
    } finally {
      await session.stop();
    }
  });

  it("uses the same sendMessage path for a 1:1 chat", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.send({
        remote_id: DIRECT_JID,
        text: "ahoj",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: null,
      });
      expect(socket.sendMessage).toHaveBeenCalledWith(
        DIRECT_JID,
        { text: "ahoj" },
        {},
      );
    } finally {
      await session.stop();
    }
  });

  it("hands a full group's mention list to Baileys unchanged", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      // WhatsApp groups allow up to ~1024 members; the bridge must not trim
      // the list it was given.
      const mentions = Array.from(
        { length: 1024 },
        (_, index) => `${1_000_000 + index}@s.whatsapp.net`,
      );
      await session.send({
        remote_id: GROUP_JID,
        text: "@all ahoj",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: null,
        mentions,
        mention_all: true,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        GROUP_JID,
        { text: "@all ahoj", mentions, mentionAll: true },
        {},
      );
    } finally {
      await session.stop();
    }
  });

  it("passes mentions and mentionAll to captioned document media", async () => {
    const events: BridgeEventPayload[] = [];
    const file = { buffer: Buffer.from("%PDF-1.4"), contentType: "application/pdf" };
    const session = await startedSession(events, file);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      const mentions = ["420792266256@s.whatsapp.net"];
      await session.send({
        remote_id: GROUP_JID,
        text: "@all report attached",
        reply_to_remote_id: null,
        view_once: false,
        media: {
          id: "2f1c0000-0000-4000-8000-000000000125",
          kind: "document",
          mime_type: "application/pdf",
          file_name: "report.pdf",
          view_once: false,
        },
        poll: null,
        mentions,
        mention_all: true,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        GROUP_JID,
        expect.objectContaining({
          document: file.buffer,
          fileName: "report.pdf",
          caption: "@all report attached",
          mentions,
          mentionAll: true,
        }),
        {},
      );
    } finally {
      await session.stop();
    }
  });

  it("sends voice notes as push-to-talk and plain audio as audio files", async () => {
    const events: BridgeEventPayload[] = [];
    const audio = { buffer: Buffer.from([1, 2, 3, 4]), contentType: "audio/ogg" };
    const session = await startedSession(events, audio);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      const media = {
        id: "2f1c0000-0000-4000-8000-000000000124",
        kind: "audio" as const,
        mime_type: "audio/ogg",
        file_name: null,
        view_once: false,
        voice_note: true,
        duration_ms: 5_000,
      };
      await session.send({
        remote_id: DIRECT_JID,
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media,
        poll: null,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        DIRECT_JID,
        expect.objectContaining({
          audio: audio.buffer,
          mimetype: "audio/ogg",
          ptt: true,
          seconds: 5,
        }),
        {},
      );
      await session.send({
        remote_id: DIRECT_JID,
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: { ...media, voice_note: false },
        poll: null,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        DIRECT_JID,
        expect.objectContaining({ ptt: false }),
        {},
      );
    } finally {
      await session.stop();
    }
  });

  it("marks a view-once photo only from the message flag, never the media flag", async () => {
    const events: BridgeEventPayload[] = [];
    const photo = { buffer: Buffer.from([1, 2, 3, 4]), contentType: "image/jpeg" };
    const session = await startedSession(events, photo);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      const media = {
        id: "2f1c0000-0000-4000-8000-000000000123",
        kind: "image" as const,
        mime_type: "image/jpeg",
        file_name: null,
        view_once: false,
        voice_note: false,
        duration_ms: null,
      };
      // The server's message flag is authoritative even when the gallery
      // photo was uploaded without view_once.
      await session.send({
        remote_id: DIRECT_JID,
        text: null,
        reply_to_remote_id: null,
        view_once: true,
        media,
        poll: null,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        DIRECT_JID,
        expect.objectContaining({
          image: photo.buffer,
          mimetype: "image/jpeg",
          viewOnce: true,
        }),
        {},
      );
      // A normal forward of kept view-once media carries the media row's old
      // view_once flag with the message flag false; the message flag wins.
      await session.send({
        remote_id: DIRECT_JID,
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: { ...media, view_once: true },
        poll: null,
      });
      const sent = socket.sendMessage.mock.calls.at(-1)?.[1] as
        | Record<string, unknown>
        | undefined;
      expect(sent).toMatchObject({
        image: photo.buffer,
        mimetype: "image/jpeg",
      });
      expect(sent).not.toHaveProperty("viewOnce");
    } finally {
      await session.stop();
    }
  });
});

describe("a rejected stanza is not a green tick", () => {
  it("turns a 479 ack into a failed receipt", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const handler = state.handlers.get("messages.update");
      if (handler === undefined) throw new Error("messages.update not wired");
      handler([
        {
          key: { remoteJid: GROUP_JID, id: FAILED_ID, fromMe: true },
          update: {
            status: 0, // proto.WebMessageInfo.Status.ERROR
            messageStubParameters: ["479"],
            messageTimestamp: 1_800_000_000,
          },
        },
      ]);
      // The handler resolves the chat id through the LID store first, so it is
      // asynchronous even when no mapping is needed.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const failed = events.find(
        (event) => event.type === "receipt" && event.data.status === "failed",
      );
      expect(failed).toBeDefined();
      if (failed?.type !== "receipt") throw new Error("not a receipt");
      expect(failed.data.message_remote_ids).toEqual([FAILED_ID]);
      expect(failed.data.chat_remote_id).toBe(GROUP_JID);
    } finally {
      await session.stop();
    }
  });
});

describe("outbound addressing follows a known LID→PN twin", () => {
  const LID = "125413296730353@lid";
  const PN = "420602051566@s.whatsapp.net";

  it("uses the PN on send, poll, react, edit, delete, read and typing", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      socket.signalRepository.lidMapping.getPNForLID.mockResolvedValue(PN);

      await session.send({
        remote_id: LID,
        text: "hello",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: null,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        PN,
        { text: "hello" },
        {},
      );

      await session.send({
        remote_id: LID,
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: { question: "Lunch?", options: ["Pizza", "Sushi"] },
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        PN,
        expect.objectContaining({ poll: expect.objectContaining({ name: "Lunch?" }) }),
        {},
      );

      await session.react({
        remote_id: LID,
        message_remote_id: "m1",
        emoji: "👍",
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        PN,
        expect.objectContaining({
          react: expect.objectContaining({
            key: expect.objectContaining({ remoteJid: PN }),
          }),
        }),
      );

      await session.edit({
        remote_id: LID,
        message_remote_id: "m1",
        text: "edited",
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        PN,
        expect.objectContaining({
          edit: expect.objectContaining({ remoteJid: PN }),
        }),
      );

      await session.delete({
        remote_id: LID,
        message_remote_id: "m1",
        for_everyone: true,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        PN,
        expect.objectContaining({
          delete: expect.objectContaining({ remoteJid: PN }),
        }),
      );

      await session.read({ remote_id: LID, message_remote_ids: ["m1"] });
      expect(socket.readMessages).toHaveBeenLastCalledWith([
        { remoteJid: PN, id: "m1" },
      ]);

      await session.typing({ remote_id: LID, is_typing: true });
      expect(socket.sendPresenceUpdate).toHaveBeenLastCalledWith(
        "composing",
        PN,
      );
    } finally {
      await session.stop();
    }
  });

  it("keeps the LID when no PN twin is known", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      socket.signalRepository.lidMapping.getPNForLID.mockResolvedValue(null);
      await session.send({
        remote_id: LID,
        text: "hello",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: null,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(
        LID,
        { text: "hello" },
        {},
      );
    } finally {
      await session.stop();
    }
  });
});
