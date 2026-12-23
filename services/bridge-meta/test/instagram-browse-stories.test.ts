//Co-created by ai DeepSeek V4.1 Flash 1214
import { IgResponseError } from "instagram-private-api";
import { describe, expect, it, vi } from "vitest";

import type { InstagramClient } from "../src/instagram-user/client.js";
import {
  InstagramStoriesUnavailableError,
  fetchInstagramStories,
  normalizeInstagramStoriesTray,
  normalizeInstagramUserPk,
  normalizeInstagramUserStory,
  resolveInstagramUserStory,
} from "../src/instagram-user/browse.js";
import { InstagramUserSession } from "../src/instagram-user/session.js";
import { parseCredentials } from "../src/credentials.js";
import type { AdapterSessionContext } from "../src/meta/session.js";
import type { ServerClient } from "../src/server-client.js";
import type { BridgeEventPayload, MediaRef } from "../src/types.js";
import { INSTAGRAM_ACCOUNT_ID, USER_ID, testConfig } from "./helpers.js";

type Json = Record<string, unknown>;

const logger = {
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

function igError(statusCode: number, message = "boom"): IgResponseError {
  return new IgResponseError(
    fakeResponse({ message, status: "fail" }, statusCode),
  );
}

interface RequestCall {
  url?: string;
  method?: string;
  form?: Record<string, unknown>;
  qs?: Record<string, unknown>;
  headers?: Record<string, unknown>;
}

class FakeInstagram {
  readonly requestCalls: RequestCall[] = [];

  handler: (options: RequestCall) => unknown = () => ({ status: "ok", tray: [] });

  readonly request = {
    send: vi.fn(async (options: RequestCall) => {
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

function context(): AdapterSessionContext {
  const server: ServerClient = {
    fetchMedia: async () => ({
      buffer: Buffer.from("bytes"),
      contentType: "image/jpeg",
    }),
    uploadMedia: async (): Promise<MediaRef> => ({
      id: "media-1",
      kind: "image",
      mime_type: "image/jpeg",
      file_name: null,
      size_bytes: 5,
      width: 10,
      height: 10,
      duration_ms: null,
      thumbnail_available: false,
    }),
  };
  return {
    accountId: INSTAGRAM_ACCOUNT_ID,
    userId: USER_ID,
    source: "instagram",
    eventUrl: "http://127.0.0.1:1/events",
    internalBaseUrl: "http://127.0.0.1:8080",
    credentials: parseCredentials(
      {
        mode: "user",
        username: "erin",
        password: "secret",
        session: "good",
      },
      testConfig(),
    ),
    config: testConfig({ instagramPollIntervalMs: 60_000 }),
    logger,
    server,
    callbacks: {
      onEvent: (_event: BridgeEventPayload) => undefined,
      onStatus: () => undefined,
    },
  };
}

async function startedSession(
  fake: FakeInstagram,
): Promise<InstagramUserSession> {
  const session = new InstagramUserSession(context(), () => fake.asClient());
  await session.start();
  await (session as unknown as { initialSync: Promise<void> | null })
    .initialSync;
  expect(session.status().state).toBe("connected");
  fake.requestCalls.length = 0;
  return session;
}

function storyItem(pk: string, ownerPk: string, overrides: Json = {}): Json {
  return {
    pk,
    id: `${pk}_${ownerPk}`,
    media_type: 1,
    taken_at: 1_700_001_000,
    expiring_at: 1_700_009_640,
    image_versions2: {
      candidates: [
        { url: `https://cdn.example/${pk}.jpg`, width: 1080, height: 1920 },
      ],
    },
    ...overrides,
  };
}

function trayBody(): Json {
  return {
    status: "ok",
    tray: [
      {
        user: {
          pk: 77,
          username: "erin",
          full_name: "Erin E",
          profile_pic_url:
            "https://scontent.cdninstagram.com/v/t51/erin_s150x150.jpg",
        },
        latest_reel_media: 1_700_002_000,
        expiring_at: 1_700_008_400,
        media_count: 2,
        seen: 1,
        items: [
          {
            pk: "6001",
            id: "6001_77",
            media_type: 1,
            taken_at: 1_700_001_000,
            expiring_at: 1_700_008_700,
            image_versions2: {
              candidates: [
                {
                  url: "http://insecure.example/small.jpg",
                  width: 1080,
                  height: 1920,
                },
                {
                  url: "https://cdn.example/6001_small.jpg",
                  width: 320,
                  height: 568,
                },
                {
                  url: "https://cdn.example/6001_big.jpg",
                  width: 1080,
                  height: 1920,
                },
              ],
            },
          },
          {
            pk: "6002",
            id: "6002_77",
            media_type: 2,
            taken_at: 1_700_002_000,
            expiring_at: 1_700_008_400,
            image_versions2: {
              candidates: [
                {
                  url: "https://cdn.example/thumb150.jpg?stp=dst-jpg_s150x150",
                  width: 150,
                  height: 150,
                },
              ],
            },
            video_versions: [
              {
                url: "http://insecure.example/6002.mp4",
                width: 1920,
                height: 1080,
              },
              {
                url: "https://cdn.example/6002.mp4",
                width: 720,
                height: 1280,
              },
            ],
            video_duration: 4.2,
            has_audio: true,
          },
        ],
      },
      {
        user: { pk: 88, username: "frank", full_name: "Frank F" },
        latest_reel_media: 1_700_003_000,
        media_count: 1,
      },
      {
        user: { pk: 99, username: "ghost", full_name: "Ghost" },
        media_count: 0,
      },
      {
        username: "nouser",
        media_count: 1,
        items: [storyItem("7001", "100")],
      },
      {
        user: { pk: 77, username: "erin", full_name: "Erin E" },
        media_count: 2,
        seen: 0,
        items: [
          storyItem("6003", "77", {
            taken_at: 1_700_002_500,
            expiring_at: 1_700_008_600,
          }),
          storyItem("6001", "77", { expiring_at: 1_700_008_600 }),
        ],
      },
    ],
  };
}

function reelBody(
  pk: string,
  username: string,
  items: Json[],
  overrides: Json = {},
): Json {
  return {
    status: "ok",
    reel: {
      id: 9000,
      latest_reel_media: 1_700_004_000,
      expiring_at: 1_700_010_000,
      seen: 2,
      reel_type: "user_reel",
      user: {
        pk: Number(pk),
        username,
        full_name: username.toUpperCase(),
        profile_pic_url: `https://cdn.example/${username}.jpg`,
      },
      items,
      media_count: items.length,
      ...overrides,
    },
  };
}

describe("Instagram stories normalization", () => {
  it("normalizes image/video items, https candidates, dimensions, durations and tray dedupe", () => {
    const tray = normalizeInstagramStoriesTray(trayBody());
    expect(tray).not.toBeNull();
    expect(tray).toHaveLength(2);
    expect(tray!.map((entry) => entry.user.pk)).toEqual(["77", "88"]);

    const erin = tray![0]!;
    expect(erin).toMatchObject({
      user: {
        pk: "77",
        username: "erin",
        full_name: "Erin E",
        avatar_url:
          "https://scontent.cdninstagram.com/v/t51/erin_s320x320.jpg",
      },
      latest_taken_at: 1_700_002_500,
      expiring_at: 1_700_008_700,
      media_count: 3,
      seen_count: 1,
    });
    expect(erin.items.map((item) => item.id)).toEqual([
      "6001_77",
      "6002_77",
      "6003_77",
    ]);
    expect(erin.items[0]).toEqual({
      id: "6001_77",
      pk: "6001",
      media_type: "image",
      url: "https://cdn.example/6001_big.jpg",
      thumbnail_url: null,
      width: 1080,
      height: 1920,
      duration_ms: null,
      taken_at: 1_700_001_000,
      expiring_at: 1_700_008_700,
      has_audio: false,
    });
    expect(erin.items[1]).toEqual({
      id: "6002_77",
      pk: "6002",
      media_type: "video",
      url: "https://cdn.example/6002.mp4",
      thumbnail_url:
        "https://cdn.example/thumb150.jpg?stp=dst-jpg_s640x640",
      width: 720,
      height: 1280,
      duration_ms: 4_200,
      taken_at: 1_700_002_000,
      expiring_at: 1_700_008_400,
      has_audio: true,
    });

    // Missing items are kept for the bounded per-user fallback.
    const frank = tray![1]!;
    expect(frank).toMatchObject({
      user: { pk: "88", username: "frank" },
      latest_taken_at: 1_700_003_000,
      media_count: 1,
      seen_count: 0,
      items: [],
    });
  });

  it("rejects malformed or failed tray bodies and accepts an empty tray", () => {
    expect(normalizeInstagramStoriesTray(null)).toBeNull();
    expect(normalizeInstagramStoriesTray({ status: "fail" })).toBeNull();
    expect(
      normalizeInstagramStoriesTray({ status: "ok", tray: "nope" }),
    ).toBeNull();
    expect(normalizeInstagramStoriesTray({ status: "ok", tray: [] })).toEqual(
      [],
    );
  });

  it("normalizes a single-user story response and returns null when empty", () => {
    const reel = normalizeInstagramUserStory(
      reelBody("88", "frank", [storyItem("7001", "88")]),
    );
    expect(reel).toMatchObject({
      user: {
        pk: "88",
        username: "frank",
        full_name: "FRANK",
        avatar_url: "https://cdn.example/frank.jpg",
      },
      latest_taken_at: 1_700_004_000,
      expiring_at: 1_700_010_000,
      media_count: 1,
      seen_count: 2,
    });
    expect(reel!.items).toHaveLength(1);

    expect(normalizeInstagramUserStory({ status: "ok", reel: null })).toBeNull();
    expect(
      normalizeInstagramUserStory({ status: "ok", reel: { items: [] } }),
    ).toBeNull();
    expect(normalizeInstagramUserStory({ status: "fail" })).toBeNull();
  });

  it("validates numeric user pks", () => {
    expect(normalizeInstagramUserPk(" 12345 ")).toBe("12345");
    expect(normalizeInstagramUserPk("")).toBeNull();
    expect(normalizeInstagramUserPk("abc")).toBeNull();
    expect(normalizeInstagramUserPk("1_2")).toBeNull();
    expect(normalizeInstagramUserPk("1".repeat(31))).toBeNull();
  });
});

describe("Instagram stories fetching", () => {
  it("posts the reels_tray request with expected auth params and normalizes the tray", async () => {
    const fake = new FakeInstagram();
    const body = trayBody();
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") return body;
      // Frank's missing items are filled through the user story fallback.
      return reelBody("88", "frank", [
        storyItem("7002", "88", { taken_at: 1_700_003_000 }),
      ]);
    };
    const page = await fetchInstagramStories(fake.asClient());
    expect(page.status).toBe("ok");
    expect(Number.isNaN(Date.parse(page.fetched_at))).toBe(false);
    expect(page.tray.map((entry) => entry.user.pk)).toEqual(["77", "88"]);
    expect(page.tray[1]!.items).toHaveLength(1);
    expect(page.tray[1]!.items[0]).toMatchObject({
      id: "7002_88",
      media_type: "image",
      url: "https://cdn.example/7002.jpg",
    });

    const trayCall = fake.requestCalls[0]!;
    expect(trayCall.url).toBe("/api/v1/feed/reels_tray/");
    expect(trayCall.method).toBe("POST");
    expect(trayCall.form).toEqual({
      supported_capabilities_new: '{"test":true}',
      reason: "cold_start",
      _csrftoken: "csrf-token",
      _uuid: "uuid-test",
    });
    const fallbackCall = fake.requestCalls.find((call) =>
      call.url?.includes("/feed/user/88/story/"),
    );
    expect(fallbackCall?.method).toBe("GET");
    expect(fallbackCall?.qs).toEqual({
      supported_capabilities_new: '{"test":true}',
    });
    // Never marks anything as seen.
    expect(fake.media.seen).not.toHaveBeenCalled();
    expect(
      fake.requestCalls.some((call) => call.url?.includes("seen")),
    ).toBe(false);
  });

  it("swallows non-fatal fallback failures and drops still-empty entries", async () => {
    const fake = new FakeInstagram();
    fake.state.cookieUserId = "99";
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") {
        return {
          status: "ok",
          tray: [
            {
              user: { pk: 88, username: "frank" },
              media_count: 1,
              latest_reel_media: 1_700_003_000,
            },
            {
              user: { pk: 99, username: "grace" },
              media_count: 1,
              latest_reel_media: 1_700_004_000,
            },
          ],
        };
      }
      if (options.url?.includes("/feed/user/88/story/")) {
        throw igError(500, "boom");
      }
      return reelBody("99", "grace", [
        storyItem("7003", "99", { taken_at: 1_700_004_000 }),
      ]);
    };
    const page = await fetchInstagramStories(fake.asClient(), () => false);
    expect(page.tray).toHaveLength(1);
    expect(page.tray[0]!.user.pk).toBe("99");
    expect(page.tray[0]!.items).toHaveLength(1);
  });

  it("propagates fatal fallback errors instead of masking an expired session", async () => {
    const fake = new FakeInstagram();
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") {
        return {
          status: "ok",
          tray: [
            {
              user: { pk: 88, username: "frank" },
              media_count: 1,
              latest_reel_media: 1_700_003_000,
            },
          ],
        };
      }
      throw igError(401, "login_required");
    };
    await expect(
      fetchInstagramStories(fake.asClient(), (error) => {
        const response = (error as { response?: { statusCode?: number } })
          .response;
        return response?.statusCode === 401;
      }),
    ).rejects.toMatchObject({ name: "IgResponseError" });
  });

  it("bounds the per-user fallback to 12 users", async () => {
    const fake = new FakeInstagram();
    fake.state.cookieUserId = "101";
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") {
        return {
          status: "ok",
          tray: Array.from({ length: 15 }, (_, index) => ({
            user: { pk: 101 + index, username: `u${index}` },
            media_count: 1,
            latest_reel_media: 1_700_003_000 + index,
          })),
        };
      }
      const pk = /\/feed\/user\/(\d+)\/story\//.exec(options.url ?? "")?.[1] ?? "0";
      return reelBody(pk, `u${pk}`, [storyItem(`8${pk}`, pk)]);
    };
    const page = await fetchInstagramStories(fake.asClient());
    expect(page.tray).toHaveLength(12);
    const storyCalls = fake.requestCalls.filter((call) =>
      call.url?.includes("/story/"),
    );
    expect(storyCalls).toHaveLength(12);
    expect(fake.requestCalls).toHaveLength(13);
  });

  it("includes the signed-in account's own story when the tray omits it", async () => {
    const fake = new FakeInstagram();
    fake.state.cookieUserId = "42";
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") {
        return {
          status: "ok",
          tray: [
            {
              user: { pk: 88, username: "frank" },
              media_count: 1,
              latest_reel_media: 1_700_003_000,
              items: [storyItem("7001", "88")],
            },
          ],
        };
      }
      if (options.url === "/api/v1/feed/user/42/story/") {
        return reelBody("42", "me", [
          storyItem("7100", "42", { taken_at: 1_700_005_000 }),
        ]);
      }
      return reelBody("88", "frank", []);
    };
    const page = await fetchInstagramStories(fake.asClient());
    expect(page.tray.map((entry) => entry.user.pk)).toEqual(["42", "88"]);
    expect(page.tray[0]!.user.username).toBe("me");
  });

  it("resolves a single user story and returns null when there is no reel", async () => {
    const fake = new FakeInstagram();
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/user/88/story/") {
        return reelBody("88", "frank", [storyItem("7001", "88")]);
      }
      return { status: "ok", reel: null };
    };
    const reel = await resolveInstagramUserStory(fake.asClient(), "88");
    expect(reel?.user.pk).toBe("88");
    expect(reel?.items).toHaveLength(1);
    expect(fake.requestCalls[0]).toMatchObject({
      url: "/api/v1/feed/user/88/story/",
      method: "GET",
    });
    const missing = await resolveInstagramUserStory(fake.asClient(), "99");
    expect(missing).toBeNull();
    await expect(
      resolveInstagramUserStory(fake.asClient(), "bad!"),
    ).rejects.toMatchObject({ code: "bad_request", statusCode: 400 });
  });

  it("wraps tray failures and malformed bodies in InstagramStoriesUnavailableError", async () => {
    const fake = new FakeInstagram();
    fake.handler = () => {
      throw igError(500, "boom");
    };
    await expect(fetchInstagramStories(fake.asClient())).rejects.toMatchObject({
      name: "InstagramStoriesUnavailableError",
      message: "Instagram stories are unavailable right now.",
    });

    fake.handler = () => ({ status: "ok" });
    const malformed = fetchInstagramStories(fake.asClient());
    await expect(malformed).rejects.toBeInstanceOf(
      InstagramStoriesUnavailableError,
    );
  });
});

