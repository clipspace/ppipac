import { afterAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import { testConfig } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
const MISSING_USER_ID = "2f1c0000-0000-4000-8000-000000000002";

const app = buildServer(testConfig());

afterAll(async () => {
  await app.close();
});

describe("bridge HTTP surface", () => {
  it("serves health without a token", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ok",
      service: "whatsapp-bridge",
    });
    expect(response.json().version).toEqual(expect.any(String));
  });

  it("rejects session routes without the bridge token", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/sessions/${USER_ID}/status`,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: {
        code: "unauthorized",
        message: "invalid or missing bridge token",
      },
    });
  });

  it("rejects a wrong bridge token", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/sessions/${USER_ID}/status`,
      headers: { "x-bridge-token": "not-the-token" },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("unauthorized");
  });

  it("rejects a non-UUID userId", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/sessions/not-a-uuid/status",
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("reports disconnected for an unknown session", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/sessions/${MISSING_USER_ID}/status`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      state: "disconnected",
      connected: false,
      phone_number: null,
    });
  });

  it("returns bad_request for a malformed start body", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: "not a url", internal_base_url: "also not a url" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });

  it("accepts group-sized mention lists and rejects one over the cap", async () => {
    const mentions = (count: number) =>
      Array.from({ length: count }, (_, index) => `${1_000_000 + index}@s.whatsapp.net`);
    const send = (count: number) =>
      app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: { remote_id: "120363041208266147@g.us", text: "@all", mentions: mentions(count) },
      });

    // The old 64-item cap would have rejected these; parsing now succeeds and
    // only the missing session fails the request.
    for (const count of [70, 1024, 2048]) {
      const response = await send(count);
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe("not_found");
    }

    const rejected = await send(2049);
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().error.message).toBe("mentions has too many items");
  });

  it("parses mention_all as an optional boolean on send", async () => {
    const send = (mention_all: unknown) =>
      app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/send`,
        headers: { "x-bridge-token": TOKEN },
        payload: {
          remote_id: "120363041208266147@g.us",
          text: "@all",
          mention_all,
        },
      });

    // Parsing succeeds; only the missing session fails the request.
    for (const value of [true, false]) {
      const response = await send(value);
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe("not_found");
    }

    for (const value of ["true", 1, {}]) {
      const response = await send(value);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.message).toBe(
        "mention_all must be a boolean",
      );
    }
  });
});
