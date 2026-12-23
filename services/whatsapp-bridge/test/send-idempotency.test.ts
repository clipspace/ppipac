import { describe, expect, it, vi } from "vitest";

import { SendIdempotency, SEND_DEDUPE_TTL_MS } from "../src/send-idempotency.js";
import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { testConfig } from "./helpers.js";

const GROUP_JID = "120363041208266147@g.us";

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

function context(events: BridgeEventPayload[]): SessionContext {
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

async function startedSession(events: BridgeEventPayload[]) {
  state.handlers.clear();
  const session = new BaileysWhatsAppAdapter().createSession(context(events));
  await session.start();
  return session;
}

function sendRequest(client_id?: string, text = "hello") {
  return {
    remote_id: GROUP_JID,
    text,
    reply_to_remote_id: null,
    view_once: false,
    media: null,
    poll: null,
    ...(client_id === undefined ? {} : { client_id }),
  };
}

describe("outbound send client_id idempotency", () => {
  it("coalesces concurrent sends with the same client_id into one socket send", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      let release: (() => void) | undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      socket.sendMessage.mockImplementation(async () => {
        await gate;
        return {
          key: { remoteJid: GROUP_JID, id: "3EB0SAMEID", fromMe: true },
          messageTimestamp: 1_800_000_000,
        };
      });

      const first = session.send(sendRequest("same-key"));
      const second = session.send(sendRequest("same-key"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      release?.();
      const [one, two] = await Promise.all([first, second]);
      expect(one.remote_message_id).toBe("3EB0SAMEID");
      expect(two.remote_message_id).toBe("3EB0SAMEID");
      expect(socket.sendMessage).toHaveBeenCalledTimes(1);
    } finally {
      await session.stop();
    }
  });

  it("returns the recent result for a retry without sending again", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      const first = await session.send(sendRequest("retry-key"));
      const retry = await session.send(sendRequest("retry-key"));
      expect(retry.remote_message_id).toBe(first.remote_message_id);
      expect(socket.sendMessage).toHaveBeenCalledTimes(1);

      await session.send(sendRequest("other-key"));
      expect(socket.sendMessage).toHaveBeenCalledTimes(2);
    } finally {
      await session.stop();
    }
  });

  it("does not cache a failed send so a real retry can try again", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      socket.sendMessage
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValueOnce({
          key: { remoteJid: GROUP_JID, id: "3EB0RETRYOK", fromMe: true },
          messageTimestamp: 1_800_000_000,
        });
      await expect(session.send(sendRequest("fail-then-ok"))).rejects.toThrow("boom");
      const retried = await session.send(sendRequest("fail-then-ok"));
      expect(retried.remote_message_id).toBe("3EB0RETRYOK");
      expect(socket.sendMessage).toHaveBeenCalledTimes(2);
    } finally {
      await session.stop();
    }
  });

  it("stamps the sender client_id on the outbound echo event", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket not created");
      socket.sendMessage.mockResolvedValueOnce({
        key: { remoteJid: GROUP_JID, id: "3EB0ECHOID", fromMe: true },
        messageTimestamp: 1_800_000_000,
      });
      await session.send(sendRequest("echo-key", "echo me"));
      const handler = state.handlers.get("messages.upsert");
      if (handler === undefined) throw new Error("messages.upsert not wired");
      handler({
        type: "notify",
        messages: [
          {
            key: {
              remoteJid: GROUP_JID,
              fromMe: true,
              id: "3EB0ECHOID",
              participant: "420792266256@s.whatsapp.net",
            },
            messageTimestamp: 1_800_000_000,
            message: { conversation: "echo me" },
          },
        ],
      });
      await vi.waitFor(() => {
        expect(events.some((event) => event.type === "message")).toBe(true);
      });
      const echo = events.find((event) => event.type === "message");
      if (echo === undefined || echo.type !== "message") throw new Error("no echo");
      expect(echo.data.message.direction).toBe("outgoing");
      expect(echo.data.message.client_id).toBe("echo-key");
      expect(echo.data.raw_metadata?.["client_id"]).toBe("echo-key");
    } finally {
      await session.stop();
    }
  });

  it("leaves echoes without a known client_id unchanged", async () => {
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
              fromMe: true,
              id: "3EB0UNKNOWN",
              participant: "420792266256@s.whatsapp.net",
            },
            messageTimestamp: 1_800_000_000,
            message: { conversation: "no key" },
          },
        ],
      });
      await vi.waitFor(() => {
        expect(events.some((event) => event.type === "message")).toBe(true);
      });
      const echo = events.find((event) => event.type === "message");
      if (echo === undefined || echo.type !== "message") throw new Error("no echo");
      expect(echo.data.message.client_id).toBeUndefined();
      expect(echo.data.raw_metadata?.["client_id"]).toBeUndefined();
    } finally {
      await session.stop();
    }
  });
});

describe("SendIdempotency memory bounds", () => {
  it("expires old results and remote mappings", async () => {
    let now = 1_000;
    const dedupe = new SendIdempotency({
      ttlMs: SEND_DEDUPE_TTL_MS,
      maxEntries: 2,
      now: () => now,
    });
    const calls = vi.fn(async () => ({
      remote_message_id: "remote-1",
      timestamp: "2026-01-01T00:00:00Z",
    }));
    await dedupe.run("chat", "key", calls);
    expect(await dedupe.run("chat", "key", calls)).toEqual(
      await dedupe.run("chat", "key", calls),
    );
    expect(dedupe.clientIdForRemote("remote-1")).toBe("key");
    expect(calls).toHaveBeenCalledTimes(1);

    now += SEND_DEDUPE_TTL_MS + 1;
    expect(dedupe.clientIdForRemote("remote-1")).toBeUndefined();
    await dedupe.run("chat", "key", async () => ({
      remote_message_id: "remote-2",
      timestamp: "2026-01-01T00:00:01Z",
    }));
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("evicts the oldest entries over the configured cap", async () => {
    const dedupe = new SendIdempotency({ maxEntries: 2 });
    for (const key of ["a", "b", "c"]) {
      await dedupe.run("chat", key, async () => ({
        remote_message_id: `remote-${key}`,
        timestamp: "2026-01-01T00:00:00Z",
      }));
    }
    expect(dedupe.clientIdForRemote("remote-a")).toBeUndefined();
    expect(dedupe.clientIdForRemote("remote-b")).toBe("b");
    expect(dedupe.clientIdForRemote("remote-c")).toBe("c");
  });
});
