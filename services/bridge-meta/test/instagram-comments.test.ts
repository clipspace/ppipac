import {
  IgActionSpamError,
  IgApiClient,
  IgLoginRequiredError,
  IgNetworkError,
  IgResponseError,
} from "instagram-private-api";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { LoggerLike } from "../src/events.js";
import type { InstagramClient } from "../src/instagram-user/client.js";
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
interface SentRequest {
  url: string;
  method?: string;
  qs?: Json;
  form?: { signed_body?: string };
}

const logs: unknown[] = [];
const record = (...args: unknown[]): void => void logs.push(args);
const logger: LoggerLike = {
  debug: record,
  info: record,
  warn: record,
  error: record,
};

/**
 * The real library client with only its transport replaced, so its URLs,
 * signing and idempotence token are exercised as shipped.
 */
const ig = new IgApiClient();
ig.state.generateDevice("comments-test");
const cookies: Record<string, string> = {
  ds_user_id: "42",
  sessionid: "sid",
  csrftoken: "csrf",
};
let handler: (request: SentRequest) => unknown = () => ({ status: "ok" });
let sent: SentRequest[] = [];
Object.defineProperties(ig.state, {
  cookieCsrfToken: { value: "csrf" },
  cookieUserId: { value: "42" },
  extractCookieValue: { value: (key: string) => cookies[key] ?? "" },
  deserialize: { value: async () => undefined },
  serialize: { value: async () => ({ cookies: [] }) },
});
ig.user.info = vi.fn(async () => ({
  pk: 42,
  username: "me",
  full_name: "Me",
})) as never;
ig.feed.directInbox = (() => ({
  moreAvailable: false,
  items: async () => [],
})) as never;
ig.request.send = (async (request: SentRequest) => {
  if (request.url === "/api/v1/direct_v2/inbox/") {
    return { statusCode: 200, body: { status: "ok" } };
  }
  sent.push(request);
  return { statusCode: 200, body: await handler(request) };
}) as never;

const config = testConfig({
  allowedOrigins: ["http://127.0.0.1:9"],
  mockBridges: false,
});
const app = buildServer(config, {
  manager: new MetaSessionManager({
    config,
    logger,
    instagramClientFactory: () => ig as InstagramClient,
  }),
});

const BASE = `/accounts/${INSTAGRAM_ACCOUNT_ID}`;
const headers = { "x-bridge-token": TOKEN };
const get = (path: string, query: Record<string, string>) =>
  app.inject({ method: "GET", url: `${BASE}${path}`, headers, query });
const post = (path: string, payload: Json) =>
  app.inject({ method: "POST", url: `${BASE}${path}`, headers, payload });
const COMMENTS = "/instagram/media/comments";
const REPLIES = `${COMMENTS}/replies`;
const SEEN = "/instagram/media/seen";

const startPayload = (credentials: Json): Json => ({
  source: "instagram",
  user_id: USER_ID,
  event_url: "http://127.0.0.1:9/events",
  internal_base_url: "http://127.0.0.1:9",
  credentials,
});

function signedForm(request: SentRequest | undefined): Json {
  const body = request?.form?.signed_body ?? "";
  return JSON.parse(body.slice(body.indexOf(".") + 1)) as Json;
}

function failure(body: Json, statusCode: number, ErrorType = IgResponseError) {
  return new ErrorType({
    request: { method: "POST", uri: { path: "/api/v1/media/1001/" } },
    statusCode,
    statusMessage: "Error",
    body: { status: "fail", ...body },
    headers: {},
  } as never);
}

async function sessionState(): Promise<unknown> {
  const response = await app.inject({ url: `${BASE}/status`, headers });
  return response.json().state;
}

const rawComment = (pk: string, extra: Json = {}): Json => ({
  pk,
  text: `text ${pk}`,
  created_at: 1_700_003_600,
  created_at_utc: 1_700_000_000,
  user: { pk: 7, username: "bob", full_name: "Bob", profile_pic_url: "https://cdn.example/b.jpg" },
  ...extra,
});

beforeEach(async () => {
  handler = () => ({ status: "ok" });
  const response = await post(
    "/start",
    startPayload({ mode: "user", username: "me", password: "x", session: "good" }),
  );
  expect(response.json().state).toBe("connected");
  sent = [];
  logs.length = 0;
});

afterAll(async () => {
  await app.close();
});

