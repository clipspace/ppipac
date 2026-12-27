import { afterAll, describe, expect, it } from "vitest";

import { BridgeUnavailableError } from "../src/errors.js";
import { buildServer } from "../src/server.js";
import type { MetaSessionManager } from "../src/sessions/manager.js";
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

describe("bridge-meta HTTP surface", () => {
  it("serves health without a token", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      service: "bridge-meta",
    });
  });

  it("exposes static source metadata without secrets", async () => {
    const response = await app.inject({ method: "GET", url: "/sources" });
    expect(response.statusCode).toBe(200);
    const sources = response.json().sources as Array<{
      id: string;
      capabilities: Record<string, boolean>;
      credentials: Array<{ name: string; secret?: boolean }>;
    }>;
    expect(sources.map((source) => source.id)).toEqual([
      "facebook",
      "instagram",
    ]);
    expect(sources[0]?.capabilities).toMatchObject({
      local_polls: true,
      native_polls: false,
      edits: false,
      threads: false,
    });
    expect(sources[0]?.credentials.some((field) => field.secret)).toBe(true);
  });

  it("rejects account routes without the bridge token", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/status`,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");
  });

  it("rejects a non-UUID account id", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/accounts/not-a-uuid/status",
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("returns disconnected for an unknown account", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      state: "disconnected",
      connected: false,
    });
  });

  it("serves account profile pictures with remote_id validation", async () => {
    const active = await app.inject({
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
    expect(active.statusCode).toBe(200);
    const ok = await app.inject({
      method: "GET",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/profile-picture?remote_id=psid-1`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ remote_id: "psid-1", url: null });
    const missing = await app.inject({
      method: "GET",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/profile-picture`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(missing.statusCode).toBe(400);
    const unknown = await app.inject({
      method: "GET",
      url: "/accounts/2f1c0000-0000-4000-8000-000000000099/profile-picture?remote_id=psid-1",
      headers: { "x-bridge-token": TOKEN },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("answers 503 for a transient avatar miss so it is not cached as absent", async () => {
    // Contract with apps/server: 200 `{url:null}` means "confidently no
    // avatar" (cached for the long absent TTL), a non-2xx means "unknown,
    // retry later" (short TTL). A failed refresh must use the latter.
    const app = buildServer(testConfig(), {
      manager: {
        profilePicture: async () => {
          throw new BridgeUnavailableError(
            "Instagram profile picture is temporarily unavailable.",
            503,
          );
        },
        shutdown: async () => {},
      } as unknown as MetaSessionManager,
    });
    try {
      const response = await app.inject({
        method: "GET",
        url: `/accounts/${FACEBOOK_ACCOUNT_ID}/profile-picture?remote_id=psid-1`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe("bridge_unavailable");
    } finally {
      await app.close();
    }
  });

  it("rejects a malformed start body", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "facebook",
        user_id: USER_ID,
        event_url: "not-a-url",
        internal_base_url: "also-not-a-url",
        credentials: facebookCredentials(),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("rejects an event_url outside the allowlist", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "facebook",
        user_id: USER_ID,
        event_url: "https://attacker.example/internal/bridge/events",
        internal_base_url: "http://127.0.0.1:9",
        credentials: facebookCredentials(),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain("origin is not allowed");
  });

  it("rejects an internal_base_url outside the allowlist", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "facebook",
        user_id: USER_ID,
        event_url: "http://127.0.0.1:9/events",
        internal_base_url: "https://attacker.example",
        credentials: facebookCredentials(),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain("origin is not allowed");
  });

  it("rejects a graph_base_url outside the allowlist before using the token", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "facebook",
        user_id: USER_ID,
        event_url: "http://127.0.0.1:9/events",
        internal_base_url: "http://127.0.0.1:9",
        credentials: facebookCredentials({
          graph_base_url: "https://attacker.example",
        }),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain("origin is not allowed");
  });

  it("rejects two accounts claiming the same page id", async () => {
    const first = await app.inject({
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
    expect(first.statusCode).toBe(200);

    const second = await app.inject({
      method: "POST",
      url: "/accounts/2f1c0000-0000-4000-8000-000000000099/start",
      headers: { "x-bridge-token": TOKEN },
      payload: {
        source: "facebook",
        user_id: USER_ID,
        event_url: "http://127.0.0.1:9/events",
        internal_base_url: "http://127.0.0.1:9",
        credentials: facebookCredentials({
          page_access_token: "another-token",
        }),
      },
    });
    expect(second.statusCode).toBe(400);
    expect(second.json().error.code).toBe("bad_request");
  });

  it("returns unsupported_capability for edits", async () => {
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
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/edit`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "psid-1",
        message_remote_id: "mid-1",
        text: "edited",
      },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("unsupported_capability");
  });

  it("returns unsupported_capability for leaving a Page thread", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/leave`,
      headers: { "x-bridge-token": TOKEN },
      payload: { remote_id: "thread-1" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("unsupported_capability");
  });

  it("rejects a malformed leave body", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/accounts/${FACEBOOK_ACCOUNT_ID}/leave`,
      headers: { "x-bridge-token": TOKEN },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });
});
