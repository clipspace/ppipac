import { describe, expect, it } from "vitest";

import { BridgeUnavailableError, InternalError } from "../src/errors.js";
import { HttpMediaClient } from "../src/media.js";
import { TOKEN } from "./helpers.js";

describe("HttpMediaClient", () => {
  it("uploads inbound media with view_once and auth headers", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = new HttpMediaClient({
      token: TOKEN,
      maxBytes: 1_000,
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response(
          JSON.stringify({
            media: {
              id: "media-1",
              kind: "image",
              mime_type: "image/png",
              file_name: "snap.png",
              size_bytes: 4,
              width: null,
              height: null,
              duration_ms: null,
              thumbnail_available: false,
            },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });
    const ref = await client.uploadMedia("http://127.0.0.1:9", "acc-1", {
      buffer: Buffer.from("png!"),
      kind: "image",
      mimeType: "image/png",
      fileName: "snap.png",
      viewOnce: true,
    });
    expect(ref).toMatchObject({
      id: "media-1",
      kind: "image",
      mime_type: "image/png",
      size_bytes: 4,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:9/internal/accounts/acc-1/media");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["x-bridge-token"]).toBe(TOKEN);
    expect(headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    const form = calls[0]?.init.body as FormData;
    expect(form.get("view_once")).toBe("true");
    expect(form.get("kind")).toBe("image");
    expect(form.get("mime_type")).toBe("image/png");
    expect(form.get("file_name")).toBe("snap.png");
  });

  it("fetches outbound attachments with auth headers and size cap", async () => {
    const client = new HttpMediaClient({
      token: TOKEN,
      maxBytes: 4,
      fetchImpl: (async (url: unknown) => {
        expect(String(url)).toBe(
          "http://127.0.0.1:9/internal/accounts/acc-1/media/media-1",
        );
        return new Response(Buffer.from("abcd"), {
          status: 200,
          headers: { "content-type": "image/jpeg", "content-length": "4" },
        });
      }) as typeof fetch,
    });
    const fetched = await client.fetchMedia("http://127.0.0.1:9", "acc-1", "media-1");
    expect(fetched.contentType).toBe("image/jpeg");
    expect(fetched.buffer.toString()).toBe("abcd");

    const tooLarge = new HttpMediaClient({
      token: TOKEN,
      maxBytes: 2,
      fetchImpl: (async () =>
        new Response(Buffer.from("abcd"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        })) as typeof fetch,
    });
    await expect(
      tooLarge.fetchMedia("http://127.0.0.1:9", "acc-1", "media-1"),
    ).rejects.toBeInstanceOf(BridgeUnavailableError);
  });

  it("streams chunked bodies with a hard byte cap even without Content-Length", async () => {
    const chunked = (totalChunks: number, chunkSize: number): Response => {
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= totalChunks) {
            controller.close();
            return;
          }
          sent += 1;
          controller.enqueue(new Uint8Array(chunkSize).fill(0x61));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "video/mp4" },
      });
    };
    const okClient = new HttpMediaClient({
      token: TOKEN,
      maxBytes: 10,
      fetchImpl: (async () => chunked(2, 4)) as typeof fetch,
    });
    const ok = await okClient.fetchMedia("http://127.0.0.1:9", "acc-1", "media-1");
    expect(ok.buffer.byteLength).toBe(8);
    expect(ok.contentType).toBe("video/mp4");

    const overClient = new HttpMediaClient({
      token: TOKEN,
      maxBytes: 5,
      fetchImpl: (async () => chunked(10, 2)) as typeof fetch,
    });
    await expect(
      overClient.fetchMedia("http://127.0.0.1:9", "acc-1", "media-1"),
    ).rejects.toMatchObject({
      code: "bridge_unavailable",
      message: expect.stringContaining("size limit"),
    });
  });

  it("sanitizes upload errors and rejects invalid upload responses", async () => {
    const failing = new HttpMediaClient({
      token: TOKEN,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ error: { code: "bad_request", message: "invalid media" } }),
          { status: 400, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    });
    await expect(
      failing.uploadMedia("http://127.0.0.1:9", "acc-1", {
        buffer: Buffer.from("x"),
        kind: "image",
        mimeType: "image/png",
        fileName: null,
        viewOnce: false,
      }),
    ).rejects.toThrow(/HTTP 400: bad_request: invalid media/);

    const invalid = new HttpMediaClient({
      token: TOKEN,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ media: {} }), {
          status: 201,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
    });
    await expect(
      invalid.uploadMedia("http://127.0.0.1:9", "acc-1", {
        buffer: Buffer.from("x"),
        kind: "image",
        mimeType: "image/png",
        fileName: null,
        viewOnce: false,
      }),
    ).rejects.toBeInstanceOf(InternalError);
  });
});