describe("reading Instagram comments", () => {
  it("normalizes a page and follows an opaque JSON min_id cursor", async () => {
    const minId = '{"cached_comments_cursor": "17900", "bifilter_token": "a&b="}';
    handler = () => ({
      status: "ok",
      comment_count: 31,
      has_more_comments: false,
      has_more_headload_comments: true,
      next_min_id: minId,
      comments: [
        rawComment("17900000000000001", { comment_like_count: 5, child_comment_count: 2 }),
        rawComment("17900000000000001"),
        rawComment("17900000000000002"),
        { pk: "no-user" },
      ],
    });
    const first = await get(COMMENTS, { media_id: "1001_42" });
    expect(first.statusCode).toBe(200);
    const author = {
      pk: "7",
      username: "bob",
      full_name: "Bob",
      avatar_url: "https://cdn.example/b.jpg",
    };
    expect(first.json()).toEqual({
      items: [
        {
          id: "17900000000000001",
          author,
          text: "text 17900000000000001",
          gif_url: null,
          created_at: 1_700_000_000,
          like_count: 5,
          reply_count: 2,
          parent_id: null,
        },
        {
          id: "17900000000000002",
          author,
          text: "text 17900000000000002",
          gif_url: null,
          created_at: 1_700_000_000,
          like_count: null,
          reply_count: 0,
          parent_id: null,
        },
      ],
      next_cursor: expect.any(String),
      comment_count: 31,
    });
    expect(sent[0]).toMatchObject({
      url: "/api/v1/media/1001/comments/",
      method: "GET",
      qs: { can_support_threading: "true" },
    });

    // The same cursor coming back must end the list instead of looping.
    const second = await get(COMMENTS, {
      media_id: "1001_42",
      cursor: first.json().next_cursor,
    });
    expect(sent[1]?.qs).toEqual({ can_support_threading: "true", min_id: minId });
    expect(second.json().next_cursor).toBeNull();
  });

  it("extracts proxied GIF urls from giphy_media_info, falling back to static", async () => {
    const proxied = "https://cdn.fbsbx.com/v/t59.2708-21/gif-proxied.gif?sig=abc";
    const staticUrl = "https://static.cdninstagram.com/rsrc.php/gif-static.gif";
    handler = () => ({
      status: "ok",
      comments: [
        rawComment("gif-1", {
          text: "",
          giphy_media_info: {
            id: "media-1",
            first_party_cdn_proxied_images: {
              fixed_height: { url: proxied, width: 200, height: 180 },
            },
            images: {
              fixed_height: { url: staticUrl, width: 200, height: 180 },
            },
          },
        }),
        rawComment("gif-2", {
          text: "",
          giphy_media_info: {
            images: { fixed_height: { url: staticUrl } },
          },
        }),
        rawComment("text-only"),
      ],
    });
    const response = await get(COMMENTS, { media_id: "1001" });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toMatchObject([
      { id: "gif-1", text: "", gif_url: proxied },
      { id: "gif-2", text: "", gif_url: staticUrl },
      { id: "text-only", text: "text text-only", gif_url: null },
    ]);
  });

  it("ignores malformed or unsafe GIF URLs without failing the comment", async () => {
    handler = () => ({
      status: "ok",
      comments: [
        rawComment("unsafe-1", {
          text: "",
          giphy_media_info: {
            first_party_cdn_proxied_images: {
              fixed_height: { url: "http://cdn.fbsbx.com/insecure.gif" },
            },
            images: { fixed_height: { url: "javascript:alert(1)" } },
          },
        }),
        rawComment("unsafe-2", {
          text: "",
          giphy_media_info: {
            images: { fixed_height: { url: "not a url" } },
          },
        }),
        rawComment("malformed", {
          text: "",
          giphy_media_info: "garbage",
        }),
        rawComment("empty", {
          text: "",
          giphy_media_info: { first_party_cdn_proxied_images: { fixed_height: {} } },
        }),
      ],
    });
    const response = await get(COMMENTS, { media_id: "1001" });
    expect(response.statusCode).toBe(200);
    expect(response.json().items.map((item: Json) => [item["id"], item["gif_url"]])).toEqual([
      ["unsafe-1", null],
      ["unsafe-2", null],
      ["malformed", null],
      ["empty", null],
    ]);
  });

  it("prefers a valid proxied URL over a static one and accepts variant fallbacks", async () => {
    const proxied = "https://cdn.fbsbx.com/gif-fixed-width.gif";
    const staticUrl = "https://static.cdninstagram.com/gif-static.gif";
    handler = () => ({
      status: "ok",
      comments: [
        rawComment("prefers-proxied", {
          text: "",
          giphy_media_info: {
            first_party_cdn_proxied_images: {
              fixed_height: { url: "http://unsafe.example/a.gif" },
              fixed_width: { url: proxied },
            },
            images: { fixed_height: { url: staticUrl } },
          },
        }),
        rawComment("falls-back-when-proxied-unsafe", {
          text: "",
          giphy_media_info: {
            first_party_cdn_proxied_images: {
              fixed_height: { url: "javascript:alert(1)" },
            },
            images: { fixed_height: { url: `  ${staticUrl}  ` } },
          },
        }),
      ],
    });
    const response = await get(COMMENTS, { media_id: "1001" });
    expect(response.statusCode).toBe(200);
    expect(response.json().items.map((item: Json) => item["gif_url"])).toEqual([
      proxied,
      staticUrl,
    ]);
  });

  it("follows max_id and reports an unknown count as null", async () => {
    handler = () => ({ status: "ok", comments: [], next_max_id: "abc" });
    const first = await get(COMMENTS, { media_id: "1001" });
    expect(first.json().comment_count).toBeNull();
    handler = () => ({
      status: "ok",
      comments: [],
      has_more_comments: false,
      has_more_headload_comments: false,
      next_max_id: "def",
    });
    const last = await get(COMMENTS, {
      media_id: "1001",
      cursor: first.json().next_cursor,
    });
    expect(sent[1]?.qs).toMatchObject({ max_id: "abc" });
    expect(last.json().next_cursor).toBeNull();
  });

  it("pages replies and fills in their parent", async () => {
    handler = () => ({
      status: "ok",
      child_comments: [
        rawComment("21", { parent_comment_id: "17" }),
        rawComment("22"),
      ],
      has_more_tail_child_comments: true,
      next_max_child_cursor: "child-2",
    });
    const query = { media_id: "1001_42", comment_id: "17" };
    const first = await get(REPLIES, query);
    expect(first.statusCode).toBe(200);
    expect(Object.keys(first.json()).sort()).toEqual(["items", "next_cursor"]);
    expect(
      first.json().items.map((item: Json) => [item["id"], item["parent_id"]]),
    ).toEqual([
      ["21", "17"],
      ["22", "17"],
    ]);
    await get(REPLIES, { ...query, cursor: first.json().next_cursor });
    expect(sent.map((request) => [request.url, request.qs])).toEqual([
      ["/api/v1/media/1001/comments/17/inline_child_comments/", {}],
      ["/api/v1/media/1001/comments/17/inline_child_comments/", { max_id: "child-2" }],
    ]);
  });

  it("rejects malformed input before contacting Instagram", async () => {
    for (const [path, query] of [
      [COMMENTS, {}],
      [COMMENTS, { media_id: "bad!" }],
      [COMMENTS, { media_id: "1001", cursor: "not-ours" }],
      [COMMENTS, { media_id: "1001", cursor: `max:${"x".repeat(4_096)}` }],
      [REPLIES, { media_id: "1001" }],
      [REPLIES, { media_id: "1001", comment_id: "17/../9" }],
    ] as Array<[string, Record<string, string>]>) {
      const response = await get(path, query);
      expect(response.statusCode, JSON.stringify(query)).toBe(400);
    }
    expect(sent).toEqual([]);
  });
});

