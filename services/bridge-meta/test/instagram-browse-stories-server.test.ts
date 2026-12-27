//Co-created by ai DeepSeek V4.1 Flash 1214
import { IgResponseError } from "instagram-private-api";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { InstagramClient } from "../src/instagram-user/client.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import { buildServer } from "../src/server.js";
import type { LoggerLike } from "../src/events.js";
import {
  FACEBOOK_ACCOUNT_ID,
  INSTAGRAM_ACCOUNT_ID,
  TOKEN,
  USER_ID,
  facebookCredentials,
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

function fakeResponse(body: Json, statusCode = 400): never {
  return {
    request: { method: "POST", uri: { path: "/api/v1/feed/reels_tray/" } },
    statusCode,
    statusMessage: "Bad Request",
    body,
    headers: {},
  } as never;
}

class FakeInstagram {
  readonly requestCalls: Array<{
    url?: string;
    method?: string;
    form?: Record<string, unknown>;
    qs?: Record<string, unknown>;
  }> = [];

  handler: (options: { url?: string }) => unknown = () => ({
    status: "ok",
    tray: [],
  });

  readonly request = {
    send: vi.fn(async (options: { url?: string; method?: string; form?: Record<string, unknown>; qs?: Record<string, unknown> }) => {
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
    cookieUserId: "77",
    supportedCapabilities: { test: true },
    deviceString: "",
    generateDevice: vi.fn(),
    deserialize: vi.fn(async () => undefined),
    serialize: vi.fn(async () => ({ cookies: ["sessionid=abc"] })),
    extractCookieValue: (key: string) => {
      const values: Record<string, string> = {
        ds_user_id: "77",
        sessionid: "sid",
      };
      const value = values[key];
      if (value === undefined) throw new Error(`Cookie "${key}" not found`);
      return value;
    },
  };

  readonly user = {
    info: vi.fn(async () => ({ pk: 77, username: "erin", full_name: "Erin E" })),
  };

  readonly feed = {
    directInbox: () => ({ moreAvailable: false, items: async () => [] }),
  };

  readonly media = {
    info: vi.fn(async (_pk: string): Promise<unknown> => ({ items: [] })),
    seen: vi.fn(async () => ({ status: "ok" })),
  };

  asClient(): InstagramClient {
    return this as unknown as InstagramClient;
  }
}

const storyItem: Json = {
  pk: "6001",
  id: "6001_77",
  media_type: 1,
  taken_at: 1_700_001_000,
  expiring_at: 1_700_008_700,
  image_versions2: {
    candidates: [
      { url: "https://cdn.example/6001.jpg", width: 1080, height: 1920 },
    ],
  },
};

const trayPayload: Json = {
  status: "ok",
  tray: [
    {
      user: { pk: 77, username: "erin", full_name: "Erin E" },
      latest_reel_media: 1_700_001_000,
      expiring_at: 1_700_008_700,
      media_count: 1,
      seen: 0,
      items: [storyItem],
    },
  ],
};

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
const plainApp = buildServer(
  testConfig({
    allowedOrigins: ["http://127.0.0.1:9"],
    mockBridges: true,
  }),
);

afterAll(async () => {
  await app.close();
  await plainApp.close();
});

async function startInstagram(): Promise<void> {
  const started = await app.inject({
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
        username: "erin",
        password: "secret",
        session: "good",
      },
    },
  });
  expect(started.statusCode).toBe(200);
  expect(started.json().state).toBe("connected");
  fake.requestCalls.length = 0;
}

describe("bridge-meta Instagram stories HTTP routes", () => {
  it("requires the bridge token, validates account ids and reports inactive sessions honestly", async () => {
    const noToken = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories`,
    });
    expect(noToken.statusCode).toBe(401);

    const badId = await app.inject({
      method: "GET",
      url: "/accounts/not-a-uuid/instagram/stories",
      headers: { "x-bridge-token": TOKEN },
    });
    expect(badId.statusCode).toBe(400);
    expect(badId.json().error.code).toBe("bad_request");

    const inactive = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(inactive.statusCode).toBe(401);
    expect(inactive.json().error).toMatchObject({
      code: "unauthorized",
      message: "Instagram account is not connected. Sign in again to browse.",
    });
  });

  it("serves the story tray with status and fetched_at and never marks seen", async () => {
    fake.handler = () => trayPayload;
    await startInstagram();

    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("ok");
    expect(Number.isNaN(Date.parse(body.fetched_at))).toBe(false);
    expect(body.tray).toHaveLength(1);
    expect(body.tray[0]).toMatchObject({
      user: { pk: "77", username: "erin" },
      latest_taken_at: 1_700_001_000,
      expiring_at: 1_700_008_700,
      media_count: 1,
      seen_count: 0,
    });
    expect(body.tray[0].items[0]).toMatchObject({
      id: "6001_77",
      media_type: "image",
      url: "https://cdn.example/6001.jpg",
    });
    expect(fake.requestCalls[0]!.url).toBe("/api/v1/feed/reels_tray/");
    expect(fake.requestCalls[0]!.form).toMatchObject({
      reason: "cold_start",
      _csrftoken: "csrf-token",
      _uuid: "uuid-test",
    });
    expect(fake.media.seen).not.toHaveBeenCalled();
  });

  it("serves a single user's story reel and validates user_pk", async () => {
    fake.requestCalls.length = 0;
    fake.handler = () => ({
      status: "ok",
      reel: {
        id: 9000,
        latest_reel_media: 1_700_001_000,
        expiring_at: 1_700_008_700,
        seen: 1,
        media_count: 1,
        user: {
          pk: 88,
          username: "frank",
          full_name: "Frank F",
          profile_pic_url: "https://cdn.example/frank.jpg",
        },
        items: [storyItem],
      },
    });
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories?user_pk=88`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe("ok");
    expect(Number.isNaN(Date.parse(body.fetched_at))).toBe(false);
    expect(body.reel).toMatchObject({
      user: {
        pk: "88",
        username: "frank",
        full_name: "Frank F",
        avatar_url: "https://cdn.example/frank.jpg",
      },
      media_count: 1,
      seen_count: 1,
    });
    expect(body.reel.items[0]).toMatchObject({
      id: "6001_77",
      media_type: "image",
      url: "https://cdn.example/6001.jpg",
    });
    expect(fake.requestCalls.at(-1)!.url).toBe("/api/v1/feed/user/88/story/");
    expect(fake.requestCalls.at(-1)!.method).toBe("GET");

    fake.requestCalls.length = 0;
    for (const query of ["?user_pk=", "?user_pk=bad!", "?user_pk=1_2", `?user_pk=${"1".repeat(31)}`]) {
      const invalid = await app.inject({
        method: "GET",
        url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories${query}`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe("bad_request");
    }
    expect(fake.requestCalls).toHaveLength(0);
  });

  it("returns 404 when the user has no active story", async () => {
    fake.handler = () => ({ status: "ok", reel: null });
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories?user_pk=88`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({
      code: "not_found",
      message: "Instagram story not found.",
    });
  });

  it("maps rate limits and unavailable endpoints to honest errors", async () => {
    fake.handler = () => {
      throw new IgResponseError(
        fakeResponse({ message: "rate limited", status: "fail" }, 429),
      );
    };
    const limited = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: "Instagram is rate limiting requests; try again shortly.",
    });

    fake.handler = () => {
      throw new IgResponseError(
        fakeResponse({ message: "boom", status: "fail" }, 500),
      );
    };
    const unavailable = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(unavailable.statusCode).toBe(502);
    expect(unavailable.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: "Instagram stories are unavailable right now.",
    });
  });

  it("returns unsupported_capability for Facebook and Graph Instagram accounts", async () => {
    const facebook = await plainApp.inject({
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
    expect(facebook.statusCode).toBe(200);
    const facebookStories = await plainApp.inject({
      method: "GET",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/instagram/stories`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(facebookStories.statusCode).toBe(409);
    expect(facebookStories.json().error).toMatchObject({
      code: "unsupported_capability",
      message: "Instagram browsing requires a personal Instagram session.",
    });

    const graphInstagram = await plainApp.inject({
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
    expect(graphInstagram.statusCode).toBe(200);
    const graphStories = await plainApp.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/stories?user_pk=88`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(graphStories.statusCode).toBe(409);
    expect(graphStories.json().error.code).toBe("unsupported_capability");
  });
});
