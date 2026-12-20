import { describe, expect, it } from "vitest";

import { HttpMediaClient } from "../src/media.js";
import { parseSendRequest } from "../src/validation.js";

const ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000101";
const MEDIA_ID = "2f1c0000-0000-4000-8000-000000000201";
const BASE = "http://127.0.0.1:18090";

describe("HttpMediaClient", () => {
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

    const client = new HttpMediaClient({ token: "test", fetchImpl });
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
    });
    expect(uploaded.id).toBe(MEDIA_ID);
    expect(calls[1]).toBe(`${BASE}/internal/accounts/${ACCOUNT_ID}/media`);
  });

  it("sends voice_note=true on voice uploads and false for plain audio", async () => {
    const bodies: string[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(await new Response(init?.body as BodyInit).text());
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
    const client = new HttpMediaClient({ token: "test", fetchImpl });
    const uploaded = await client.uploadMedia(BASE, ACCOUNT_ID, {
      buffer: Buffer.from([1, 2, 3]),
      kind: "voice",
      mimeType: "audio/ogg",
      fileName: "voice.ogg",
    });
    expect(bodies[0]).toContain('name="voice_note"');
    expect(bodies[0]).toContain("true");
    expect(uploaded.voice_note).toBe(true);

    await client.uploadMedia(BASE, ACCOUNT_ID, {
      buffer: Buffer.from([1, 2, 3]),
      kind: "audio",
      mimeType: "audio/mpeg",
      fileName: "track.mp3",
    });
    expect(bodies[1]).not.toContain('name="voice_note"');
  });

  it("normalizes voice_note and kind:voice on outbound send requests", () => {
    const flagged = parseSendRequest({
      remote_id: "c1",
      kind: "audio",
      media: {
        id: "m1",
        kind: "audio",
        mime_type: "audio/ogg",
        voice_note: true,
      },
    });
    expect(flagged.kind).toBe("voice");
    expect(flagged.media?.kind).toBe("voice");
    expect(flagged.media?.voice_note).toBe(true);

    const voiceKind = parseSendRequest({
      remote_id: "c1",
      kind: "voice",
      media: { id: "m1", kind: "audio", mime_type: "audio/ogg" },
    });
    expect(voiceKind.kind).toBe("voice");
    expect(voiceKind.media?.kind).toBe("voice");

    const plain = parseSendRequest({
      remote_id: "c1",
      kind: "audio",
      media: { id: "m1", kind: "audio", mime_type: "audio/mpeg" },
    });
    expect(plain.kind).toBe("audio");
    expect(plain.media?.kind).toBe("audio");
  });
});