describe("InstagramUserSession stories", () => {
  it("returns the normalized tray and never calls seen", async () => {
    const fake = new FakeInstagram();
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") return trayBody();
      return reelBody("88", "frank", [storyItem("7002", "88")]);
    };
    const session = await startedSession(fake);
    const page = await session.instagramStories();
    expect(page.status).toBe("ok");
    expect(page.tray).toHaveLength(2);
    expect(fake.requestCalls[0]!.url).toBe("/api/v1/feed/reels_tray/");
    expect(fake.media.seen).not.toHaveBeenCalled();
    await session.stop();
  });

  it("validates user_pk before calling Instagram and maps empty story to null", async () => {
    const fake = new FakeInstagram();
    fake.handler = () => ({ status: "ok", reel: null });
    const session = await startedSession(fake);
    await expect(session.instagramUserStory("bad!")).rejects.toMatchObject({
      name: "BadRequestError",
      code: "bad_request",
      statusCode: 400,
    });
    expect(fake.requestCalls).toHaveLength(0);
    expect(await session.instagramUserStory("88")).toBeNull();
    expect(fake.requestCalls[0]!.url).toBe("/api/v1/feed/user/88/story/");
    await session.stop();
  });

  it("maps 500 and malformed payloads to 502, 429 to rate limit and 401 to expired session", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);

    fake.handler = () => {
      throw igError(500, "boom");
    };
    await expect(session.instagramStories()).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 502,
      message: "Instagram stories are unavailable right now.",
    });

    fake.handler = () => ({ status: "ok" });
    await expect(session.instagramStories()).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      statusCode: 502,
      message: "Instagram stories are unavailable right now.",
    });

    fake.handler = () => {
      throw igError(429, "rate limit");
    };
    await expect(session.instagramStories()).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      statusCode: 429,
      message: "Instagram is rate limiting requests; try again shortly.",
    });
    await session.stop();

    const expiredFake = new FakeInstagram();
    const expiredSession = await startedSession(expiredFake);
    expiredFake.handler = () => {
      throw igError(401, "login_required");
    };
    await expect(expiredSession.instagramStories()).rejects.toMatchObject({
      name: "UnauthorizedError",
      code: "unauthorized",
      statusCode: 401,
      message: "Instagram signed this session out. Sign in again to reconnect.",
    });
    expect(expiredSession.status()).toMatchObject({
      state: "error",
      connected: false,
    });
  });
});
