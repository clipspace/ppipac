//Co-created by ai DeepSeek V4.1 Flash 1214
import { readFileSync } from "node:fs";

import { IgPrivateUserError, IgResponseError, IgUserHasLoggedOutError } from "instagram-private-api";
import { describe, expect, it, vi } from "vitest";

import type { InstagramClient } from "../src/instagram-user/client.js";
import {
  InstagramReelsUnavailableError,
  fetchInstagramReels,
  normalizeInstagramFeedPage,
  normalizeInstagramReelsPage,
  resolveInstagramMedia,
  shortcodeToMediaPk,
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

function igError(statusCode: number, message = "boom"): IgResponseError {
  return new IgResponseError(
    fakeResponse({ message, status: "fail" }, statusCode),
  );
}

class FakeInstagram {
  readonly requestCalls: Array<{
    url?: string;
    method?: string;
    form?: Record<string, unknown>;
    qs?: Record<string, unknown>;
    headers?: Record<string, unknown>;
  }> = [];

  handler: (options: {
    url?: string;
    method?: string;
  }) => unknown = () => ({ status: "ok" });

  readonly request = {
    send: vi.fn(async (options: {
      url?: string;
      method?: string;
      form?: Record<string, unknown>;
      qs?: Record<string, unknown>;
      headers?: Record<string, unknown>;
    }) => {
      // Session validation uses the authenticated inbox endpoint; tests below
      // assert on browse endpoint calls, so keep them separate.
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
    directInbox: () => ({
      moreAvailable: false,
      items: async () => [],
    }),
  };

  readonly media = {
    info: vi.fn(async (_pk: string): Promise<unknown> => ({ items: [] })),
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
        username: "me",
        password: "secret",
        session: "good",
      },
      testConfig(),
    ),
    config: testConfig({ instagramPollIntervalMs: 2_000 }),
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
  return session;
}

describe("Instagram feed normalization", () => {
  it("normalizes photos, videos, carousels, avatars and pagination", () => {
    const page = normalizeInstagramFeedPage(fixture("instagram-feed.json"), null);
    expect(page.next_cursor).toBe("feed-cursor-2");
    expect(page.items).toHaveLength(3);

    const photo = page.items[0]!;
    expect(photo).toMatchObject({
      id: "1001_42",
      kind: "photo",
      caption: "hello from the timeline",
      taken_at: 1_700_000_000,
      like_count: 12,
      comment_count: 3,
      author: {
        pk: "42",
        username: "alice",
        full_name: "Alice A",
        avatar_url:
          "https://scontent-lhr.cdninstagram.com/v/t51/a_big.jpg?stp=dst-jpg_s320x320&oh=111&oe=AAA",
      },
    });
    expect(photo.media).toEqual([
      {
        id: "1001_42",
        kind: "photo",
        url: "https://scontent-lhr.cdninstagram.com/v/t51/photo_large.jpg",
        width: 1080,
        height: 1080,
        video_url: null,
        duration_ms: null,
      },
    ]);

    const video = page.items[1]!;
    expect(video.kind).toBe("video");
    expect(video.caption).toBeNull();
    expect(video.comment_count).toBeNull();
    expect(video.author.avatar_url).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51/b.jpg?stp=dst-jpg_s320x320",
    );
    expect(video.media).toEqual([
      {
        id: "1002_7",
        kind: "video",
        url: "https://scontent-lhr.cdninstagram.com/v/t51/video_cover.jpg",
        width: 720,
        height: 1280,
        video_url: "https://scontent-lhr.cdninstagram.com/v/t51/video_1080.mp4",
        duration_ms: 12_500,
      },
    ]);

    const carousel = page.items[2]!;
    expect(carousel.kind).toBe("carousel");
    expect(carousel.like_count).toBe(0);
    expect(carousel.media).toHaveLength(2);
    expect(carousel.media[0]).toMatchObject({
      id: "2001",
      kind: "photo",
      url: "https://scontent-lhr.cdninstagram.com/v/t51/carousel_1.jpg",
    });
    // Missing child ids get deterministic parent-based ids.
    expect(carousel.media[1]).toMatchObject({
      id: "1003_9-2",
      kind: "video",
      video_url: "https://scontent-lhr.cdninstagram.com/v/t51/carousel_2.mp4",
      duration_ms: 5_000,
    });
  });

  it("ignores malformed feed bodies instead of fabricating an empty page", () => {
    expect(normalizeInstagramFeedPage(null, null)).toBeNull();
    expect(
      normalizeInstagramFeedPage(
        { status: "fail", message: "please wait" },
        null,
      ),
    ).toBeNull();
    expect(normalizeInstagramFeedPage({ status: "ok" }, null)).toBeNull();
  });

  it("clamps oversized JS numbers to values the server can deserialize", () => {
    const page = normalizeInstagramFeedPage(
      {
        status: "ok",
        feed_items: [
          {
            media_or_ad: {
              id: "999_1",
              media_type: 2,
              taken_at: 1e30,
              user: { pk: "1", username: "u", full_name: "U" },
              image_versions2: {
                candidates: [
                  {
                    url: "https://cdn.example/huge.jpg",
                    width: 1e20,
                    height: 1e20,
                  },
                ],
              },
              video_versions: [
                { url: "https://cdn.example/huge.mp4", width: 720, height: 1280 },
              ],
              video_duration: 1e20,
              like_count: 1e20,
            },
          },
        ],
      },
      null,
    );
    expect(page).not.toBeNull();
    expect(page!.items[0]!.taken_at).toBe(Number.MAX_SAFE_INTEGER);
    expect(page!.items[0]!.like_count).toBe(Number.MAX_SAFE_INTEGER);
    expect(page!.items[0]!.media[0]!.width).toBe(4_294_967_295);
    expect(page!.items[0]!.media[0]!.height).toBe(4_294_967_295);
    expect(page!.items[0]!.media[0]!.duration_ms).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("stops pagination when more_available is false or the cursor repeats", () => {
    const exhausted = normalizeInstagramFeedPage(
      {
        feed_items: [],
        more_available: false,
        next_max_id: "should-not-be-used",
      },
      null,
    );
    expect(exhausted.next_cursor).toBeNull();

    const repeated = normalizeInstagramFeedPage(
      { feed_items: [], more_available: true, next_max_id: "same" },
      "same",
    );
    expect(repeated.next_cursor).toBeNull();
  });
});

describe("Instagram reels normalization", () => {
  it("normalizes clips items with counts, thumbnails and pagination", () => {
    const page = normalizeInstagramReelsPage(
      fixture("instagram-reels.json"),
      null,
    );
    expect(page).not.toBeNull();
    expect(page!.next_cursor).toBe("reels-cursor-2");
    expect(page!.items).toHaveLength(2);

    const first = page!.items[0]!;
    expect(first).toMatchObject({
      id: "5001_42",
      caption: "reel one",
      taken_at: 1_700_001_000,
      play_count: 100,
      like_count: 7,
      video_url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
      thumbnail_url:
        "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg_s640x640",
      width: 1080,
      height: 1920,
      duration_ms: 15_200,
      author: {
        pk: "42",
        username: "alice",
        full_name: "Alice A",
        avatar_url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_avatar.jpg?oh=222&oe=BBB",
      },
    });

    const second = page!.items[1]!;
    expect(second.play_count).toBe(55);
    expect(second.like_count).toBeNull();
    expect(second.thumbnail_url).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51/dave_thumb.jpg?stp=dst-jpg_s640x640",
    );
    expect(second.duration_ms).toBe(8_000);
  });

  it("normalizes the legacy reels tray fallback", () => {
    const page = normalizeInstagramReelsPage(
      fixture("instagram-reels-tray.json"),
      null,
    );
    expect(page).not.toBeNull();
    expect(page!.next_cursor).toBeNull();
    expect(page!.items).toHaveLength(1);
    expect(page!.items[0]).toMatchObject({
      id: "6001_77",
      caption: "tray clip",
      play_count: 44,
      video_url:
        "https://scontent-lhr.cdninstagram.com/v/t51/tray_clip.mp4",
      width: 1080,
      height: 1920,
      duration_ms: 3_400,
      author: {
        pk: "77",
        username: "erin",
        full_name: "Erin E",
      },
    });
  });
});

describe("Instagram media shortcode lookup", () => {
  it("decodes shortcodes into media pks with known vectors", () => {
    expect(shortcodeToMediaPk("Dd1gQBsCWE8")).toBe("3996242083173720380");
    expect(shortcodeToMediaPk("Ceyjk2WuKsZ")).toBe("2860505177225997081");
    expect(shortcodeToMediaPk("DH3tWudxIKB")).toBe("3600545900919030401");
    expect(shortcodeToMediaPk("DEiyb48AeB9")).toBe("3540614075954356349");
    expect(shortcodeToMediaPk("DF5s0duxDts")).toBe("3565077699422862188");
    expect(shortcodeToMediaPk("BjNLpA1AhXM")).toBe("1787135824035452364");
  });

  it("rejects malformed shortcodes", () => {
    expect(shortcodeToMediaPk("")).toBeNull();
    expect(shortcodeToMediaPk("abcd")).toBeNull();
    expect(shortcodeToMediaPk("bad!")).toBeNull();
    expect(shortcodeToMediaPk("abc def")).toBeNull();
    expect(shortcodeToMediaPk("a".repeat(33))).toBeNull();
  });

  it("resolves media info into the reels item shape", async () => {
    const fake = new FakeInstagram();
    const media = (fixture("instagram-reels.json").items as Json[])[0]!.media;
    fake.media.info.mockResolvedValueOnce({ items: [media] });
    const session = await startedSession(fake);

    const item = await session.instagramMedia("Dd1gQBsCWE8");
    expect(fake.media.info).toHaveBeenCalledWith("3996242083173720380");
    expect(item).toMatchObject({
      id: "5001_42",
      caption: "reel one",
      video_url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
      thumbnail_url:
        "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg_s640x640",
      width: 1080,
      height: 1920,
      duration_ms: 15_200,
      author: { pk: "42", username: "alice" },
    });
    await session.stop();
  });

  it("tolerates a missing author on media info responses", async () => {
    const fake = new FakeInstagram();
    fake.media.info.mockResolvedValueOnce({
      items: [
        {
          id: "7001_99",
          media_type: 2,
          taken_at: 1700002000,
          video_versions: [
            {
              url: "https://cdn.example/no_user.mp4",
              width: 720,
              height: 1280,
            },
          ],
          video_duration: 4,
        },
      ],
    });
    const session = await startedSession(fake);

    const item = await session.instagramMedia("Ceyjk2WuKsZ");
    expect(item).toMatchObject({
      id: "7001_99",
      video_url: "https://cdn.example/no_user.mp4",
      author: { pk: "0", username: "", full_name: "", avatar_url: null },
    });
    await session.stop();
  });

  it("maps missing items and 404 responses to 404 not_found", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);

    fake.media.info.mockResolvedValueOnce({ items: [] });
    await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
      name: "NotFoundError",
      code: "not_found",
      statusCode: 404,
      message: "Instagram media not found.",
    });

    fake.media.info.mockRejectedValueOnce(igError(404, "not found"));
    await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
      name: "NotFoundError",
      code: "not_found",
      statusCode: 404,
    });
    await session.stop();
  });

  it("rejects malformed shortcodes before calling Instagram", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);
    fake.media.info.mockClear();

    await expect(session.instagramMedia("bad!")).rejects.toMatchObject({
      name: "BadRequestError",
      code: "bad_request",
      statusCode: 400,
    });
    expect(fake.media.info).not.toHaveBeenCalled();
    await session.stop();
  });

  it("maps 401 to unauthorized and 429 to rate limiting", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);

    fake.media.info.mockRejectedValueOnce(igError(429, "rate limited"));
    await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 429,
      message: "Instagram is rate limiting requests; try again shortly.",
    });

    fake.media.info.mockRejectedValueOnce(igError(401, "login_required"));
    await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
      name: "UnauthorizedError",
      code: "unauthorized",
      statusCode: 401,
      message: "Instagram signed this session out. Sign in again to reconnect.",
    });
    expect(session.status()).toMatchObject({
      state: "error",
      connected: false,
    });
  });

  it("maps unexpected media payloads and failures to 502", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);

    fake.media.info.mockResolvedValueOnce({ items: [{ id: "1_2" }] });
    await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 502,
      message: "Instagram media is unavailable right now.",
    });

    fake.media.info.mockRejectedValueOnce(igError(500, "boom"));
    await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
      statusCode: 502,
      message: "Instagram media is unavailable right now.",
    });
    await session.stop();
  });

  it("resolves directly through resolveInstagramMedia", async () => {
    const fake = new FakeInstagram();
    const media = (fixture("instagram-reels.json").items as Json[])[1]!.media;
    fake.media.info.mockResolvedValueOnce({ items: [media] });
    const item = await resolveInstagramMedia(
      fake.asClient(),
      "Dd4130dzCrh",
    );
    expect(fake.media.info).toHaveBeenCalledTimes(1);
    expect(item.id).toBe("5002_43");
    expect(item.video_url).toBe(
      "https://scontent-lhr.cdninstagram.com/v/t51/dave_reel.mp4",
    );
  });
});

