//Co-created by ai DeepSeek V4.1 Flash 1214
import { IgResponseError } from "instagram-private-api";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { InstagramClient } from "../src/instagram-user/client.js";
import type { LoggerLike } from "../src/events.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import { buildServer } from "../src/server.js";
import {
  INSTAGRAM_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  instagramCredentials,
  testConfig,
} from "./helpers.js";

type Json = Record<string, unknown>;

const logger: LoggerLike = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function fakeResponse(body: Json, statusCode = 400, path = "/api/v1/media/1001/like/"): never {
  return {
    request: { method: "POST", uri: { path } },
    statusCode,
    statusMessage: "Error",
    body,
    headers: {},
  } as never;
}

class FakeInstagram {
  readonly requestCalls: Array<{ url?: string; form?: Record<string, unknown> }> = [];

  handler: (options: { url?: string }) => unknown = () => ({
    feed_items: [],
    more_available: false,
  });

  readonly request = {
    send: vi.fn(async (options: { url?: string; form?: Record<string, unknown> }) => {
      if (options.url === "/api/v1/direct_v2/inbox/") {
        return { statusCode: 200, body: { status: "ok" } };
      }
      this.requestCalls.push(options);
      const result = await this.handler(options);
      if (result instanceof Error) throw result;
      return { statusCode: 200, body: result };
    }),
  };

  readonly state = {
    authorization: undefined as string | undefined,
    cookieCsrfToken: "csrf-token",
    deviceId: "android-test",
    uuid: "uuid-test",
    phoneId: "phone-test",
    clientSessionId: "client-session-test",
    batteryLevel: 87,
    timezoneOffset: "3600",
    isCharging: false,
    cookieUserId: "42",
    supportedCapabilities: { test: true },
    deviceString: "",
    generateDevice: vi.fn(),
    deserialize: vi.fn(async () => undefined),
    serialize: vi.fn(async () => ({ cookies: ["sessionid=abc"] })),
    extractCookieValue: (key: string) => {
      const values: Record<string, string> = {
        ds_user_id: "42",
        sessionid: "sid",
      };
      const value = values[key];
      if (value === undefined) throw new Error(`Cookie "${key}" not found`);
      return value;
    },
  };

  readonly user = {
    info: vi.fn(async () => ({ pk: 42, username: "me", full_name: "Me" })),
  };

  readonly feed = {
    directInbox: () => ({ moreAvailable: false, items: async () => [] }),
  };

  readonly media = {
    info: vi.fn(async (_pk: string): Promise<unknown> => ({ items: [] })),
    like: vi.fn(async (_options: {
      mediaId: string;
      moduleInfo: { module_name: string };
      d?: number;
    }): Promise<unknown> => ({ status: "ok" })),
    unlike: vi.fn(async (_options: {
      mediaId: string;
      moduleInfo: { module_name: string };
      d?: number;
    }): Promise<unknown> => ({ status: "ok" })),
    save: vi.fn(async (_mediaId: string): Promise<unknown> => ({ status: "ok" })),
    unsave: vi.fn(async (_mediaId: string): Promise<unknown> => ({ status: "ok" })),
  };

  asClient(): InstagramClient {
    return this as unknown as InstagramClient;
  }
}

const fake = new FakeInstagram();
const config = testConfig({
  allowedOrigins: ["http://127.0.0.1:9"],
  mockBridges: false,
});
const manager = new MetaSessionManager({
  config,
  logger,
  instagramClientFactory: () => fake.asClient(),
});
const app = buildServer(config, { manager });

async function startUserSession(): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/start`,
    headers: { "x-bridge-token": TOKEN },
    payload: {
      source: "instagram",
      user_id: USER_ID,
      event_url: "http://127.0.0.1:9/events",
      internal_base_url: "http://127.0.0.1:9",
      credentials: {
        mode: "user",
        username: "me",
        password: "secret",
        session: "good",
      },
    },
  });
  expect(response.statusCode).toBe(200);
}

function likeRequest(payload: unknown) {
  return app.inject({
    method: "POST",
    url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media/like`,
    headers: { "x-bridge-token": TOKEN },
    payload: payload as Json,
  });
}

