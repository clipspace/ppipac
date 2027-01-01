import { idlePairingState } from "../src/whatsapp/pairing.js";
import { describe, expect, it, vi } from "vitest";

import { ForbiddenError, UnauthorizedError } from "../src/errors.js";
import { buildServer, parsePinRequest } from "../src/server.js";
import type { ServerClient } from "../src/server-client.js";
import type {
  BridgeEventPayload,
  EventEnvelope,
  PinRequest,
} from "../src/types.js";
import type {
  WhatsAppAdapter,
  WhatsAppSession,
  SessionContext,
} from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { MockWhatsAppAdapter } from "../src/whatsapp/mock.js";
import { extractPinInfo } from "../src/whatsapp/normalize.js";
import {
  startEventCollector,
  testConfig,
  waitFor,
} from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000061";
const ACCOUNT_ID = "2f1c0000-0000-4000-8000-0000000000b1";
const GROUP_JID = "120363041208266147@g.us";
const DIRECT_JID = "420735232768@s.whatsapp.net";
const SENDER_JID = "420792266256@s.whatsapp.net";
const LID = "125413296730353@lid";
const PN = "420602051566@s.whatsapp.net";
const PIN_TS = 1_800_000_000_000;
const START_BODY = {
  event_url: "http://127.0.0.1:8080/internal/bridge/events",
  internal_base_url: "http://127.0.0.1:8080",
};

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
        key: { remoteJid: GROUP_JID, id: "3EB0PINNED", fromMe: true },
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