describe("InstagramUserSession browsing", () => {
  it("fetches timeline pages and passes the opaque cursor as max_id", async () => {
    const fake = new FakeInstagram();
    const feedFixture = fixture("instagram-feed.json");
    fake.handler = () => feedFixture;
    const session = await startedSession(fake);

    const first = await session.instagramFeed(null);
    expect(first.items).toHaveLength(3);
    expect(first.next_cursor).toBe("feed-cursor-2");
    const firstCall = fake.requestCalls[0]!;
    expect(firstCall.url).toBe("/api/v1/feed/timeline/");
    expect(firstCall.method).toBe("POST");
    expect(firstCall.form).toMatchObject({
      reason: "cold_start_fetch",
      _csrftoken: "csrf-token",
      device_id: "android-test",
      _uuid: "uuid-test",
    });
    expect(firstCall.form?.["max_id"]).toBeUndefined();

    const second = await session.instagramFeed("feed-cursor-2");
    expect(second.next_cursor).toBeNull(); // repeated cursor terminates paging
    const secondCall = fake.requestCalls[1]!;
    expect(secondCall.form).toMatchObject({
      reason: "pagination",
      max_id: "feed-cursor-2",
    });
    await session.stop();
  });

  it("fetches reels from clips/discover and forwards the cursor", async () => {
    const fake = new FakeInstagram();
    const reelsFixture = fixture("instagram-reels.json");
    fake.handler = () => reelsFixture;
    const session = await startedSession(fake);

    const page = await session.instagramReels("reels-cursor-1");
    expect(page.items).toHaveLength(2);
    expect(page.next_cursor).toBe("reels-cursor-2");
    const call = fake.requestCalls[0]!;
    expect(call.url).toBe("/api/v1/clips/discover/");
    expect(call.method).toBe("POST");
    expect(call.qs).toEqual({ max_id: "reels-cursor-1" });
    expect(call.form).toMatchObject({
      _csrftoken: "csrf-token",
      _uuid: "uuid-test",
      device_id: "android-test",
      max_id: "reels-cursor-1",
    });
    await session.stop();
  });

  it("falls back when the first reels endpoint returns an empty page", async () => {
    const fake = new FakeInstagram();
    const reels = fixture("instagram-reels.json");
    fake.handler = (options) => {
      if (options.url === "/api/v1/clips/connected/") return reels;
      return {
        status: "ok",
        items: [],
        paging_info: { more_available: false, max_id: "" },
      };
    };
    const session = await startedSession(fake);

    const page = await session.instagramReels(null);
    expect(page.items).toHaveLength(2);
    expect(fake.requestCalls.map((call) => call.url)).toEqual([
      "/api/v1/clips/discover/",
      "/api/v1/clips/connected/",
    ]);
    await session.stop();
  });

  it("does not restart the reels tray on a deep pagination fallback", async () => {
    const fake = new FakeInstagram();
    fake.handler = () => {
      throw igError(404, "not found");
    };
    const session = await startedSession(fake);
    await expect(session.instagramReels("deep-cursor")).rejects.toMatchObject({
      statusCode: 502,
      message: "Instagram reels are unavailable right now.",
    });
    expect(fake.requestCalls.map((call) => call.url)).toEqual([
      "/api/v1/clips/discover/",
      "/api/v1/clips/connected/",
      "/api/v1/clips/home/",
    ]);
    await session.stop();
  });

  it("falls back through clips endpoints to the reels tray", async () => {
    const fake = new FakeInstagram();
    const tray = fixture("instagram-reels-tray.json");
    fake.handler = (options) => {
      if (options.url === "/api/v1/feed/reels_tray/") return tray;
      throw igError(404, "not found");
    };
    const session = await startedSession(fake);

    const page = await session.instagramReels(null);
    expect(page.items).toHaveLength(1);
    expect(page.next_cursor).toBeNull();
    expect(fake.requestCalls.map((call) => call.url)).toEqual([
      "/api/v1/clips/discover/",
      "/api/v1/clips/connected/",
      "/api/v1/clips/home/",
      "/api/v1/feed/reels_tray/",
    ]);
    expect(fake.requestCalls[3]!.form).toMatchObject({
      reason: "cold_start",
    });
    await session.stop();
  });

  it("reports an expired session honestly with 401", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);

    fake.handler = () => {
      throw igError(401, "login_required");
    };
    await expect(session.instagramFeed(null)).rejects.toMatchObject({
      name: "UnauthorizedError",
      code: "unauthorized",
      statusCode: 401,
      message: "Instagram signed this session out. Sign in again to reconnect.",
    });
    expect(session.status()).toMatchObject({
      state: "error",
      connected: false,
      last_error:
        "Instagram signed this session out. Sign in again to reconnect.",
    });
  });

  it("treats user_has_logged_out as an expired session", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);
    fake.handler = () => {
      throw new IgUserHasLoggedOutError(
        fakeResponse({ message: "user_has_logged_out" }, 400),
      );
    };
    await expect(session.instagramReels(null)).rejects.toMatchObject({
      code: "unauthorized",
      statusCode: 401,
      message: "Instagram signed this session out. Sign in again to reconnect.",
    });
    expect(fake.requestCalls).toHaveLength(1);
    expect(session.status().state).toBe("error");
  });

  it("maps a malformed timeline body to an honest 502 error", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);
    fake.handler = () => ({ status: "fail", message: "please wait" });
    await expect(session.instagramFeed(null)).rejects.toMatchObject({
      code: "bridge_unavailable",
      statusCode: 502,
      message: "Instagram feed is unavailable right now.",
    });
    await session.stop();
  });

  it("refuses to browse before the session is connected", async () => {
    const fake = new FakeInstagram();
    const session = new InstagramUserSession(context(), () => fake.asClient());
    await expect(session.instagramFeed(null)).rejects.toMatchObject({
      code: "unauthorized",
      statusCode: 401,
      message: expect.stringContaining("not connected"),
    });
    expect(fake.requestCalls).toHaveLength(0);
  });

  it("maps unavailable feed and rate-limit failures to honest errors", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);

    fake.handler = () => {
      throw igError(500, "boom");
    };
    await expect(session.instagramFeed(null)).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 502,
      message: "Instagram feed is unavailable right now.",
    });

    await expect(session.instagramReels(null)).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 502,
      message: "Instagram reels are unavailable right now.",
    });

    fake.handler = () => {
      throw igError(429, "rate limit");
    };
    await expect(session.instagramFeed(null)).rejects.toMatchObject({
      statusCode: 429,
      message: "Instagram is rate limiting requests; try again shortly.",
    });
    await session.stop();
  });

  it("does not mask auth failures while trying reels fallbacks", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);
    fake.handler = () => {
      throw igError(401, "login_required");
    };
    await expect(session.instagramReels(null)).rejects.toMatchObject({
      code: "unauthorized",
      statusCode: 401,
    });
    expect(fake.requestCalls).toHaveLength(1);
  });

  it("throws a typed error when every reels endpoint is unavailable", async () => {
    const fake = new FakeInstagram();
    fake.handler = () => {
      throw igError(500, "boom");
    };
    await expect(
      fetchInstagramReels(fake.asClient(), null, () => false),
    ).rejects.toBeInstanceOf(InstagramReelsUnavailableError);
    expect(fake.requestCalls).toHaveLength(4);
  });
});

