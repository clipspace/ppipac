import { afterAll, describe, expect, it } from "vitest";

import { planInstagramMute } from "../src/meta/mute.js";
import { parseMuteRequest } from "../src/requests.js";
import { buildServer } from "../src/server.js";
import type { MetaSessionManager } from "../src/sessions/manager.js";
import type { MuteRequest, MuteResult } from "../src/types.js";
import {
  FACEBOOK_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  facebookCredentials,
  testConfig,
} from "./helpers.js";

const app = buildServer(
  testConfig({
    allowedOrigins: ["http://127.0.0.1:9"],
  }),
);

afterAll(async () => {
  await app.close();
});

describe("mute request parsing", () => {
  it("keeps legacy muted calls and accepts explicit modes", () => {
    expect(parseMuteRequest({ chat_id: "t1", muted: true })).toEqual({
      chat_id: "t1",
      muted: true,
    });
    expect(parseMuteRequest({ chat_id: "t1", muted: false })).toEqual({
      chat_id: "t1",
      muted: false,
    });
    expect(
      parseMuteRequest({ chat_id: "t1", muted: true, seconds: 60 }),
    ).toEqual({ chat_id: "t1", muted: true, seconds: 60 });
    expect(
      parseMuteRequest({ chat_id: "t1", muted: false, mode: "all" }),
    ).toEqual({ chat_id: "t1", muted: false, mode: "all" });
    expect(parseMuteRequest({ chat_id: "t1", mode: "none" })).toEqual({
      chat_id: "t1",
      muted: true,
      mode: "none",
    });
    expect(
      parseMuteRequest({ chat_id: "t1", muted: false, mode: "none", seconds: 60 }),
    ).toEqual({ chat_id: "t1", muted: true, mode: "none", seconds: 60 });
    expect(
      parseMuteRequest({ chat_id: "t1", muted: true, mode: "mentions" }),
    ).toEqual({ chat_id: "t1", muted: true, mode: "mentions" });
  });

  it("rejects malformed or impossible mute requests", () => {
    const bad: unknown[] = [
      {},
      { chat_id: "t1" },
      { chat_id: "t1", muted: "yes" },
      { chat_id: "t1", muted: null },
      { chat_id: "t1", mode: "none", muted: "yes" },
      { chat_id: "t1", mode: "all", muted: 1 },
      { chat_id: "t1", muted: true, mode: "some" },
      { chat_id: "t1", muted: true, seconds: 0 },
      { chat_id: "t1", muted: true, seconds: 0.4 },
      { chat_id: "t1", muted: true, seconds: 1.5 },
      { chat_id: "t1", muted: true, seconds: -5 },
      { chat_id: "t1", muted: true, seconds: Number.NaN },
      { chat_id: "t1", muted: true, seconds: Number.POSITIVE_INFINITY },
      { chat_id: "t1", muted: true, seconds: "60" },
      { chat_id: "t1", muted: true, seconds: null },
      { chat_id: "t1", muted: false, seconds: 60 },
      { chat_id: "t1", mode: "all", seconds: 60 },
      { chat_id: "t1", muted: true, mode: "all", seconds: 60 },
      { chat_id: "t1", mode: "mentions", muted: false, seconds: 60 },
    ];
    for (const body of bad) {
      expect(() => parseMuteRequest(body), JSON.stringify(body)).toThrow();
    }
  });
});

describe("Instagram user mute planning", () => {
  it("maps all/none and refuses unsupported modes without over-muting", () => {
    expect(planInstagramMute({ chat_id: "t1", muted: true })).toEqual({
      applied: true,
      muted: true,
      platform_mode: "none",
    });
    expect(planInstagramMute({ chat_id: "t1", muted: false, mode: "all" })).toEqual({
      applied: true,
      muted: false,
      platform_mode: "all",
    });
    expect(planInstagramMute({ chat_id: "t1", muted: true, mode: "none" })).toEqual({
      applied: true,
      muted: true,
      platform_mode: "none",
    });
    expect(
      planInstagramMute({ chat_id: "t1", muted: true, mode: "mentions" }),
    ).toEqual({ applied: false, reason: "mentions_only_unsupported" });
    expect(
      planInstagramMute({
        chat_id: "t1",
        muted: true,
        mode: "none",
        seconds: 3600,
      }),
    ).toEqual({ applied: false, reason: "duration_unsupported" });
  });
});

describe("chat mute route", () => {
  it("reports unsupported_source for Graph-backed accounts", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "facebook",
        user_id: USER_ID,
        event_url: "http://127.0.0.1:9/events",
        internal_base_url: "http://127.0.0.1:9",
        credentials: facebookCredentials(),
      },
    });
    expect(start.statusCode).toBe(200);

    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "psid-1", muted: true, mode: "none" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      applied: false,
      reason: "unsupported_source",
    });

    const mentions = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "psid-1", mode: "mentions" },
    });
    expect(mentions.statusCode).toBe(200);
    expect(mentions.json()).toEqual({
      status: "ok",
      applied: false,
      reason: "unsupported_source",
    });
  });

  it("validates the route body, auth, and active account", async () => {
    const unauthorized = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/mute`,
      payload: { chat_id: "psid-1", muted: true },
    });
    expect(unauthorized.statusCode).toBe(401);

    const badId = await app.inject({
      method: "POST",
      url: "/accounts/not-a-uuid/chats/mute",
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "psid-1", muted: true },
    });
    expect(badId.statusCode).toBe(400);

    const badBody = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/mute`,
      headers: { "x-bridge-token": TOKEN },
      payload: { muted: true, mode: "bogus" },
    });
    expect(badBody.statusCode).toBe(400);

    const missing = await app.inject({
      method: "POST",
      url: "/accounts/2f1c0000-0000-4000-8000-000000000099/chats/mute",
      headers: { "x-bridge-token": TOKEN },
      payload: { chat_id: "psid-1", muted: true },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe("not_found");
  });

  it("forwards parsed requests and returns the structured applied result", async () => {
    const seen: Array<{ accountId: string; request: MuteRequest }> = [];
    let result: MuteResult = { applied: true, platform_mode: "none" };
    const manager = {
      mute: async (accountId: string, request: MuteRequest) => {
        seen.push({ accountId, request });
        return result;
      },
      shutdown: async () => {},
    } as unknown as MetaSessionManager;
    const stubApp = buildServer(testConfig(), { manager });
    try {
      const applied = await stubApp.inject({
        method: "POST",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/mute`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          chat_id: "t1",
          muted: true,
          mode: "none",
          seconds: 3600,
        },
      });
      expect(applied.statusCode).toBe(200);
      expect(applied.json()).toEqual({
        status: "ok",
        applied: true,
        platform_mode: "none",
      });
      expect(seen).toEqual([
        {
          accountId: FACEBOOK_ACCOUNT_ID,
          request: {
            chat_id: "t1",
            muted: true,
            mode: "none",
            seconds: 3600,
          },
        },
      ]);

      result = { applied: false, reason: "mentions_only_unsupported" };
      const unsupported = await stubApp.inject({
        method: "POST",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/chats/mute`,
        headers: { "x-bridge-token": TOKEN },
        payload: { chat_id: "t1", mode: "mentions" },
      });
      expect(unsupported.statusCode).toBe(200);
      expect(unsupported.json()).toEqual({
        status: "ok",
        applied: false,
        reason: "mentions_only_unsupported",
      });
    } finally {
      await stubApp.close();
    }
  });
});