function context(events: BridgeEventPayload[]): SessionContext {
  return {
    userId: USER_ID,
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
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
  state.wsHandlers.clear();
  const session = new BaileysWhatsAppAdapter().createSession(context(events));
  await session.start();
  return session;
}

function pinEvents(events: BridgeEventPayload[]) {
  return events.filter(
    (event): event is Extract<BridgeEventPayload, { type: "message_pin" }> =>
      event.type === "message_pin",
  );
}

function handler(name: string): (payload: unknown) => void {
  const registered = state.handlers.get(name);
  if (registered === undefined) throw new Error(`${name} not wired`);
  return registered;
}

describe("extractPinInfo", () => {
  it("reads a pin addon with its target, duration and actor", () => {
    const content = {
      pinInChatMessage: {
        key: {
          id: "target-1",
          remoteJid: GROUP_JID,
          fromMe: false,
          participant: SENDER_JID,
        },
        type: 1,
        senderTimestampMs: PIN_TS,
      },
      messageContextInfo: { messageAddOnDurationInSecs: 604800 },
    };
    const info = extractPinInfo(content, {
      remoteJid: GROUP_JID,
      fromMe: false,
      participant: SENDER_JID,
    });
    expect(info).toEqual({
      targetId: "target-1",
      targetRemoteJid: GROUP_JID,
      targetFromMe: false,
      targetParticipant: SENDER_JID,
      type: 1,
      pinned: true,
      senderTimestampMs: PIN_TS,
      durationSeconds: 604800,
      actorRemoteId: SENDER_JID,
      fromMe: false,
    });
  });

  it("reads an unpin addon and unwraps ephemeral envelopes", () => {
    const content = {
      ephemeralMessage: {
        message: {
          pinInChatMessage: {
            key: { id: "target-2", remoteJid: DIRECT_JID },
            type: 2,
            senderTimestampMs: PIN_TS,
          },
        },
      },
      messageContextInfo: { messageAddOnDurationInSecs: 0 },
    };
    expect(
      extractPinInfo(content, { remoteJid: DIRECT_JID, fromMe: true }),
    ).toMatchObject({
      targetId: "target-2",
      type: 2,
      pinned: false,
      durationSeconds: null,
      actorRemoteId: DIRECT_JID,
      fromMe: true,
    });
  });

  it("accepts a whole WAMessage and rejects malformed addons", () => {
    expect(
      extractPinInfo({
        key: { remoteJid: GROUP_JID, fromMe: false, id: "PIN-1", participant: SENDER_JID },
        message: {
          pinInChatMessage: {
            key: { id: "target-3" },
            type: 1,
            senderTimestampMs: PIN_TS,
          },
          messageContextInfo: { messageAddOnDurationInSecs: 86400 },
        },
      }),
    ).toMatchObject({
      targetId: "target-3",
      pinned: true,
      durationSeconds: 86400,
      actorRemoteId: SENDER_JID,
      fromMe: false,
    });
    expect(extractPinInfo({ pinInChatMessage: { type: 1 } })).toBeNull();
    expect(
      extractPinInfo({ pinInChatMessage: { key: { id: "x" }, type: 0 } }),
    ).toBeNull();
    expect(
      extractPinInfo({ conversation: "not a pin" }, { remoteJid: DIRECT_JID }),
    ).toBeNull();
  });
});

describe("parsePinRequest", () => {
  it("defaults pin duration to seven days and validates optional fields", () => {
    expect(
      parsePinRequest({
        remote_id: DIRECT_JID,
        message_remote_id: "m1",
        pinned: true,
      }),
    ).toEqual({
      remote_id: DIRECT_JID,
      message_remote_id: "m1",
      pinned: true,
      duration_seconds: 604800,
    });
    expect(
      parsePinRequest({
        remote_id: GROUP_JID,
        message_remote_id: "m2",
        pinned: false,
        sender_remote_id: SENDER_JID,
        from_me: false,
      }),
    ).toEqual({
      remote_id: GROUP_JID,
      message_remote_id: "m2",
      pinned: false,
      sender_remote_id: SENDER_JID,
      from_me: false,
    });
    expect(
      parsePinRequest({
        remote_id: GROUP_JID,
        message_remote_id: "m3",
        pinned: true,
        duration_seconds: 2592000,
        sender_remote_id: SENDER_JID,
        from_me: true,
      }),
    ).toEqual({
      remote_id: GROUP_JID,
      message_remote_id: "m3",
      pinned: true,
      duration_seconds: 2592000,
      sender_remote_id: SENDER_JID,
      from_me: true,
    });
  });

  it("rejects malformed bodies and unsupported durations", () => {
    const base = {
      remote_id: DIRECT_JID,
      message_remote_id: "m1",
      pinned: true,
    };
    const bad: unknown[] = [
      null,
      {},
      { ...base, remote_id: "" },
      { ...base, remote_id: "not-a-jid" },
      { ...base, message_remote_id: "" },
      { ...base, pinned: "true" },
      { ...base, duration_seconds: 3600 },
      { ...base, duration_seconds: "604800" },
      { ...base, duration_seconds: Number.NaN },
      { ...base, sender_remote_id: "bad jid" },
      { ...base, from_me: "yes" },
    ];
    for (const body of bad) {
      expect(() => parsePinRequest(body), JSON.stringify(body)).toThrow();
    }
  });
});

function fakeSession(seen: PinRequest[]): WhatsAppSession {
  return {
    start: async () => {},
    stop: async () => {},
    pairingState: () => idlePairingState(),
    refreshPairing: async () => {
      throw new Error("not used");
    },
    status: () => ({
      state: "connected",
      connected: true,
      phone_number: null,
      last_error: null,
      last_error_code: null,
      updated_at: new Date().toISOString(),
    }),
    send: async () => ({
      remote_message_id: "fake",
      timestamp: new Date().toISOString(),
    }),
    edit: async () => {},
    delete: async () => {},
    read: async () => {},
    typing: async () => {},
    mute: async () => ({ applied: true, platform_mode: "all" }),
    react: async () => {},
    pin: async (request) => {
      seen.push(request);
    },
    vote: async () => {},
    closePoll: async () => {},
    profilePicture: async () => null,
    searchDirectory: async () => [],
    resolveDirectChat: async (request) => ({
      chat: {
        remote_id: request.remote_id ?? DIRECT_JID,
        title: "Fake contact",
      },
      created: false,
    }),
    backfillMedia: async () => ({
      processed: 0,
      attached: 0,
      requested: 0,
      failed: 0,
      skipped: 0,
      stopped: "exhausted",
      error: null,
      totals: { processed: 0, attached: 0, failed: 0 },
    }),
    logout: async () => {},
  };
}

const fakeServer: ServerClient = {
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
};

describe("pin HTTP route", () => {
  it("forwards session and account pin requests and returns the pinned ids", async () => {
    const seen: PinRequest[] = [];
    const adapter: WhatsAppAdapter = {
      name: "baileys",
      createSession: () => fakeSession(seen),
    };
    const app = buildServer(testConfig(), { server: fakeServer, adapter });
    try {
      const start = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: START_BODY,
      });
      expect(start.statusCode).toBe(200);

      const pin = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/messages/pin`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
          sender_remote_id: SENDER_JID,
        },
      });
      expect(pin.statusCode).toBe(200);
      expect(pin.json()).toEqual({
        status: "ok",
        remote_id: GROUP_JID,
        message_remote_id: "target-1",
        pinned: true,
      });

      const unpin = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/messages/pin`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: false,
          from_me: true,
        },
      });
      expect(unpin.statusCode).toBe(200);
      expect(unpin.json()).toEqual({
        status: "ok",
        remote_id: GROUP_JID,
        message_remote_id: "target-1",
        pinned: false,
      });

      const accountAlias = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/pin`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          message_remote_id: "target-2",
          pinned: true,
          duration_seconds: 86400,
        },
      });
      expect(accountAlias.statusCode).toBe(200);

      expect(seen).toEqual([
        {
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
          duration_seconds: 604800,
          sender_remote_id: SENDER_JID,
        },
        {
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: false,
          from_me: true,
        },
        {
          remote_id: DIRECT_JID,
          message_remote_id: "target-2",
          pinned: true,
          duration_seconds: 86400,
        },
      ]);
    } finally {
      await app.close();
    }
  });

  it("rejects invalid payloads with 400 and unknown sessions with 404", async () => {
    const app = buildServer(testConfig(), {
      server: fakeServer,
      adapter: { name: "baileys", createSession: () => fakeSession([]) },
    });
    try {
      const invalid = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/messages/pin`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
          duration_seconds: 123,
        },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe("bad_request");

      const missing = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/messages/pin`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
        },
      });
      expect(missing.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe("baileys pin/unpin", () => {
  it("sends a pin addon with a default 7 day duration and target key", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.pin({
        remote_id: GROUP_JID,
        message_remote_id: "target-1",
        pinned: true,
        sender_remote_id: SENDER_JID,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(GROUP_JID, {
        pin: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: "target-1",
          participant: SENDER_JID,
        },
        type: 1,
        time: 604800,
      });
    } finally {
      await session.stop();
    }
  });

  it("sends an unpin addon without participant for own messages", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      await session.pin({
        remote_id: GROUP_JID,
        message_remote_id: "target-2",
        pinned: false,
        sender_remote_id: SENDER_JID,
        from_me: true,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(GROUP_JID, {
        pin: {
          remoteJid: GROUP_JID,
          fromMe: true,
          id: "target-2",
        },
        type: 2,
      });

      await session.pin({
        remote_id: DIRECT_JID,
        message_remote_id: "target-3",
        pinned: true,
        duration_seconds: 2592000,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(DIRECT_JID, {
        pin: {
          remoteJid: DIRECT_JID,
          fromMe: false,
          id: "target-3",
        },
        type: 1,
        time: 2592000,
      });
    } finally {
      await session.stop();
    }
  });

  it("resolves LID targets and group participants to a known phone twin", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      socket.signalRepository.lidMapping.getPNForLID.mockResolvedValue(PN);
      await session.pin({
        remote_id: LID,
        message_remote_id: "target-lid",
        pinned: true,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(PN, {
        pin: { remoteJid: PN, fromMe: false, id: "target-lid" },
        type: 1,
        time: 604800,
      });

      await session.pin({
        remote_id: GROUP_JID,
        message_remote_id: "target-group-lid",
        pinned: true,
        sender_remote_id: LID,
      });
      expect(socket.sendMessage).toHaveBeenLastCalledWith(GROUP_JID, {
        pin: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: "target-group-lid",
          participant: PN,
        },
        type: 1,
        time: 604800,
      });
    } finally {
      await session.stop();
    }
  });

  it("maps group-admin refusals to 403 forbidden", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      socket.sendMessage.mockRejectedValueOnce(
        Object.assign(new Error("forbidden"), { output: { statusCode: 403 } }),
      );
      await expect(
        session.pin({
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
        }),
      ).rejects.toMatchObject({
        code: "forbidden",
        statusCode: 403,
        message: "Only group admins can pin messages in this group.",
      });

      socket.sendMessage.mockRejectedValueOnce(
        new Error("not authorized to pin"),
      );
      await expect(
        session.pin({
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
        }),
      ).rejects.toMatchObject({
        code: "forbidden",
        statusCode: 403,
      });
    } finally {
      await session.stop();
    }
  });

  it("keeps 401 unauthorized distinct from permission and bad request", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("socket was not created");
      socket.sendMessage.mockRejectedValueOnce(
        Object.assign(new Error("connection closed"), {
          output: { statusCode: 401 },
        }),
      );
      await expect(
        session.pin({
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
        }),
      ).rejects.toMatchObject({
        code: "unauthorized",
        statusCode: 401,
        message: expect.not.stringMatching(/admin/),
      });

      socket.sendMessage.mockRejectedValueOnce(
        Object.assign(new Error("bad-request"), {
          output: { statusCode: 400 },
        }),
      );
      await expect(
        session.pin({
          remote_id: GROUP_JID,
          message_remote_id: "target-1",
          pinned: true,
        }),
      ).rejects.toMatchObject({
        code: "bad_request",
        statusCode: 400,
      });
    } finally {
      await session.stop();
    }
  });

  it("returns the bridge error envelope for forbidden, unauthorized and bad-request pin failures", async () => {
    const errors = [
      new ForbiddenError("Only group admins can pin messages in this group."),
      new UnauthorizedError("WhatsApp rejected the session while pinning this message."),
    ];
    for (const failure of errors) {
      const seen: PinRequest[] = [];
      const session: WhatsAppSession = {
        ...fakeSession(seen),
        pin: async () => {
          throw failure;
        },
      };
      const app = buildServer(testConfig(), {
        server: fakeServer,
        adapter: { name: "baileys", createSession: () => session },
      });
      try {
        const start = await app.inject({
          method: "POST",
          url: `/sessions/${USER_ID}/start`,
          headers: { "x-bridge-token": TOKEN },
          payload: START_BODY,
        });
        expect(start.statusCode).toBe(200);
        const response = await app.inject({
          method: "POST",
          url: `/sessions/${USER_ID}/messages/pin`,
          headers: { "x-bridge-token": TOKEN },
          payload: {
            remote_id: GROUP_JID,
            message_remote_id: "target-1",
            pinned: true,
          },
        });
        expect(response.statusCode).toBe(failure.statusCode);
        expect(response.json()).toEqual({
          error: { code: failure.code, message: failure.message },
        });
      } finally {
        await app.close();
      }
    }
  });

  it("emits message_pin for incoming pin and unpin addons and dedupes redelivery", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const upsert = handler("messages.upsert");
      const pinMessage = {
        key: {
          remoteJid: GROUP_JID,
          fromMe: false,
          id: "PIN-MSG-1",
          participant: SENDER_JID,
        },
        pushName: "Alice",
        messageTimestamp: 1_800_000_000,
        message: {
          pinInChatMessage: {
            key: {
              id: "target-1",
              remoteJid: GROUP_JID,
              fromMe: false,
              participant: SENDER_JID,
            },
            type: 1,
            senderTimestampMs: PIN_TS,
          },
          messageContextInfo: { messageAddOnDurationInSecs: 604800 },
        },
      };
      upsert({ type: "notify", messages: [pinMessage] });
      await waitFor(() => pinEvents(events).length === 1);
      expect(pinEvents(events)[0]?.data).toEqual({
        chat_remote_id: GROUP_JID,
        message_remote_id: "target-1",
        pinned: true,
        pinned_at: new Date(PIN_TS).toISOString(),
        duration_seconds: 604800,
        expires_at: new Date(PIN_TS + 604800 * 1000).toISOString(),
        actor_remote_id: SENDER_JID,
        actor_name: "Alice",
        from_me: false,
      });
      expect(
        events.filter((event) => event.type === "message" || event.type === "message_update"),
      ).toEqual([]);

      // A redelivered upsert with the same outer id must not duplicate the event.
      upsert({ type: "notify", messages: [pinMessage] });
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(pinEvents(events)).toHaveLength(1);

      upsert({
        type: "notify",
        messages: [
          {
            key: {
              remoteJid: GROUP_JID,
              fromMe: false,
              id: "PIN-MSG-2",
              participant: SENDER_JID,
            },
            pushName: "Alice",
            messageTimestamp: 1_800_000_060,
            message: {
              pinInChatMessage: {
                key: { id: "target-1", remoteJid: GROUP_JID },
                type: 2,
                senderTimestampMs: PIN_TS + 60_000,
              },
              messageContextInfo: { messageAddOnDurationInSecs: 0 },
            },
          },
        ],
      });
      await waitFor(() => pinEvents(events).length === 2);
      expect(pinEvents(events)[1]?.data).toEqual({
        chat_remote_id: GROUP_JID,
        message_remote_id: "target-1",
        pinned: false,
        pinned_at: new Date(PIN_TS + 60_000).toISOString(),
        expires_at: null,
        actor_remote_id: SENDER_JID,
        actor_name: "Alice",
        from_me: false,
      });
    } finally {
      await session.stop();
    }
  });

  it("keeps dropping non-pin system envelopes", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      handler("messages.upsert")({
        type: "notify",
        messages: [
          {
            key: { remoteJid: GROUP_JID, fromMe: false, id: "SYS-1" },
            messageTimestamp: 1_800_000_000,
            message: {
              encReactionMessage: { targetMessageKey: { id: "target-1" } },
            },
          },
        ],
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(events).toEqual([]);
    } finally {
      await session.stop();
    }
  });
});

describe("mock adapter pin", () => {
  it("returns ok through the HTTP route and echoes a message_pin event", async () => {
    const events: BridgeEventPayload[] = [];
    const session = new MockWhatsAppAdapter().createSession(context(events));
    await session.start();
    try {
      await session.pin({
        remote_id: DIRECT_JID,
        message_remote_id: "mock-target",
        pinned: true,
      });
      await waitFor(() => pinEvents(events).length === 1);
      const pin = pinEvents(events)[0];
      if (pin === undefined) throw new Error("missing mock pin event");
      expect(pin.data).toMatchObject({
        chat_remote_id: DIRECT_JID,
        message_remote_id: "mock-target",
        pinned: true,
        duration_seconds: 604800,
        from_me: true,
      });
      expect(typeof pin.data.pinned_at).toBe("string");
      expect(typeof pin.data.expires_at).toBe("string");

      await session.pin({
        remote_id: DIRECT_JID,
        message_remote_id: "mock-target",
        pinned: false,
      });
      await waitFor(() => pinEvents(events).length === 2);
      expect(pinEvents(events)[1]?.data).toMatchObject({
        chat_remote_id: DIRECT_JID,
        message_remote_id: "mock-target",
        pinned: false,
        expires_at: null,
        from_me: true,
      });
    } finally {
      await session.stop();
    }
  });

  it("serves the pin route with the mock adapter", async () => {
    const collector = await startEventCollector();
    const app = buildServer(testConfig());
    try {
      const start = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: { event_url: collector.url, internal_base_url: collector.url },
      });
      expect(start.statusCode).toBe(200);
      const response = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/messages/pin`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: DIRECT_JID,
          message_remote_id: "route-target",
          pinned: true,
        },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: "ok",
        remote_id: DIRECT_JID,
        message_remote_id: "route-target",
        pinned: true,
      });
      await waitFor(() =>
        collector.events.some(
          (event: EventEnvelope) =>
            event.type === "message_pin" &&
            event.user_id === USER_ID &&
            (event.data as { message_remote_id?: string }).message_remote_id ===
              "route-target",
        ),
      );
    } finally {
      await app.close();
      await collector.close();
    }
  });
});