describe("Instagram carousel/photo media resolution", () => {
  it("resolves a photo carousel into the general post shape with all children", async () => {
    const fake = new FakeInstagram();
    const carousel = {
      id: "8001_42",
      media_type: 8,
      taken_at: 1_700_002_000,
      like_count: 12,
      caption: { text: "carousel caption" },
      user: {
        pk: 42,
        username: "alice",
        full_name: "Alice",
        profile_pic_url: "https://cdn.example/avatar.jpg",
      },
      image_versions2: {
        candidates: [
          { url: "https://cdn.example/cover.jpg", width: 1080, height: 1080 },
        ],
      },
      carousel_media: [
        {
          id: "8001_1",
          media_type: 1,
          image_versions2: {
            candidates: [
              { url: "https://cdn.example/small.jpg", width: 320, height: 320 },
              { url: "https://cdn.example/big.jpg", width: 1080, height: 1350 },
            ],
          },
        },
        {
          id: "8001_2",
          media_type: 2,
          video_duration: 3.5,
          video_versions: [
            { url: "https://cdn.example/clip.mp4", width: 720, height: 1280 },
          ],
          image_versions2: {
            candidates: [
              { url: "https://cdn.example/clip_thumb.jpg", width: 640, height: 1138 },
            ],
          },
        },
        {
          id: "8001_3",
          media_type: 1,
          image_versions2: {
            candidates: [
              { url: "https://cdn.example/third.jpg", width: 1080, height: 1080 },
            ],
          },
        },
      ],
    };
    fake.media.info.mockResolvedValueOnce({ items: [carousel] });
    const session = await startedSession(fake);
    const item = await session.instagramMedia("Ceyjk2WuKsZ");
    expect(item).toMatchObject({
      id: "8001_42",
      kind: "post",
      shortcode: "Ceyjk2WuKsZ",
      media_id: "8001_42",
      caption: "carousel caption",
      author: { pk: "42", username: "alice", full_name: "Alice" },
      taken_at: 1_700_002_000,
      like_count: 12,
      video_url: "https://cdn.example/clip.mp4",
    });
    expect(item.media).toHaveLength(3);
    expect(item.media?.[0]).toMatchObject({
      type: "image",
      url: "https://cdn.example/big.jpg",
      width: 1080,
      height: 1350,
    });
    expect(item.media?.[1]).toMatchObject({
      type: "video",
      url: "https://cdn.example/clip.mp4",
      thumbnail_url:
        "https://cdn.example/clip_thumb.jpg",
      width: 720,
      height: 1280,
      duration_ms: 3_500,
    });
    expect(item.media?.[2]).toMatchObject({
      type: "image",
      url: "https://cdn.example/third.jpg",
    });
    await session.stop();
  });

  it("resolves a single photo post with an empty legacy video_url", async () => {
    const fake = new FakeInstagram();
    fake.media.info.mockResolvedValueOnce({
      items: [
        {
          id: "9001_42",
          media_type: 1,
          taken_at: 1_700_003_000,
          caption: { text: "photo caption" },
          user: { pk: 42, username: "alice", full_name: "Alice" },
          image_versions2: {
            candidates: [
              { url: "https://cdn.example/photo.jpg", width: 1080, height: 1350 },
            ],
          },
        },
      ],
    });
    const session = await startedSession(fake);
    const item = await session.instagramMedia("DH3tWudxIKB");
    expect(item).toMatchObject({
      id: "9001_42",
      kind: "post",
      shortcode: "DH3tWudxIKB",
      media_id: "9001_42",
      caption: "photo caption",
      video_url: "",
      thumbnail_url: "https://cdn.example/photo.jpg",
      media: [
        {
          type: "image",
          url: "https://cdn.example/photo.jpg",
          width: 1080,
          height: 1350,
          duration_ms: null,
        },
      ],
    });
    await session.stop();
  });

  it("keeps reels backward-compatible while exposing kind, shortcode and media list", async () => {
    const fake = new FakeInstagram();
    const media = (fixture("instagram-reels.json").items as Json[])[0]!.media;
    fake.media.info.mockResolvedValueOnce({ items: [media] });
    const session = await startedSession(fake);
    const item = await session.instagramMedia("Dd1gQBsCWE8");
    expect(item).toMatchObject({
      kind: "reel",
      shortcode: "Dd1gQBsCWE8",
      media_id: "5001_42",
      video_url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
    });
    expect(item.media).toHaveLength(1);
    expect(item.media?.[0]).toMatchObject({
      type: "video",
      url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
      width: 1080,
      height: 1920,
      duration_ms: 15_200,
    });
    await session.stop();
  });

  it("maps unavailable or empty carousel payloads to an honest 502", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);
    fake.media.info.mockResolvedValueOnce({
      items: [{ id: "1_2", media_type: 8, carousel_media: [] }],
    });
    await expect(session.instagramMedia("DH3tWudxIKB")).rejects.toMatchObject({
      name: "BridgeUnavailableError",
      code: "bridge_unavailable",
      statusCode: 502,
      message: "Instagram media is unavailable right now.",
    });
    await session.stop();
  });
});

