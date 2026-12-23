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
    const calls: Array<{ url: string; method: string; auth: string | null; body: string }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        auth: headers.get("authorization"),
        body: await new Response(init?.body as BodyInit).text(),
      });
      return new Response(JSON.stringify({ updated: calls.length === 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const client = new HttpServerClient({ token: "test-token", fetchImpl });
    const first = await client.updateInstagramSession(BASE, ACCOUNT_ID, '{"cookies":"rotated"}');
    const second = await client.updateInstagramSession(BASE, ACCOUNT_ID, '{"cookies":"rotated"}');
    expect(first).toEqual({ updated: true });
    expect(second).toEqual({ updated: false });
    expect(calls[0]).toMatchObject({
      url: `${BASE}/internal/accounts/${ACCOUNT_ID}/instagram/credentials`,
      method: "PUT",
      auth: "Bearer test-token",
    });
    expect(JSON.parse(calls[0]!.body)).toEqual({ session: '{"cookies":"rotated"}' });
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
