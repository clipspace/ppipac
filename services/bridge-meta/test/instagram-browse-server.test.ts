//Co-created by ai DeepSeek V4.1 Flash 1214
import { readFileSync } from "node:fs";

import { IgResponseError } from "instagram-private-api";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { InstagramClient } from "../src/instagram-user/client.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import { buildServer } from "../src/server.js";
import type { LoggerLike } from "../src/events.js";
import { INSTAGRAM_ACCOUNT_ID, TOKEN, USER_ID, testConfig } from "./helpers.js";

type Json = Record<string, unknown>;

const logger: LoggerLike = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function fixture(name: string): Json {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"),
  ) as Json;
}

function fakeResponse(body: Json, statusCode = 400): never {
  return {
    request: { method: "POST", uri: { path: "/api/v1/feed/timeline/" } },
    statusCode,
    statusMessage: "Bad Request",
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

afterAll(async () => {
  await app.close();
});

describe("bridge-meta Instagram browsing HTTP routes", () => {
  it("requires the bridge token and validates the account id", async () => {
    const noToken = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/feed`,
    });
    expect(noToken.statusCode).toBe(401);

    const badId = await app.inject({
      method: "GET",
      url: "/accounts/not-a-uuid/instagram/reels",
      headers: { "x-bridge-token": TOKEN },
    });
    expect(badId.statusCode).toBe(400);
    expect(badId.json().error.code).toBe("bad_request");
  });

  it("reports an inactive Instagram session honestly with 401", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/feed`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(401);
    const unknownMedia = await app.inject({
      method: "GET",
      url: "/accounts/00000000-0000-4000-8000-000000000000/instagram/media?shortcode=Dd4130dzCrh",
      headers: { "x-bridge-token": TOKEN },
    });
    // Browse routes report an unknown/unstarted account as 401, matching feed.
    expect(unknownMedia.statusCode).toBe(401);
    expect(response.json().error).toMatchObject({
      code: "unauthorized",
      message: "Instagram account is not connected. Sign in again to browse.",
    });
  });

  it("serves feed and reels pages and forwards the cursor", async () => {
    fake.handler = () => fixture("instagram-feed.json");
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
          username: "me",
          password: "secret",
          session: "good",
        },
      },
    });
    expect(started.statusCode).toBe(200);
    expect(started.json().state).toBe("connected");

    const feedResponse = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/feed?cursor=opaque+next`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(feedResponse.statusCode).toBe(200);
    const feed = feedResponse.json();
    expect(feed.next_cursor).toBe("feed-cursor-2");
    expect(feed.items).toHaveLength(3);
    expect(fake.requestCalls[0]!.url).toBe("/api/v1/feed/timeline/");
    expect(fake.requestCalls[0]!.form?.["max_id"]).toBe("opaque next");
    expect(fake.requestCalls[0]!.form?.["reason"]).toBe("pagination");

    fake.handler = () => fixture("instagram-reels.json");
    const reelsResponse = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/reels?cursor=reel-cursor`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(reelsResponse.statusCode).toBe(200);
    const reels = reelsResponse.json();
    expect(reels.next_cursor).toBe("reels-cursor-2");
    expect(reels.items).toHaveLength(2);
    expect(fake.requestCalls.at(-1)!.url).toBe("/api/v1/clips/discover/");
  });

  it("resolves a single Instagram media shortcode to a reels-shaped item", async () => {
    const media = (fixture("instagram-reels.json").items as Json[])[0]!.media;
    fake.media.info.mockResolvedValueOnce({ items: [media] });

    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media?shortcode=Dd1gQBsCWE8`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: "5001_42",
      caption: "reel one",
      video_url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
      thumbnail_url:
        "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg_s640x640",
      width: 1080,
      height: 1920,
      duration_ms: 15_200,
    });
    expect(fake.media.info).toHaveBeenCalledWith("3996242083173720380");
  });

  it("rejects missing or malformed shortcodes with 400", async () => {
    fake.media.info.mockClear();
    for (const query of ["", "?shortcode=", "?shortcode=bad!", "?shortcode=abcd", `?shortcode=${"a".repeat(33)}`]) {
      const response = await app.inject({
        method: "GET",
        url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media${query}`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe("bad_request");
    }
    expect(fake.media.info).not.toHaveBeenCalled();
  });

  it("returns 404 when Instagram has no items for the shortcode", async () => {
    fake.media.info.mockResolvedValueOnce({ items: [] });
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media?shortcode=Dd4130dzCrh`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({
      code: "not_found",
      message: "Instagram media not found.",
    });
  });

  it("maps Instagram 429 rate limits for media lookup", async () => {
    fake.media.info.mockRejectedValueOnce(
      new IgResponseError(fakeResponse({ message: "rate limited", status: "fail" }, 429)),
    );
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media?shortcode=Dd4130dzCrh`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(429);
    expect(response.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: "Instagram is rate limiting requests; try again shortly.",
    });
  });

  it("rejects an oversized cursor before calling Instagram", async () => {
    fake.requestCalls.length = 0;
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/feed?cursor=${"x".repeat(1025)}`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain("cursor is too long");
    expect(fake.requestCalls).toHaveLength(0);
  });

  it("maps expired sessions to 401 and unavailable endpoints to 502", async () => {
    fake.handler = () => {
      throw new IgResponseError(
        fakeResponse({ message: "login_required", status: "fail" }, 401),
      );
    };
    const expired = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/feed`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(expired.statusCode).toBe(401);
    expect(expired.json().error).toMatchObject({
      code: "unauthorized",
      message: "Instagram signed this session out. Sign in again to reconnect.",
    });

    // Restart so the previous request's honest session error does not mask
    // the endpoint-unavailable mapping below.
    fake.handler = () => ({ feed_items: [], more_available: false });
    const restarted = await app.inject({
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
    expect(restarted.statusCode).toBe(200);

    fake.handler = () => {
      throw new IgResponseError(
        fakeResponse({ message: "boom", status: "fail" }, 500),
      );
    };
    const unavailable = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/feed`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(unavailable.statusCode).toBe(502);
    expect(unavailable.json().error).toMatchObject({
      code: "bridge_unavailable",
      message: "Instagram feed is unavailable right now.",
    });
  });

  it("passes carousel post media fields through the media route", async () => {
    fake.media.info.mockResolvedValueOnce({
      items: [
        {
          id: "8101_42",
          media_type: 8,
          taken_at: 1_700_010_000,
          caption: { text: "carousel" },
          user: { pk: 42, username: "alice", full_name: "Alice" },
          carousel_media: [
            {
              id: "8101_1",
              media_type: 1,
              image_versions2: {
                candidates: [
                  { url: "https://cdn.example/a.jpg", width: 1080, height: 1080 },
                ],
              },
            },
            {
              id: "8101_2",
              media_type: 2,
              video_duration: 4,
              video_versions: [
                { url: "https://cdn.example/b.mp4", width: 720, height: 1280 },
              ],
              image_versions2: {
                candidates: [
                  { url: "https://cdn.example/b.jpg", width: 720, height: 1280 },
                ],
              },
            },
          ],
        },
      ],
    });
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/instagram/media?shortcode=Ceyjk2WuKsZ`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(200);
    const item = response.json().items[0];
    expect(item).toMatchObject({
      id: "8101_42",
      kind: "post",
      shortcode: "Ceyjk2WuKsZ",
      media_id: "8101_42",
      video_url: "https://cdn.example/b.mp4",
    });
    expect(item.media).toHaveLength(2);
    expect(item.media[1]).toMatchObject({
      type: "video",
      url: "https://cdn.example/b.mp4",
      width: 720,
      height: 1280,
      duration_ms: 4_000,
    });
  });
});
