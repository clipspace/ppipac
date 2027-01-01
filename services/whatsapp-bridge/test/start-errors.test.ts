import { idlePairingState } from "../src/whatsapp/pairing.js";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

import { BridgeUnavailableError, LockedError } from "../src/errors.js";
import { buildServer } from "../src/server.js";
import type { ServerClient } from "../src/server-client.js";
import type { ReactRequest, VoteRequest } from "../src/types.js";
import type {
  WhatsAppAdapter,
  WhatsAppSession,
} from "../src/whatsapp/adapter.js";
import { testConfig } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000020";
const START_BODY = {
  event_url: "http://127.0.0.1:8080/internal/bridge/events",
  internal_base_url: "http://127.0.0.1:8080",
};

const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function fakeSession(): WhatsAppSession {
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
    pin: async () => {},
    vote: async () => {},
    closePoll: async () => {},
    profilePicture: async () => null,
    searchDirectory: async () => [],
    resolveDirectChat: async (request) => ({
      chat: {
        remote_id: request.remote_id ?? "420777000000@s.whatsapp.net",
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

const fakeAdapter: WhatsAppAdapter = {
  name: "baileys",
  createSession: () => fakeSession(),
};

function fakeServer(getCreds: ServerClient["getCreds"]): ServerClient {
  return {
    getCreds,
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

async function startWith(
  getCreds: ServerClient["getCreds"],
): Promise<FastifyInstance> {
  const app = buildServer(testConfig(), {
    server: fakeServer(getCreds),
    adapter: fakeAdapter,
  });
  apps.push(app);
  return app;
}

describe("start credential handling", () => {
  it("maps a locked vault to 423", async () => {
    const app = await startWith(async () => {
      throw new LockedError();
    });
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: START_BODY,
    });
    expect(response.statusCode).toBe(423);
    expect(response.json().error.code).toBe("locked");
  });

  it("maps an unreachable server to 502", async () => {
    const app = await startWith(async () => {
      throw new BridgeUnavailableError("failed to load WhatsApp credentials");
    });
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: START_BODY,
    });
    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe("bridge_unavailable");
  });

  it("starts with fresh credentials when the server returns 404", async () => {
    const app = await startWith(async () => null);
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: START_BODY,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().state).toBe("connected");
  });

  it("forwards explicit replace pairing requests to the adapter", async () => {
    const seen: unknown[] = [];
    const session: WhatsAppSession = {
      ...fakeSession(),
      start: async (options) => {
        seen.push(options);
      },
    };
    const app = buildServer(testConfig(), {
      server: fakeServer(async () => null),
      adapter: { name: "baileys", createSession: () => session },
    });
    apps.push(app);

    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        ...START_BODY,
        phone_number: "+420 777 123 456",
        replace: true,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(seen).toEqual([
      { phoneNumber: "420777123456", replace: true },
    ]);
  });

  it("forwards reaction removal to the adapter", async () => {
    const seen: ReactRequest[] = [];
    const session: WhatsAppSession = {
      ...fakeSession(),
      react: async (request) => {
        seen.push(request);
      },
    };
    const app = buildServer(testConfig(), {
      server: fakeServer(async () => null),
      adapter: { name: "baileys", createSession: () => session },
    });
    apps.push(app);

    const start = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: START_BODY,
    });
    expect(start.statusCode).toBe(200);

    const remove = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/react`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "remote-message-1",
        emoji: "👍",
        remove: true,
      },
    });
    expect(remove.statusCode).toBe(200);

    const add = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/react`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "remote-message-2",
        emoji: "❤️",
      },
    });
    expect(add.statusCode).toBe(200);

    expect(seen).toEqual([
      {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "remote-message-1",
        emoji: "👍",
        remove: true,
      },
      {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "remote-message-2",
        emoji: "❤️",
        remove: false,
      },
    ]);
  });

  it("forwards a native poll ballot to the adapter", async () => {
    const seen: VoteRequest[] = [];
    const session: WhatsAppSession = {
      ...fakeSession(),
      vote: async (request) => {
        seen.push(request);
      },
    };
    const app = buildServer(testConfig(), {
      server: fakeServer(async () => null),
      adapter: { name: "baileys", createSession: () => session },
    });
    apps.push(app);

    const start = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: START_BODY,
    });
    expect(start.statusCode).toBe(200);

    const vote = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/vote`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: ["opt-2"],
      },
    });
    expect(vote.statusCode).toBe(200);
    expect(vote.json()).toEqual({ status: "ok" });

    // An empty ballot is a retraction, and it reaches the adapter unchanged.
    const remove = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/vote`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: [],
      },
    });
    expect(remove.statusCode).toBe(200);

    expect(seen).toEqual([
      {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: ["opt-2"],
        poll_id: null,
      },
      {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: [],
        poll_id: null,
      },
    ]);
  });

  it("rejects malformed native poll ballots before reaching the adapter", async () => {
    const app = buildServer(testConfig());
    apps.push(app);
    const payloads = [
      {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: [""],
      },
      {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: [""],
      },
      {
        remote_id: "1203630@g.us",
        message_remote_id: "wa-poll-1",
        option_ids: [1, 2],
      },
      {
        message_remote_id: "wa-poll-1",
        option_ids: ["opt-1"],
      },
      {
        remote_id: "1203630@g.us",
        option_ids: ["opt-1"],
      },
    ];
    for (const payload of payloads) {
      const vote = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/messages/vote`,
        headers: { "x-bridge-token": TOKEN },
        payload,
      });
      expect(vote.statusCode, JSON.stringify(payload)).toBe(400);
      expect(vote.json().error.code).toBe("bad_request");
    }
  });
});
