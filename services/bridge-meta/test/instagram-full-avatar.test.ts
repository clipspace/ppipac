import { IgApiClient } from "instagram-private-api";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import type { InstagramClient } from "../src/instagram-user/client.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import { buildServer } from "../src/server.js";
import { INSTAGRAM_ACCOUNT_ID, TOKEN, USER_ID, testConfig } from "./helpers.js";

const quiet = () => undefined;
const small = "https://cdn.example/7.jpg?stp=dst-jpg_s150x150&oh=1&oe=7FFFFFFF";
const hd = (px: number) => `https://cdn.example/7_${px}.jpg?oh=2&oe=7FFFFFFF`;

const users = [
  { pk: 7, username: "friend", full_name: "Friend", profile_pic_url: small },
  { pk: 42, username: "me", full_name: "Me" },
];
const threads = [
  { thread_id: "t-direct", users, items: [], is_group: false },
  { thread_id: "t-group", users, items: [], is_group: true, thread_title: "G" },
];
const info = vi.fn();
const ig = new IgApiClient();
ig.state.generateDevice("full-avatar-test");
Object.defineProperties(ig.state, {
  extractCookieValue: {
    value: (key: string) => (key === "ds_user_id" ? "42" : "x"),
  },
  deserialize: { value: async () => undefined },
  serialize: { value: async () => ({ cookies: [] }) },
});
ig.user.info = info as never;
ig.feed.directInbox = (() => ({
  moreAvailable: false,
  items: async () => threads,
})) as never;
ig.request.send = (async () => ({
  statusCode: 200,
  body: { status: "ok" },
})) as never;

const config = testConfig({
  allowedOrigins: ["http://127.0.0.1:9"],
  mockBridges: false,
});
const app = buildServer(config, {
  manager: new MetaSessionManager({
    config,
    logger: { debug: quiet, info: quiet, warn: quiet, error: quiet },
    instagramClientFactory: () => ig as InstagramClient,
  }),
});
const headers = { "x-bridge-token": TOKEN };

async function photo(remoteId: string, size?: string) {
  const response = await app.inject({
    url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/profile-picture`,
    query: { remote_id: remoteId, ...(size === undefined ? {} : { size }) },
    headers,
  });
  expect(response.statusCode).toBe(200);
  return response.json().url as string | null;
}

beforeAll(async () => {
  info.mockResolvedValue({ pk: 42, username: "me", full_name: "Me" });
  await app.inject({
    method: "POST",
    url: `/accounts/${INSTAGRAM_ACCOUNT_ID}/start`,
    headers,
    payload: {
      source: "instagram",
      user_id: USER_ID,
      event_url: "http://127.0.0.1:9/events",
      internal_base_url: "http://127.0.0.1:9",
      credentials: { mode: "user", username: "me", password: "x", session: "s" },
    },
  });
  await vi.waitFor(async () => expect(await photo("t-direct")).toBe(small));
});

beforeEach(() => {
  info.mockReset();
});
afterAll(() => app.close());

it("looks up the largest photo only when it is asked for", async () => {
  info.mockResolvedValue({
    pk: 7,
    hd_profile_pic_versions: [
      { url: hd(320), width: 320, height: 320 },
      { url: hd(640), width: 640, height: 640 },
    ],
    hd_profile_pic_url_info: { url: hd(1080), width: 1080, height: 1080 },
  });
  expect(await photo("t-direct")).toBe(small);
  expect(info).not.toHaveBeenCalled();
  for (const id of ["t-direct", "7"]) {
    expect(await photo(id, "full")).toBe(hd(1080));
    expect(info).toHaveBeenLastCalledWith("7");
  }
  // The list keeps its small photo afterwards.
  expect(await photo("t-direct")).toBe(small);
});

it("falls back to the small photo when the profile lookup fails", async () => {
  info.mockRejectedValue(new Error("private"));
  expect(await photo("t-direct", "full")).toBe(small);
});

it("never presents one member's photo as the group photo", async () => {
  expect(await photo("t-group", "full")).toBeNull();
  expect(info).not.toHaveBeenCalled();
});
