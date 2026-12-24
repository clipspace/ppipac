import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";

import { BridgeUnavailableError } from "../src/errors.js";
import { buildServer } from "../src/server.js";
import type { ServerClient } from "../src/server-client.js";
import type {
  WhatsAppAdapter,
  WhatsAppSession,
} from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import {
  PROFILE_PICTURE_TIMEOUT_MS,
  ProfilePictureTimeoutError,
  withProfilePictureTimeout,
} from "../src/whatsapp/profile-picture.js";
import {
  startEventCollector,
  testConfig,
  type EventCollector,
} from "./helpers.js";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  sendMessage: ReturnType<typeof vi.fn>;
  onWhatsApp: ReturnType<typeof vi.fn>;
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
        key: {
          remoteJid: "420777000001@s.whatsapp.net",
          id: "3EB0SENT",
          fromMe: true,
        },
        messageTimestamp: 1_800_000_000,
      })),
      onWhatsApp: vi.fn(async () => []),
      profilePictureUrl: vi.fn(async () => undefined),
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

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-0000000000f1";
const REMOTE_ID = "420777111222@s.whatsapp.net";

const apps: FastifyInstance[] = [];
const collectors: EventCollector[] = [];
let lastSession: WhatsAppSession | undefined;

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(collectors.splice(0).map((collector) => collector.close()));
  state.socket = undefined;
  state.handlers.clear();
  lastSession = undefined;
});

function fakeServer(): ServerClient {
  return {
    getCreds: async () => null,
    saveCreds: async () => {},
    deleteCreds: async () => {},
    fetchMedia: async () => {
      throw new BridgeUnavailableError("unused");
    },
    uploadMedia: async () => {
      throw new BridgeUnavailableError("unused");
    },
    listMissingMedia: async () => [],
  };
}

function baileysAdapter(): WhatsAppAdapter {
  const adapter = new BaileysWhatsAppAdapter();
  return {
    name: "baileys",
    createSession: (context) => {
      const session = adapter.createSession(context);
      lastSession = session;
      return session;
    },
  };
}

async function startedApp(): Promise<{
  app: FastifyInstance;
  socket: FakeSocket;
  session: WhatsAppSession;
}> {
  const collector = await startEventCollector();
  collectors.push(collector);
  const app = buildServer(testConfig(), {
    server: fakeServer(),
    adapter: baileysAdapter(),
  });
  apps.push(app);

  const start = await app.inject({
    method: "POST",
    url: `/sessions/${USER_ID}/start`,
    headers: { "x-bridge-token": TOKEN },
    payload: {
      event_url: collector.url,
      internal_base_url: collector.url,
    },
  });
  expect(start.statusCode).toBe(200);
  const socket = state.socket;
  if (socket === undefined) throw new Error("Baileys socket was not created");
  const session = lastSession;
  if (session === undefined) throw new Error("Baileys session was not created");
  return { app, socket, session };
}

function picture(
  app: FastifyInstance,
  userId = USER_ID,
  remoteId = REMOTE_ID,
) {
  return app.inject({
    method: "GET",
    url: `/sessions/${userId}/profile-picture?remote_id=${encodeURIComponent(remoteId)}`,
    headers: { "x-bridge-token": TOKEN },
  });
}

function boom(
  message: string,
  options: { statusCode?: number; data?: unknown } = {},
): Error {
  const error = new Error(message);
  Object.assign(error, {
    isBoom: true,
    data: options.data ?? null,
    output: { statusCode: options.statusCode ?? 500 },
  });
  return error;
}

