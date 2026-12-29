import { afterEach, describe, expect, it, vi } from "vitest";

import { BufferJSON, initAuthCreds } from "baileys";

import type { LoggerLike } from "../src/events.js";
import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import {
  BaileysWhatsAppAdapter,
  isContactAppStateFailure,
} from "../src/whatsapp/baileys.js";
import { testConfig, waitFor } from "./helpers.js";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  ws: { on: (event: string, handler: (payload: unknown) => void) => void };
  sendMessage: ReturnType<typeof vi.fn>;
  groupFetchAllParticipating: ReturnType<typeof vi.fn>;
  resyncAppState: ReturnType<typeof vi.fn>;
  profilePictureUrl: ReturnType<typeof vi.fn>;
  signalRepository: {
    lidMapping: {
      getPNForLID: ReturnType<typeof vi.fn>;
      getPNsForLIDs: ReturnType<typeof vi.fn>;
      storeLIDPNMappings: ReturnType<typeof vi.fn>;
    };
  };
  user: { id: string };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
}

const state = vi.hoisted(() => ({
  socket: undefined as FakeSocket | undefined,
  handlers: new Map<string, (payload: unknown) => void>(),
  socketLogger: undefined as LoggerLike | undefined,
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = (config: { logger?: LoggerLike }) => {
    state.socketLogger = config.logger;
    const socket: FakeSocket = {
      ev: {
        on: (event, handler) => {
          state.handlers.set(event, handler);
        },
      },
      ws: { on: () => {} },
      sendMessage: vi.fn(async () => ({
        key: { remoteJid: "420777000001@s.whatsapp.net", id: "sent", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      groupFetchAllParticipating: vi.fn(async () => ({})),
      resyncAppState: vi.fn(async () => {
        // Baileys emits contacts.upsert when the fresh contact snapshot is
        // applied; simulate that saved address-book name arriving.
        state.handlers.get("contacts.upsert")?.([
          {
            id: "420732938001@s.whatsapp.net",
            name: "Wookie <3",
            notify: "Damian Losos",
            phoneNumber: "+420732938001",
          },
        ]);
      }),
      profilePictureUrl: vi.fn(async () => null),
      signalRepository: {
        lidMapping: {
          getPNForLID: vi.fn(async () => null),
          getPNsForLIDs: vi.fn(async () => []),
          storeLIDPNMappings: vi.fn(async () => {}),
        },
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

function storedAuth(): unknown {
  const creds = initAuthCreds();
  creds.registered = true;
  creds.me = { id: "420792266256@s.whatsapp.net", name: "Me" };
  const keys = {
    "app-state-sync-version": {
      critical_unblock_low: {
        version: 5,
        hash: Buffer.alloc(128, 1),
        indexValueMap: {},
      },
    },
  };
  return JSON.parse(JSON.stringify({ creds, keys }, BufferJSON.replacer));
}

function emit(event: string, payload: unknown): void {
  state.handlers.get(event)?.(payload);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

function context(
  events: BridgeEventPayload[],
  saved: Array<unknown>,
  options: { logger?: LoggerLike } = {},
): SessionContext {
  return {
    userId: "2f1c0000-0000-4000-8000-000000000001",
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig({ credentialSaveDebounceMs: 10 }),
    logger: options.logger ?? {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    server: {
      getCreds: async () => storedAuth(),
      saveCreds: async (_base, _user, payload) => {
        saved.push(payload);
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
      onEvent: (event) => events.push(event),
      onDisconnect: () => {},
    },
  };
}

describe("contact app-state recovery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies only contact collection decryption failures", () => {
    expect(
      isContactAppStateFailure(
        "critical_unblock_low",
        "AppStateProcessingError: decryption failed",
      ),
    ).toBe(true);
    expect(
      isContactAppStateFailure("critical_unblock_low", "decryption failed"),
    ).toBe(true);
    expect(
      isContactAppStateFailure("regular", "decryption failed"),
    ).toBe(false);
    expect(
      isContactAppStateFailure("critical_unblock_low", "network timeout"),
    ).toBe(false);
  });

  it("clears the failed collection version, retries a snapshot and emits the saved name", async () => {
    const events: BridgeEventPayload[] = [];
    const saved: unknown[] = [];
    state.handlers.clear();
    state.socketLogger = undefined;
    const session = new BaileysWhatsAppAdapter().createSession(
      context(events, saved),
    );
    await session.start();
    try {
      emit("connection.update", { connection: "open" });
      await flush();
      expect(state.socketLogger).toBeDefined();

      // Baileys only logs the failed page; the bridge must notice and recover.
      state.socketLogger?.warn(
        {
          err: new Error("AppStateProcessingError: decryption failed"),
          name: "critical_unblock_low",
          attempts: 2,
          version: 5,
        },
        "app-state page failed",
      );

      await waitFor(() =>
        state.socket?.resyncAppState.mock.calls.length === 1,
      );
      expect(state.socket?.resyncAppState).toHaveBeenCalledWith(
        ["critical_unblock_low"],
        false,
      );

      // The stale LTHash version was cleared through the auth store and the
      // save was scheduled; sync keys are untouched.
      await waitFor(() => saved.length > 0);
      const persisted = saved.at(-1) as {
        keys?: Record<string, Record<string, unknown>>;
      };
      const versionBucket =
        persisted.keys?.["app-state-sync-version"] ?? {};
      expect(versionBucket.critical_unblock_low).toBeUndefined();

      // The fresh snapshot contact event carries the saved address-book name
      // and its source to the server.
      await waitFor(() =>
        events.some(
          (event) =>
            event.type === "contacts" &&
            JSON.stringify(event.data).includes("Wookie <3"),
        ),
      );
      const contactEvent = events.find(
        (event) =>
          event.type === "contacts" &&
          JSON.stringify(event.data).includes("Wookie <3"),
      );
      const wire = JSON.stringify(contactEvent);
      expect(wire).toContain('"name_source":"saved"');
      expect(wire).toContain('"saved_name":"Wookie <3"');
      expect(wire).toContain('"notify_name":"Damian Losos"');
    } finally {
      await session.stop();
    }
  });

  it("never downgrades a known saved contact name when a push update arrives", async () => {
    const events: BridgeEventPayload[] = [];
    const saved: unknown[] = [];
    state.handlers.clear();
    state.socketLogger = undefined;
    const session = new BaileysWhatsAppAdapter().createSession(
      context(events, saved),
    );
    await session.start();
    try {
      emit("contacts.upsert", [
        {
          id: "420732938001@s.whatsapp.net",
          name: "Wookie <3",
          phoneNumber: "+420732938001",
        },
      ]);
      await flush();
      events.length = 0;
      // A message push update arrives with the contact's own push name.
      emit("contacts.update", [
        {
          id: "420732938001@s.whatsapp.net",
          notify: "Damian Losos",
        },
      ]);
      await flush();
      const contactEvents = events.filter((event) => event.type === "contacts");
      expect(contactEvents.length).toBeGreaterThan(0);
      const contact = (
        contactEvents[0]?.data as {
          contacts?: Array<Record<string, unknown>>;
        }
      ).contacts?.[0];
      expect(contact).toMatchObject({
        remote_id: "420732938001@s.whatsapp.net",
        name: "Wookie <3",
        name_source: "saved",
        saved_name: "Wookie <3",
        notify_name: "Damian Losos",
      });
    } finally {
      await session.stop();
    }
  });
});
