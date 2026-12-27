//Co-created by ai DeepSeek V4.1 Flash 1017
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer, parseMuteRequest } from "../src/server.js";
import type { BridgeEventDataMap, EventEnvelope } from "../src/types.js";
import {
  INDEFINITE_MUTE_SECONDS,
  muteEndTimestamp,
  planMute,
} from "../src/whatsapp/mute.js";
import { startEventCollector, testConfig, waitFor } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000011";
const SECOND_USER_ID = "2f1c0000-0000-4000-8000-000000000013";
const MISSING_USER_ID = "2f1c0000-0000-4000-8000-000000000012";
// Bridge account ids are distinct from user ids in the server's
// `bridge_accounts` table; account-scoped routes must not assume they match.
const ACCOUNT_ID = "2f1c0000-0000-4000-8000-0000000000a1";
const UNKNOWN_ACCOUNT_ID = "2f1c0000-0000-4000-8000-0000000000a2";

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

async function startSession(userId: string): Promise<void> {
  const start = await app.inject({
    method: "POST",
    url: `/sessions/${userId}/start`,
    headers: { "x-bridge-token": TOKEN },
    payload: { event_url: collector.url, internal_base_url: collector.url },
  });
  expect(start.statusCode).toBe(200);
  await waitFor(() =>
    collector.events.some(
      (event) => isType(event, "connection") && event.data.state === "connected",
    ),
  );
}

describe("mute request parsing", () => {
  it("accepts explicit modes, legacy muted calls, and positive integer durations", () => {
    expect(parseMuteRequest({ chat_id: "t1", muted: true })).toEqual({
      chat_id: "t1",
      muted: true,
    });
    expect(parseMuteRequest({ chat_id: "t1", muted: true, seconds: 60 })).toEqual({
      chat_id: "t1",
      muted: true,
      seconds: 60,
    });
    expect(parseMuteRequest({ chat_id: "t1", mode: "none" })).toEqual({
      chat_id: "t1",
      muted: true,
      mode: "none",
    });
    expect(
      parseMuteRequest({ chat_id: "t1", muted: false, mode: "none", seconds: 60 }),
    ).toEqual({ chat_id: "t1", muted: true, mode: "none", seconds: 60 });
  });

  it("rejects all invalid duration and muted edge cases", () => {
    const bad: unknown[] = [
      {},
      { chat_id: "t1" },
      { chat_id: "t1", muted: "yes" },
      { chat_id: "t1", muted: null },
      { chat_id: "t1", mode: "none", muted: "yes" },
      { chat_id: "t1", mode: "all", muted: 1 },
      { chat_id: "t1", mode: "some" },
      { chat_id: "t1", muted: true, seconds: 0 },
      { chat_id: "t1", muted: true, seconds: 0.4 },
      { chat_id: "t1", muted: true, seconds: 1.5 },
      { chat_id: "t1", muted: true, seconds: -1 },
      { chat_id: "t1", muted: true, seconds: Number.NaN },
      { chat_id: "t1", muted: true, seconds: Number.POSITIVE_INFINITY },
      { chat_id: "t1", muted: true, seconds: "60" },
      { chat_id: "t1", muted: true, seconds: null },
      { chat_id: "t1", muted: false, seconds: 60 },
      { chat_id: "t1", mode: "all", seconds: 60 },
      { chat_id: "t1", mode: "mentions", muted: false, seconds: 60 },
    ];
    for (const body of bad) {
      expect(() => parseMuteRequest(body), JSON.stringify(body)).toThrow();
    }
  });
});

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
    expect(() => muteEndTimestamp(true, 0.4, 0)).toThrow();
    expect(() => muteEndTimestamp(true, -1, 0)).toThrow();
    expect(() => muteEndTimestamp(true, Number.NaN, 0)).toThrow();
    expect(() => muteEndTimestamp(true, Number.POSITIVE_INFINITY, 0)).toThrow();
    expect(() =>
      muteEndTimestamp(true, 1e300, Number.MAX_SAFE_INTEGER - 1),
    ).toThrow();
  });

  it("maps modes and keeps legacy muted calls compatible", () => {
    expect(planMute({ chat_id: "c", muted: true })).toEqual({
      applied: true,
      muted: true,
      platform_mode: "none",
    });
    expect(planMute({ chat_id: "c", muted: false })).toEqual({
      applied: true,
      muted: false,
      platform_mode: "all",
    });
    expect(planMute({ chat_id: "c", muted: false, mode: "all" })).toEqual({
      applied: true,
      muted: false,
      platform_mode: "all",
    });
    expect(planMute({ chat_id: "c", muted: true, mode: "none" })).toEqual({
      applied: true,
      muted: true,
      platform_mode: "none",
    });
    expect(planMute({ chat_id: "c", muted: true, mode: "mentions" })).toEqual({
      applied: false,
      reason: "mentions_only_unsupported",
    });
  });
});

