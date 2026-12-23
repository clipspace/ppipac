import { describe, expect, it } from "vitest";

import { HttpServerClient } from "../src/server-client.js";

const ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000101";
const MEDIA_ID = "2f1c0000-0000-4000-8000-000000000201";
const BASE = "http://127.0.0.1:18090";

describe("HttpServerClient", () => {
  it("uses account-scoped media routes", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith(`/media/${MEDIA_ID}`)) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response(
        JSON.stringify({
          media: {
            id: MEDIA_ID,
            kind: "image",
            mime_type: "image/png",
            size_bytes: 3,
          },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const client = new HttpServerClient({ token: "test", fetchImpl });
    const fetched = await client.fetchMedia(BASE, ACCOUNT_ID, MEDIA_ID);
    expect(fetched.contentType).toBe("image/png");
    expect(calls[0]).toBe(
      `${BASE}/internal/accounts/${ACCOUNT_ID}/media/${MEDIA_ID}`,
    );

    const uploaded = await client.uploadMedia(BASE, ACCOUNT_ID, {
      buffer: Buffer.from([1, 2, 3]),
      kind: "image",
      mimeType: "image/png",
      fileName: "photo.png",
      width: null,
      height: null,
      durationMs: null,
      viewOnce: false,
    });
    expect(uploaded.id).toBe(MEDIA_ID);
    expect(calls[1]).toBe(`${BASE}/internal/accounts/${ACCOUNT_ID}/media`);
  });

  it("persists rotated Instagram sessions through the account credentials route", async () => {
    const calls: Array<{
      url: string;
      method: string;
      auth: string | null;
      body: string;
    }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const method = init?.method ?? "GET";
      const body = init?.body === undefined
        ? ""
        : await new Response(init.body as BodyInit).text();
      calls.push({
        url: String(input),
        method,
        auth: headers.get("authorization"),
        body,
      });
      if (method === "GET") {
        return new Response(
          JSON.stringify({ session: '{"cookies":"current"}', credentials_version: 4 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const parsed = JSON.parse(body) as { base_version: number };
      if (parsed.base_version === 4) {
        return new Response(
          JSON.stringify({ updated: true, credentials_version: 5 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          updated: false,
          reason: "stale_version",
          credentials_version: 4,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const client = new HttpServerClient({ token: "test-token", fetchImpl });
    const first = await client.updateInstagramSession(
      BASE,
      ACCOUNT_ID,
      '{"cookies":"rotated"}',
      4,
    );
    const second = await client.updateInstagramSession(
      BASE,
      ACCOUNT_ID,
      '{"cookies":"stale"}',
      3,
    );
    expect(first).toEqual({ updated: true, credentialsVersion: 5 });
    expect(second).toEqual({
      updated: false,
      reason: "stale_version",
      credentialsVersion: 4,
    });
    expect(calls[0]).toMatchObject({
      url: `${BASE}/internal/accounts/${ACCOUNT_ID}/instagram/credentials`,
      method: "PUT",
      auth: "Bearer test-token",
    });
    expect(JSON.parse(calls[0]!.body)).toEqual({
      session: '{"cookies":"rotated"}',
      base_version: 4,
    });

    const snapshot = await client.fetchInstagramCredentials(BASE, ACCOUNT_ID);
    expect(snapshot).toEqual({
      session: '{"cookies":"current"}',
      credentialsVersion: 4,
    });
    expect(calls[2]).toMatchObject({
      url: `${BASE}/internal/accounts/${ACCOUNT_ID}/instagram/credentials`,
      method: "GET",
      auth: "Bearer test-token",
    });
  });

  it("surfaces a locked vault (423) when updating Instagram credentials", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { code: "locked" } }), {
        status: 423,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    const client = new HttpServerClient({ token: "test-token", fetchImpl });
    await expect(
      client.updateInstagramSession(BASE, ACCOUNT_ID, '{"cookies":"x"}', 0),
    ).rejects.toMatchObject({ statusCode: 423 });
  });

  it("forwards voice_note on voice uploads", async () => {
    let body = "";
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = await new Response(init?.body as BodyInit).text();
      return new Response(
        JSON.stringify({
          media: {
            id: MEDIA_ID,
            kind: "audio",
            mime_type: "audio/ogg",
            size_bytes: 3,
            voice_note: true,
          },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const client = new HttpServerClient({ token: "test", fetchImpl });
    const uploaded = await client.uploadMedia(BASE, ACCOUNT_ID, {
      buffer: Buffer.from([1, 2, 3]),
      kind: "voice",
      mimeType: "audio/ogg",
      fileName: "voice.ogg",
      width: null,
      height: null,
      durationMs: 1_000,
      viewOnce: false,
      voiceNote: true,
    });
    expect(body).toContain('name="voice_note"');
    expect(body).toContain("true");
    expect((uploaded as { voice_note?: boolean }).voice_note).toBe(true);
  });
});