describe("Instagram post/reel resolution hardening", () => {
  it("maps private, deleted and unavailable media errors to permanent 404", async () => {
    const fake = new FakeInstagram();
    const session = await startedSession(fake);
    const cases: Array<() => unknown> = [
      () => igError(400, "media_or_ad_not_found"),
      () => igError(403, "Not authorized to view this media"),
      () => igError(400, "Media not found or unavailable"),
      () => igError(400, "NotAuthorizedError"),
      () =>
        new IgPrivateUserError(
          fakeResponse({ message: "not authorized to view user", status: "fail" }, 400),
        ),
    ];
    for (const makeError of cases) {
      fake.media.info.mockRejectedValueOnce(makeError());
      await expect(session.instagramMedia("Dd1gQBsCWE8")).rejects.toMatchObject({
        name: "NotFoundError",
        code: "not_found",
        statusCode: 404,
        message: "Instagram media not found.",
      });
    }
    // A private/deleted 403 must not be mistaken for an expired session.
    expect(session.status()).toMatchObject({
      state: "connected",
      connected: true,
    });
    await session.stop();
  });

  it("maps direct resolveInstagramMedia private errors to 404 too", async () => {
    const fake = new FakeInstagram();
    fake.media.info.mockRejectedValueOnce(
      new IgResponseError(
        fakeResponse(
          { message: "media_or_ad_not_found", status: "fail" },
          400,
        ),
      ),
    );
    await expect(
      resolveInstagramMedia(fake.asClient(), "Dd1gQBsCWE8"),
    ).rejects.toMatchObject({
      name: "NotFoundError",
      code: "not_found",
      statusCode: 404,
    });
  });

  it("fills missing post media dimensions with numeric defaults", async () => {
    const fake = new FakeInstagram();
    fake.media.info.mockResolvedValueOnce({
      items: [
        {
          id: "8201_42",
          media_type: 8,
          taken_at: 1_700_020_000,
          user: { pk: 42, username: "alice", full_name: "Alice" },
          carousel_media: [
            {
              id: "8201_1",
              media_type: 1,
              image_versions2: {
                candidates: [{ url: "https://cdn.example/no-dims.jpg" }],
              },
            },
            {
              id: "8201_2",
              media_type: 2,
              video_versions: [{ url: "https://cdn.example/no-dims.mp4" }],
            },
          ],
        },
      ],
    });
    const item = await resolveInstagramMedia(fake.asClient(), "Ceyjk2WuKsZ");
    expect(typeof item.width).toBe("number");
    expect(typeof item.height).toBe("number");
    expect(item.media).toHaveLength(2);
    for (const entry of item.media ?? []) {
      expect(entry.width).toBe(0);
      expect(entry.height).toBe(0);
    }

    const page = normalizeInstagramFeedPage(
      {
        feed_items: [
          {
            media_or_ad: {
              id: "8301_42",
              media_type: 1,
              user: { pk: 42, username: "alice", full_name: "Alice" },
              image_versions2: {
                candidates: [{ url: "https://cdn.example/feed-no-dims.jpg" }],
              },
            },
          },
        ],
      },
      null,
    );
    expect(page?.items[0]?.media[0]).toMatchObject({
      width: 0,
      height: 0,
    });
    expect(typeof page?.items[0]?.media[0]?.width).toBe("number");
    expect(typeof page?.items[0]?.media[0]?.height).toBe("number");
  });
});