describe("posting an Instagram comment", () => {
  it("sends one signed request with an idempotence token", async () => {
    handler = () => ({
      status: "ok",
      comment: rawComment("99", { text: "nice", user: { pk: 42, username: "me" } }),
    });
    const response = await post(COMMENTS, {
      media_id: "1001_42",
      text: "  nice  ",
      reply_to_comment_id: "17",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().comment).toMatchObject({
      id: "99",
      text: "nice",
      gif_url: null,
      parent_id: "17",
      reply_count: 0,
      author: { pk: "42", username: "me" },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: "/api/v1/media/1001/comment/",
      method: "POST",
    });
    expect(signedForm(sent[0])).toMatchObject({
      comment_text: "nice",
      replied_to_comment_id: "17",
      idempotence_token: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it("reports success when Instagram accepted it but sent no comment back", async () => {
    const response = await post(COMMENTS, { media_id: "1001", text: "hello" });
    expect(response.statusCode).toBe(200);
    expect(response.json().comment).toMatchObject({
      id: expect.stringMatching(/^unconfirmed-/),
      text: "hello",
      parent_id: null,
      author: { pk: "42", username: "me", full_name: "Me" },
    });
  });

  it.each([
    ["network failure", () => new IgNetworkError(new Error("socket hang up")), 502, "bridge_unavailable"],
    ["server error", () => failure({ message: "oops" }, 500), 502, "bridge_unavailable"],
    ["rate limit", () => failure({ message: "slow" }, 429), 429, "rate_limited"],
    ["soft rate limit", () => failure({ message: "Please wait a few minutes before you try again." }, 400), 429, "rate_limited"],
    ["spam block", () => failure({ spam: true, message: "feedback_required" }, 400, IgActionSpamError), 429, "rate_limited"],
    ["missing media", () => failure({ message: "media not found" }, 404), 404, "not_found"],
  ])("never retries and never logs the text: %s", async (_name, error, status, code) => {
    handler = () => {
      throw error();
    };
    const response = await post(COMMENTS, { media_id: "1001", text: "private words" });
    expect(response.statusCode).toBe(status);
    expect(response.json().error.code).toBe(code);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain("private words");
    expect(await sessionState()).toBe("connected");
  });

  it("maps a signed-out session to 401", async () => {
    handler = () => {
      throw failure({ message: "login_required" }, 403, IgLoginRequiredError);
    };
    const response = await post(COMMENTS, { media_id: "1001", text: "hi" });
    expect(response.statusCode).toBe(401);
    expect(sent).toHaveLength(1);
    expect(await sessionState()).toBe("error");
  });

  it("validates the body and counts characters, not UTF-16 units", async () => {
    for (const payload of [
      { media_id: "1001" },
      { media_id: "1001", text: " \n " },
      { media_id: "1001", text: 5 },
      { media_id: "1001", text: "x".repeat(2_201) },
      { media_id: "bad!", text: "hi" },
      { media_id: "1001", text: "hi", reply_to_comment_id: "abc" },
    ]) {
      expect((await post(COMMENTS, payload)).statusCode).toBe(400);
    }
    expect(sent).toEqual([]);
    const longest = await post(COMMENTS, { media_id: "1001", text: "🙂".repeat(2_200) });
    expect(longest.statusCode).toBe(200);
  });
});

describe("reporting watched reels", () => {
  it("sends unique media ids once", async () => {
    const response = await post(SEEN, {
      media_ids: ["1001_42", "1001_42", "Dd1gQBsCWE8"],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: "/api/v1/clips/write_seen_state/",
      method: "POST",
    });
    expect(signedForm(sent[0])).toEqual({
      impressions: '["1001_42","3996242083173720380"]',
      _csrftoken: "csrf",
      _uid: "42",
      _uuid: ig.state.uuid,
    });
  });

  it.each([
    ["404", () => failure({ message: "not found" }, 404), 502],
    ["bare 401", () => failure({}, 401), 502],
    ["login_required", () => failure({ message: "login_required" }, 403, IgLoginRequiredError), 502],
    ["429", () => failure({}, 429), 429],
  ])("keeps the session after a refusal: %s", async (_name, error, status) => {
    handler = () => {
      throw error();
    };
    const response = await post(SEEN, { media_ids: ["1001_42"] });
    expect(response.statusCode).toBe(status);
    expect(sent).toHaveLength(1);
    expect(await sessionState()).toBe("connected");
  });

  it("accepts only 1 to 50 valid ids", async () => {
    for (const media_ids of [
      undefined,
      "1001",
      [],
      [1001],
      ["bad!"],
      Array.from({ length: 51 }, (_, index) => String(index + 1)),
    ]) {
      expect((await post(SEEN, { media_ids })).statusCode).toBe(400);
    }
    expect(sent).toEqual([]);
  });
});

it("answers 501 unsupported_source for Graph-backed accounts", async () => {
  const graphApp = buildServer(
    testConfig({ allowedOrigins: ["http://127.0.0.1:9"], mockBridges: true }),
  );
  try {
    const inject = (method: "GET" | "POST", path: string, payload?: Json) =>
      graphApp.inject({
        method,
        url: `${BASE}${path}`,
        headers,
        ...(payload === undefined ? {} : { payload }),
      });
    await inject("POST", "/start", startPayload({ ...instagramCredentials() }));
    for (const response of [
      await inject("GET", `${COMMENTS}?media_id=1001`),
      await inject("GET", `${REPLIES}?media_id=1001&comment_id=17`),
      await inject("POST", COMMENTS, { media_id: "1001", text: "hi" }),
      await inject("POST", SEEN, { media_ids: ["1001"] }),
    ]) {
      expect(response.statusCode).toBe(501);
      expect(response.json().error.code).toBe("unsupported_source");
    }
  } finally {
    await graphApp.close();
  }
});