describe("profile picture error handling", () => {
  it("returns 200 url:null when Baileys resolves undefined or null", async () => {
    const { app, socket } = await startedApp();
    socket.profilePictureUrl.mockResolvedValueOnce(undefined);
    const noPhoto = await picture(app);
    expect(noPhoto.statusCode).toBe(200);
    expect(noPhoto.json()).toEqual({ remote_id: REMOTE_ID, url: null });

    socket.profilePictureUrl.mockResolvedValueOnce(null);
    const empty = await picture(app);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ remote_id: REMOTE_ID, url: null });

    expect(socket.profilePictureUrl).toHaveBeenNthCalledWith(
      1,
      REMOTE_ID,
      "image",
      PROFILE_PICTURE_TIMEOUT_MS,
    );
    expect(PROFILE_PICTURE_TIMEOUT_MS).toBeGreaterThanOrEqual(8_000);
    expect(PROFILE_PICTURE_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("returns the URL when Baileys finds a profile picture", async () => {
    const { app, socket } = await startedApp();
    const url = "https://pps.whatsapp.net/v/t61.24694-24/photo.jpg";
    socket.profilePictureUrl.mockResolvedValueOnce(url);
    const response = await picture(app);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ remote_id: REMOTE_ID, url });
  });

  it("trims URLs and treats empty or non-http(s) values as null", async () => {
    const { app, socket } = await startedApp();
    const url = "https://pps.whatsapp.net/v/t61.24694-24/photo.jpg";
    for (const [value, expected] of [
      ["   ", null],
      [`  ${url}  `, url],
      ["javascript:alert(1)", null],
      ["not a url", null],
    ] as const) {
      socket.profilePictureUrl.mockResolvedValueOnce(value);
      const response = await picture(app);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        remote_id: REMOTE_ID,
        url: expected,
      });
    }
  });

  it("maps an explicit IQ 404 item-not-found to 200 url:null", async () => {
    const { app, socket } = await startedApp();
    // Baileys' assertNodeErrorFree wraps the IQ error code in `data` while
    // Boom keeps its default statusCode (500).
    socket.profilePictureUrl.mockRejectedValueOnce(
      boom("item-not-found", { data: 404, statusCode: 500 }),
    );
    const response = await picture(app);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ remote_id: REMOTE_ID, url: null });
  });

  it("accepts numeric-string and nested IQ error codes", async () => {
    const { app, socket } = await startedApp();
    socket.profilePictureUrl.mockRejectedValueOnce(
      boom("item-not-found", { data: "404", statusCode: 500 }),
    );
    const stringNoPhoto = await picture(app);
    expect(stringNoPhoto.statusCode).toBe(200);
    expect(stringNoPhoto.json()).toEqual({ remote_id: REMOTE_ID, url: null });

    socket.profilePictureUrl.mockRejectedValueOnce(
      boom("item-not-found", {
        data: { attrs: { code: "404", text: "item-not-found" } },
        statusCode: 500,
      }),
    );
    const nestedNoPhoto = await picture(app);
    expect(nestedNoPhoto.statusCode).toBe(200);
    expect(nestedNoPhoto.json()).toEqual({ remote_id: REMOTE_ID, url: null });
  });

  it("maps a timeout to 502 bridge_unavailable", async () => {
    const { app, socket } = await startedApp();
    socket.profilePictureUrl.mockRejectedValueOnce(
      boom("Timed Out", { statusCode: 408 }),
    );
    const response = await picture(app);
    expect(response.statusCode).toBe(502);
    expect(response.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: expect.any(String),
    });

    // A plain timeout or dropped connection has no Boom status but is still
    // transient and must not look like "no photo".
    socket.profilePictureUrl.mockRejectedValueOnce(new Error("Timed Out"));
    const plainTimeout = await picture(app);
    expect(plainTimeout.statusCode).toBe(502);
    expect(plainTimeout.json().error.code).toBe("bridge_unavailable");

    socket.profilePictureUrl.mockRejectedValueOnce(
      new Error("Connection closed: stream error"),
    );
    const dropped = await picture(app);
    expect(dropped.statusCode).toBe(502);
    expect(dropped.json().error.code).toBe("bridge_unavailable");
  });

  it("bounds the whole Baileys call with 502 when it never resolves", async () => {
    const { app, socket } = await startedApp();
    socket.profilePictureUrl.mockImplementationOnce(
      () => new Promise<string | undefined>(() => {}),
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = picture(app);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(PROFILE_PICTURE_TIMEOUT_MS);
      const response = await pending;
      expect(response.statusCode).toBe(502);
      expect(response.json().error).toMatchObject({
        code: "bridge_unavailable",
        message: expect.any(String),
      });
      expect(socket.profilePictureUrl).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("maps a disconnected socket to 502 bridge_unavailable", async () => {
    const { app, session } = await startedApp();
    // Stop the session directly so the manager still routes to this adapter
    // while Baileys' requireSocket() has no live socket.
    await session.stop();
    const response = await picture(app);
    expect(response.statusCode).toBe(502);
    expect(response.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: expect.any(String),
    });
  });

  it("maps a WhatsApp rate limit to 429 rate_limited", async () => {
    const { app, socket } = await startedApp();
    socket.profilePictureUrl.mockRejectedValueOnce(
      boom("rate-overlimit", { statusCode: 429 }),
    );
    const response = await picture(app);
    expect(response.statusCode).toBe(429);
    expect(response.json().error).toMatchObject({
      code: "rate_limited",
      message: expect.any(String),
    });

    // Actual IQ rate-limit shape: Boom keeps statusCode 500 and carries 429
    // only in `data`, either numeric or as a string.
    for (const data of [429, "429"]) {
      socket.profilePictureUrl.mockRejectedValueOnce(
        boom("rate-overlimit", { data, statusCode: 500 }),
      );
      const iqLimit = await picture(app);
      expect(iqLimit.statusCode).toBe(429);
      expect(iqLimit.json().error.code).toBe("rate_limited");
    }

    socket.profilePictureUrl.mockRejectedValueOnce(new Error("rate limit hit"));
    const plain = await picture(app);
    expect(plain.statusCode).toBe(429);
    expect(plain.json().error.code).toBe("rate_limited");
  });

  it("accepts valid WhatsApp JID variants", async () => {
    const { app } = await startedApp();
    const valid = [
      "420777111222@s.whatsapp.net",
      "420777111222:61@s.whatsapp.net",
      "420777111222@c.us",
      "123456789012345@lid",
      "123456789012345@hosted.lid",
      "12345@hosted",
      "120363041208266147@g.us",
      "1234567890-1234567890@g.us",
      "status@broadcast",
      "1234567890@broadcast",
      "120363041208266147@newsletter",
    ];
    for (const remoteId of valid) {
      const response = await picture(app, USER_ID, remoteId);
      expect(response.statusCode, remoteId).toBe(200);
      expect(response.json()).toEqual({ remote_id: remoteId, url: null });
    }
  });

  it("rejects malformed remote_ids with 400 invalid_request", async () => {
    const app = buildServer(testConfig(), {
      server: fakeServer(),
      adapter: baileysAdapter(),
    });
    apps.push(app);
    const malformed = [
      "abc",
      "foo@bar",
      "123@bad",
      "123:abc@s.whatsapp.net",
      "123:@s.whatsapp.net",
      "123:1:2@s.whatsapp.net",
      "abc@s.whatsapp.net",
      "@s.whatsapp.net",
      "123@",
      "abc@g.us",
      "123:1@g.us",
      "abc@broadcast",
      "abc@newsletter",
      "123.456@newsletter",
      "123 @s.whatsapp.net",
      "123@s.whatsapp.net ",
    ];
    for (const remoteId of malformed) {
      const response = await picture(app, USER_ID, remoteId);
      expect(response.statusCode, remoteId).toBe(400);
      expect(response.json().error, remoteId).toMatchObject({
        code: "invalid_request",
        message: expect.any(String),
      });
    }
  });

  it("returns 400 bad_request for missing, empty or overlong remote_id", async () => {
    const app = buildServer(testConfig(), {
      server: fakeServer(),
      adapter: baileysAdapter(),
    });
    apps.push(app);
    const urls = [
      `/sessions/${USER_ID}/profile-picture`,
      `/sessions/${USER_ID}/profile-picture?remote_id=`,
      `/sessions/${USER_ID}/profile-picture?remote_id=${"1".repeat(257)}`,
    ];
    for (const url of urls) {
      const response = await app.inject({
        method: "GET",
        url,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(response.statusCode, url).toBe(400);
      expect(response.json().error, url).toMatchObject({
        code: "bad_request",
        message: expect.any(String),
      });
    }
  });

  it("returns 404 not_found for an inactive session", async () => {
    const { app } = await startedApp();
    const stop = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(stop.statusCode).toBe(200);
    const response = await picture(app);
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("not_found");
  });

  it("returns 404 not_found when the session is missing", async () => {
    const app = buildServer(testConfig(), {
      server: fakeServer(),
      adapter: baileysAdapter(),
    });
    apps.push(app);
    const response = await picture(
      app,
      "2f1c0000-0000-4000-8000-0000000000f9",
    );
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("not_found");
  });

  it("clears its timer when work settles", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    try {
      await expect(
        withProfilePictureTimeout(Promise.resolve("ok"), 50),
      ).resolves.toBe("ok");
      expect(clearSpy).toHaveBeenCalledTimes(1);
    } finally {
      clearSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("ignores a late rejection after timeout and clears the timer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    let rejectWork: (reason: unknown) => void = () => {};
    const work = new Promise<string>((_resolve, reject) => {
      rejectWork = reject;
    });
    try {
      const raced = withProfilePictureTimeout(work, 50);
      const outcome = raced.then(
        () => ({ kind: "resolved" as const }),
        (error: unknown) => ({ kind: "rejected" as const, error }),
      );
      await vi.advanceTimersByTimeAsync(50);
      const result = await outcome;
      expect(result.kind).toBe("rejected");
      if (result.kind === "rejected") {
        expect(result.error).toBeInstanceOf(ProfilePictureTimeoutError);
      }
      expect(clearSpy).toHaveBeenCalled();

      rejectWork(new Error("late failure"));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      clearSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
