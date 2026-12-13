//Co-created by ai DeepSeek V4.1 Flash 1017
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import type { BridgeEventDataMap, EventEnvelope } from "../src/types.js";
import {
  INDEFINITE_MUTE_SECONDS,
  muteEndTimestamp,
} from "../src/whatsapp/mute.js";
import { startEventCollector, testConfig, waitFor } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000011";
const MISSING_USER_ID = "2f1c0000-0000-4000-8000-000000000012";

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

describe("mute units", () => {
  it("passes an absolute epoch-ms instant, not a duration", () => {
    const now = 1_800_000_000_000;
    // One hour is 3_600_000 ms after `now`, not the number 3_600_000.
    expect(muteEndTimestamp(true, 3_600, now)).toBe(now + 3_600_000);
  });

  it("unmutes with null, which Baileys encodes as muted: false", () => {
    expect(muteEndTimestamp(false, undefined, 0)).toBeNull();
    // A duration is meaningless when unmuting; it is ignored rather than
    // silently turning into a mute.
    expect(muteEndTimestamp(false, 3_600, 0)).toBeNull();
  });

  it("treats a missing duration as indefinite but stays inside the int64 field", () => {
    const now = 1_800_000_000_000;
    const end = muteEndTimestamp(true, undefined, now);
    expect(end).toBe(now + INDEFINITE_MUTE_SECONDS * 1000);
    expect(end).toBeLessThan(Number.MAX_SAFE_INTEGER);
  });

  it("rejects nonsense durations", () => {
    expect(() => muteEndTimestamp(true, 0, 0)).toThrow();
    expect(() => muteEndTimestamp(true, -1, 0)).toThrow();
    expect(() => muteEndTimestamp(true, Number.NaN, 0)).toThrow();
    expect(() =>
      muteEndTimestamp(true, 1e300, Number.MAX_SAFE_INTEGER - 1),
    ).toThrow();
  });
});

describe("chat mute route", () => {
  it("mutes and unmutes an active session", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: collector.url, internal_base_url: collector.url },
    });
    expect(start.statusCode).toBe(200);
    await waitFor(() =>
      collector.events.some(
        (event) => isType(event, "connection") && event.data.state === "connected",
      ),
    );

    const mute = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(mute.statusCode).toBe(200);
    expect(mute.json()).toEqual({ status: "ok" });

    const bounded = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true, seconds: 3_600 },
    });
    expect(bounded.statusCode).toBe(200);

    const unmute = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: false },
    });
    expect(unmute.statusCode).toBe(200);
  });

  it("rejects a malformed mute body", async () => {
    const cases: unknown[] = [
      // `muted` is required and must be a boolean.
      { chat_id: "1203630@g.us" },
      { chat_id: "1203630@g.us", muted: "yes" },
      // `chat_id` is the remote JID and cannot be empty.
      { muted: true },
      // A duration must be a positive number...
      { chat_id: "1203630@g.us", muted: true, seconds: 0 },
      { chat_id: "1203630@g.us", muted: true, seconds: "3600" },
      // ... and is meaningless when unmuting.
      { chat_id: "1203630@g.us", muted: false, seconds: 3_600 },
    ];
    for (const payload of cases) {
      const response = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/chats/mute`,
        headers: { "x-bridge-token": TOKEN },
        payload: payload as Record<string, unknown>,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json().error.code).toBe("bad_request");
    }
  });

  it("reports a missing session instead of pretending to mute", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${MISSING_USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("not_found");
  });

  it("requires the bridge token", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(response.statusCode).toBe(401);
  });
});
