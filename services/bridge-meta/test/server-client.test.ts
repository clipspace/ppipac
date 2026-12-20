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
