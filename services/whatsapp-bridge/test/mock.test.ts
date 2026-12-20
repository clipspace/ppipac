import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import type { BridgeEventDataMap, EventEnvelope } from "../src/types.js";
import { startEventCollector, testConfig, waitFor } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000010";

let app: ReturnType<typeof buildServer>;
let collector: Awaited<ReturnType<typeof startEventCollector>>;

beforeAll(async () => {
  app = buildServer(testConfig());
  collector = await startEventCollector();
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

function isType<T extends keyof BridgeEventDataMap>(
  event: EventEnvelope,
  type: T,
): event is EventEnvelope<T> {
  return event.type === type;
}

describe("mock adapter through Fastify inject", () => {
  it("pairs, reports connected, and echoes a sent message", async () => {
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
    expect(start.json().state).toBe("pairing");

    await waitFor(() => collector.events.some((event) => isType(event, "qr")));

    await waitFor(() =>
      collector.events.some(
        (event) => isType(event, "connection") && event.data.state === "connected",
      ),
    );

    const status = await app.inject({
      method: "GET",
      url: `/sessions/${USER_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({
      state: "connected",
      connected: true,
      phone_number: "+15550000000",
    });

    const send = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: "hello from the mock",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
      },
    });
    expect(send.statusCode).toBe(200);
    expect(send.json().remote_message_id).toMatch(/^mock-/);
    expect(send.json().timestamp).toEqual(expect.any(String));

    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "message") &&
          event.data.message.text === "hello from the mock",
      ),
    );

    const echo = collector.events.find(
      (event) =>
        isType(event, "message") &&
        event.data.message.text === "hello from the mock",
    );
    expect(echo).toBeDefined();
    if (echo === undefined || !isType(echo, "message")) {
      throw new Error("missing echo event");
    }
    expect(echo.user_id).toBe(USER_ID);
    expect(echo.account_id).toBeNull();
    expect(echo.source).toBe("whatsapp");
    expect(echo.event_id).toEqual(expect.any(String));
    expect(echo.data.message).toMatchObject({
      direction: "incoming",
      kind: "text",
      view_once: false,
      sender_remote_id: "15551234567@s.whatsapp.net",
    });

    const stop = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(stop.statusCode).toBe(200);
    expect(stop.json().state).toBe("disconnected");
  });

  it("rejects a media backfill on an inactive session", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/sessions/2f1c0000-0000-4000-8000-0000000000ff/media/backfill",
      headers: { "x-bridge-token": TOKEN },
      payload: { limit: 20 },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("not_found");
  });

  it("runs a media backfill on a connected session", async () => {
    const backfillUser = "2f1c0000-0000-4000-8000-0000000000bb";
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${backfillUser}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: collector.url, internal_base_url: collector.url },
    });
    expect(start.statusCode).toBe(200);
    let state = "";
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const status = await app.inject({
        method: "GET",
        url: `/sessions/${backfillUser}/status`,
        headers: { "x-bridge-token": TOKEN },
      });
      state = status.json().state;
      if (state === "connected") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(state).toBe("connected");

    const response = await app.inject({
      method: "POST",
      url: `/sessions/${backfillUser}/media/backfill`,
      headers: { "x-bridge-token": TOKEN },
      payload: { limit: 20 },
    });
    expect(response.statusCode).toBe(200);
    // The fake adapter has no network: it reports a finished, empty pass.
    expect(response.json()).toMatchObject({ processed: 0, stopped: "exhausted" });
  });

  it("returns not_found when sending on an inactive session", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: "nobody home",
        reply_to_remote_id: null,
        view_once: false,
        media: null,
      },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("not_found");
  });
});

describe("mock adapter reactions", () => {
  const REACTION_USER_ID = "2f1c0000-0000-4000-8000-000000000012";

  it("echoes an added and a removed reaction", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${REACTION_USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: collector.url, internal_base_url: collector.url },
    });
    expect(start.statusCode).toBe(200);
    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "connection") &&
          event.data.state === "connected" &&
          event.user_id === REACTION_USER_ID,
      ),
    );

    const add = await app.inject({
      method: "POST",
      url: `/sessions/${REACTION_USER_ID}/messages/react`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "mock-message-1",
        emoji: "👍",
      },
    });
    expect(add.statusCode).toBe(200);

    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "reaction") &&
          event.user_id === REACTION_USER_ID &&
          event.data.message_remote_id === "mock-message-1" &&
          !event.data.remove,
      ),
    );
    const added = collector.events.find(
      (event) =>
        isType(event, "reaction") &&
        event.user_id === REACTION_USER_ID &&
        event.data.message_remote_id === "mock-message-1" &&
        !event.data.remove,
    );
    if (added === undefined || !isType(added, "reaction")) {
      throw new Error("missing added reaction event");
    }
    expect(added.data.emoji).toBe("👍");
    expect(added.data.from_me).toBe(true);

    const remove = await app.inject({
      method: "POST",
      url: `/sessions/${REACTION_USER_ID}/messages/react`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "mock-message-1",
        emoji: "👍",
        remove: true,
      },
    });
    expect(remove.statusCode).toBe(200);

    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "reaction") &&
          event.user_id === REACTION_USER_ID &&
          event.data.message_remote_id === "mock-message-1" &&
          event.data.remove === true,
      ),
    );
    const removed = collector.events.find(
      (event) =>
        isType(event, "reaction") &&
        event.user_id === REACTION_USER_ID &&
        event.data.message_remote_id === "mock-message-1" &&
        event.data.remove === true,
    );
    if (removed === undefined || !isType(removed, "reaction")) {
      throw new Error("missing removed reaction event");
    }
    // Baileys sends an empty reaction text to remove; the server clears the
    // sender's reactions when it sees this shape.
    expect(removed.data.emoji).toBe("");
  });
});

describe("mock adapter voice notes", () => {
  const VOICE_USER_ID = "2f1c0000-0000-4000-8000-000000000011";

  it("echoes a voice note with duration and view-once flags", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${VOICE_USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: collector.url, internal_base_url: collector.url },
    });
    expect(start.statusCode).toBe(200);
    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "connection") &&
          event.data.state === "connected" &&
          event.user_id === VOICE_USER_ID,
      ),
    );

    const send = await app.inject({
      method: "POST",
      url: `/sessions/${VOICE_USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: {
          id: "2f1c0000-0000-4000-8000-000000000099",
          kind: "audio",
          mime_type: "audio/ogg",
          file_name: null,
          view_once: true,
          voice_note: true,
          duration_ms: 7_000,
        },
      },
    });
    expect(send.statusCode).toBe(200);

    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "message") &&
          event.user_id === VOICE_USER_ID &&
          event.data.message.kind === "audio",
      ),
    );
    const echo = collector.events.find(
      (event) =>
        isType(event, "message") &&
        event.user_id === VOICE_USER_ID &&
        event.data.message.kind === "audio",
    );
    if (echo === undefined || !isType(echo, "message")) {
      throw new Error("missing voice note echo");
    }
    expect(echo.data.message.view_once).toBe(true);
    expect(echo.data.message.media).toMatchObject({
      kind: "audio",
      duration_ms: 7_000,
      voice_note: true,
      // Required by the server's MediaRef deserializer.
      view_once: true,
      ephemeral: false,
    });

    // Servers that send `kind: "voice"` with no explicit flag still become a
    // push-to-talk audio note on WhatsApp.
    const voiceKindId = "2f1c0000-0000-4000-8000-000000000098";
    const voiceSend = await app.inject({
      method: "POST",
      url: `/sessions/${VOICE_USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: {
          id: voiceKindId,
          kind: "voice",
          mime_type: "audio/ogg",
          file_name: null,
          view_once: false,
          duration_ms: 2_500,
        },
      },
    });
    expect(voiceSend.statusCode).toBe(200);
    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "message") &&
          event.user_id === VOICE_USER_ID &&
          event.data.message.media?.id === voiceKindId,
      ),
    );
    const voiceEcho = collector.events.find(
      (event) =>
        isType(event, "message") &&
        event.user_id === VOICE_USER_ID &&
        event.data.message.media?.id === voiceKindId,
    );
    if (voiceEcho === undefined || !isType(voiceEcho, "message")) {
      throw new Error("missing voice-kind echo");
    }
    expect(voiceEcho.data.message.media).toMatchObject({
      kind: "audio",
      voice_note: true,
      duration_ms: 2_500,
    });

    await app.inject({
      method: "POST",
      url: `/sessions/${VOICE_USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
  });

  it("hands out a pairing code when the start request names a phone", async () => {
    const phoneUser = "2f1c0000-0000-4000-8000-000000000099";
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${phoneUser}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        event_url: collector.url,
        internal_base_url: collector.url,
        phone_number: "420 777 123 456",
      },
    });
    expect(start.statusCode).toBe(200);

    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "pairing_code") && event.user_id === phoneUser,
      ),
    );
    const code = collector.events.find(
      (event) =>
        isType(event, "pairing_code") && event.user_id === phoneUser,
    );
    if (code === undefined || !isType(code, "pairing_code")) {
      throw new Error("missing pairing code event");
    }
    expect(code.data.code).toBe("MOCK2345");
    expect(code.data.phone_number).toBe("+420777123456");
    expect(Date.parse(code.data.expires_at)).toBeGreaterThan(Date.now());

    const status = await app.inject({
      method: "GET",
      url: `/sessions/${phoneUser}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(status.statusCode).toBe(200);
    // The status carries the machine reason next to the sentence so the app can
    // map a failure instead of matching our wording.
    expect(status.json().last_error_code).toBeNull();

    await app.inject({
      method: "POST",
      url: `/sessions/${phoneUser}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
  });
});