function saveRequest(payload: unknown) {
  return app.inject({
    method: "POST",
    url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media/save`,
    headers: { "x-bridge-token": TOKEN },
    payload: payload as Json,
  });
}

beforeEach(async () => {
  fake.media.info.mockReset().mockResolvedValue({ items: [] });
  fake.media.like.mockReset().mockResolvedValue({ status: "ok" });
  fake.media.unlike.mockReset().mockResolvedValue({ status: "ok" });
  fake.media.save.mockReset().mockResolvedValue({ status: "ok" });
  fake.media.unsave.mockReset().mockResolvedValue({ status: "ok" });
  await startUserSession();
});

afterAll(async () => {
  await app.close();
});

describe("bridge-meta Instagram feed media like/save routes", () => {
  it("likes a feed post by full id with the numeric media pk", async () => {
    const response = await likeRequest({ media_id: "1001_42" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      media_id: "1001",
      liked: true,
    });
    expect(fake.media.like).toHaveBeenCalledTimes(1);
    expect(fake.media.like).toHaveBeenCalledWith({
      mediaId: "1001",
      moduleInfo: { module_name: "feed_timeline" },
      d: 1,
    });
  });

  it("unlikes when liked is false", async () => {
    const response = await likeRequest({
      media_id: "1001_42",
      liked: false,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      media_id: "1001",
      liked: false,
    });
    expect(fake.media.like).not.toHaveBeenCalled();
    expect(fake.media.unlike).toHaveBeenCalledWith({
      mediaId: "1001",
      moduleInfo: { module_name: "feed_timeline" },
      d: 0,
    });
  });

  it("resolves a shortcode or numeric pk to the same canonical media pk", async () => {
    const byShortcode = await likeRequest({ media_id: "Dd1gQBsCWE8" });
    expect(byShortcode.statusCode).toBe(200);
    expect(byShortcode.json()).toEqual({
      status: "ok",
      media_id: "3996242083173720380",
      liked: true,
    });
    expect(fake.media.like).toHaveBeenLastCalledWith({
      mediaId: "3996242083173720380",
      moduleInfo: { module_name: "feed_timeline" },
      d: 1,
    });

    const byPk = await likeRequest({ media_id: "3996242083173720380" });
    expect(byPk.statusCode).toBe(200);
    expect(byPk.json().media_id).toBe("3996242083173720380");
  });

  it("saves and unsaves posts", async () => {
    const saved = await saveRequest({ media_id: "1001_42" });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ status: "ok", saved: true });
    expect(fake.media.save).toHaveBeenCalledWith("1001");

    const unsaved = await saveRequest({
      media_id: "Dd1gQBsCWE8",
      saved: false,
    });
    expect(unsaved.statusCode).toBe(200);
    expect(unsaved.json()).toEqual({ status: "ok", saved: false });
    expect(fake.media.unsave).toHaveBeenCalledWith("3996242083173720380");
  });

  it("treats already-liked/unliked/saved replies as idempotent success", async () => {
    fake.media.like.mockResolvedValueOnce({
      status: "fail",
      message: "You've already liked this media.",
    });
    const alreadyLiked = await likeRequest({ media_id: "1001_42" });
    expect(alreadyLiked.statusCode).toBe(200);
    expect(alreadyLiked.json()).toEqual({
      status: "ok",
      media_id: "1001",
      liked: true,
    });

    fake.media.unlike.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse(
          { status: "fail", message: "You have not liked this media." },
          400,
          "/api/v1/media/1001/unlike/",
        ),
      ),
    );
    const alreadyUnliked = await likeRequest({
      media_id: "1001_42",
      liked: false,
    });
    expect(alreadyUnliked.statusCode).toBe(200);
    expect(alreadyUnliked.json()).toEqual({
      status: "ok",
      media_id: "1001",
      liked: false,
    });

    fake.media.unsave.mockResolvedValueOnce({
      status: "fail",
      message: "Media is not saved.",
    });
    const alreadyUnsaved = await saveRequest({
      media_id: "1001_42",
      saved: false,
    });
    expect(alreadyUnsaved.statusCode).toBe(200);
    expect(alreadyUnsaved.json()).toEqual({ status: "ok", saved: false });
  });

  it("maps an expired session to 401 unauthorized and marks the session errored", async () => {
    fake.media.like.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse({ message: "login_required", status: "fail" }, 401),
      ),
    );
    const response = await likeRequest({ media_id: "1001_42" });
    expect(response.statusCode).toBe(401);
    expect(response.json().error).toMatchObject({
      code: "unauthorized",
      message: "Instagram signed this session out. Sign in again to reconnect.",
    });

    const status = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(status.json()).toMatchObject({
      state: "error",
      connected: false,
    });
  });

  it("maps 429 rate limits to rate_limited", async () => {
    fake.media.like.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse({ message: "rate limited", status: "fail" }, 429),
      ),
    );
    const response = await likeRequest({ media_id: "1001_42" });
    expect(response.statusCode).toBe(429);
    expect(response.json().error).toMatchObject({
      code: "rate_limited",
      message: "Instagram is rate limiting requests; try again shortly.",
    });
  });

  it("maps missing media to 404 not_found from HTTP errors and failed bodies", async () => {
    fake.media.like.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse({ message: "media_or_ad_not_found", status: "fail" }, 404),
      ),
    );
    const httpNotFound = await likeRequest({ media_id: "1001_42" });
    expect(httpNotFound.statusCode).toBe(404);
    expect(httpNotFound.json().error).toMatchObject({
      code: "not_found",
      message: "Instagram media not found.",
    });

    fake.media.save.mockResolvedValueOnce({
      status: "fail",
      message: "Media not found",
    });
    const bodyNotFound = await saveRequest({ media_id: "1001_42" });
    expect(bodyNotFound.statusCode).toBe(404);
    expect(bodyNotFound.json().error).toMatchObject({
      code: "not_found",
      message: "Instagram media not found.",
    });
  });

  it("maps other Instagram failures to 502 without echoing response bodies", async () => {
    fake.media.like.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse({ message: "private secret body", status: "fail" }, 500),
      ),
    );
    const response = await likeRequest({ media_id: "1001_42" });
    expect(response.statusCode).toBe(502);
    expect(response.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: "Instagram could not complete the media action right now.",
    });
    expect(JSON.stringify(response.json())).not.toContain("private secret body");
  });

  it("validates auth, account id and request bodies", async () => {
    const noToken = await app.inject({
      method: "POST",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media/like`,
      payload: { media_id: "1001_42" },
    });
    expect(noToken.statusCode).toBe(401);

    const badId = await app.inject({
      method: "POST",
      url: "/accounts/not-a-uuid/instagram/media/like",
      headers: { "x-bridge-token": TOKEN },
      payload: { media_id: "1001_42" },
    });
    expect(badId.statusCode).toBe(400);
    expect(badId.json().error.code).toBe("bad_request");

    const unknownAccount = await app.inject({
      method: "POST",
      url: "/accounts/00000000-0000-4000-8000-000000000000/instagram/media/like",
      headers: { "x-bridge-token": TOKEN },
      payload: { media_id: "1001_42" },
    });
    expect(unknownAccount.statusCode).toBe(401);
    expect(unknownAccount.json().error.code).toBe("unauthorized");

    fake.media.like.mockClear();
    fake.media.save.mockClear();
    for (const payload of [
      {},
      { media_id: "" },
      { media_id: "bad!" },
      { media_id: "abcd" },
      { media_id: "1001_42", liked: "yes" },
    ]) {
      const response = await likeRequest(payload);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("bad_request");
    }
    for (const payload of [{}, { media_id: "bad!" }, { media_id: "1001_42", saved: 1 }]) {
      const response = await saveRequest(payload);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("bad_request");
    }
    expect(fake.media.like).not.toHaveBeenCalled();
    expect(fake.media.save).not.toHaveBeenCalled();
  });

  it("answers 501 unsupported_source for Graph-backed accounts", async () => {
    const graphConfig = testConfig({
      allowedOrigins: ["http://127.0.0.1:9"],
      mockBridges: true,
    });
    const graphApp = buildServer(graphConfig);
    try {
      const started = await graphApp.inject({
        method: "POST",
        url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          source: "instagram",
          user_id: USER_ID,
          event_url: "http://127.0.0.1:9/events",
          internal_base_url: "http://127.0.0.1:9",
          credentials: instagramCredentials(),
        },
      });
      expect(started.statusCode).toBe(200);

      const like = await graphApp.inject({
        method: "POST",
        url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media/like`,
        headers: { "x-bridge-token": TOKEN },
        payload: { media_id: "1001_42" },
      });
      expect(like.statusCode).toBe(501);
      expect(like.json().error.code).toBe("unsupported_source");

      const save = await graphApp.inject({
        method: "POST",
        url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media/save`,
        headers: { "x-bridge-token": TOKEN },
        payload: { media_id: "1001_42" },
      });
      expect(save.statusCode).toBe(501);
      expect(save.json().error.code).toBe("unsupported_source");
    } finally {
      await graphApp.close();
    }
  });
});