describe("chat mute route", () => {
  it("mutes and unmutes an active session", async () => {
    await startSession(USER_ID);

    const mute = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(mute.statusCode).toBe(200);
    expect(mute.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "none",
    });

    const bounded = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true, seconds: 3_600 },
    });
    expect(bounded.statusCode).toBe(200);
    expect(bounded.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "none",
    });

    const unmute = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: false },
    });
    expect(unmute.statusCode).toBe(200);
    expect(unmute.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "all",
    });
  });

  it("routes explicit all, none, and mentions modes", async () => {
    await startSession(USER_ID);

    const all = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: false, mode: "all" },
    });
    expect(all.statusCode).toBe(200);
    expect(all.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "all",
    });

    const none = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true, mode: "none" },
    });
    expect(none.statusCode).toBe(200);
    expect(none.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "none",
    });

    // Mode alone is enough; muted is derived from it.
    const noneOnly = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", mode: "none" },
    });
    expect(noneOnly.statusCode).toBe(200);
    expect(noneOnly.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "none",
    });

    const mentions = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true, mode: "mentions" },
    });
    expect(mentions.statusCode).toBe(200);
    expect(mentions.json()).toEqual({
      status: "ok",
      applied: false,
      reason: "mentions_only_unsupported",
    });
  });

  it("serves the account-scoped mute route with a distinct account id", async () => {
    await startSession(USER_ID);

    const accountMute = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true, mode: "none" },
    });
    expect(accountMute.statusCode).toBe(200);
    expect(accountMute.json()).toEqual({
      status: "ok",
      applied: true,
      platform_mode: "none",
    });

    const accountMentions = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", mode: "mentions" },
    });
    expect(accountMentions.statusCode).toBe(200);
    expect(accountMentions.json()).toEqual({
      status: "ok",
      applied: false,
      reason: "mentions_only_unsupported",
    });

    const unauthorized = await app.inject({
      method: "POST",
      url: `/accounts/${ACCOUNT_ID}/chats/mute`,
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(unauthorized.statusCode).toBe(401);

    // With two active sessions an unrelated account id is ambiguous.
    await startSession(SECOND_USER_ID);
    const ambiguous = await app.inject({
      method: "POST",
      url: `/accounts/${UNKNOWN_ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(ambiguous.statusCode).toBe(404);
    expect(ambiguous.json().error.code).toBe("not_found");
    expect(ambiguous.json().error.message).toMatch(/ambiguous/);

    await app.inject({
      method: "POST",
      url: `/sessions/${SECOND_USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
    await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
    const missing = await app.inject({
      method: "POST",
      url: `/accounts/${UNKNOWN_ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "1203630@g.us", muted: true },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe("not_found");
    expect(missing.json().error.message).toMatch(/not active/);
  });

  it("rejects a malformed mute body", async () => {
    const cases: unknown[] = [
      // `muted` is required when `mode` is absent, and must be a boolean.
      { chat_id: "1203630@g.us" },
      { chat_id: "1203630@g.us", muted: "yes" },
      { chat_id: "1203630@g.us", muted: null },
      // `muted` is validated even when `mode` wins over it.
      { chat_id: "1203630@g.us", mode: "none", muted: "yes" },
      { chat_id: "1203630@g.us", mode: "all", muted: 1 },
      // `chat_id` is the remote JID and cannot be empty.
      { muted: true },
      // `mode` must be a known product mode.
      { chat_id: "1203630@g.us", muted: true, mode: "some" },
      { chat_id: "1203630@g.us", muted: true, mode: 3 },
      // A duration must be a positive integer...
      { chat_id: "1203630@g.us", muted: true, seconds: 0 },
      { chat_id: "1203630@g.us", muted: true, seconds: 0.4 },
      { chat_id: "1203630@g.us", muted: true, seconds: 1.5 },
      { chat_id: "1203630@g.us", muted: true, seconds: -5 },
      { chat_id: "1203630@g.us", muted: true, seconds: "3600" },
      { chat_id: "1203630@g.us", muted: true, seconds: null },
      // ... and is meaningless when unmuting.
      { chat_id: "1203630@g.us", muted: false, seconds: 3_600 },
      { chat_id: "1203630@g.us", mode: "all", seconds: 3_600 },
      { chat_id: "1203630@g.us", mode: "mentions", muted: false, seconds: 3_600 },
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
