import { describe, expect, it } from "vitest";

import { BadRequestError } from "../src/errors.js";
import { downloadIncomingAttachment } from "../src/meta/media.js";

const attachment = {
  type: "image",
  url: "https://scontent.xx.fbcdn.net/v/photo.jpg",
  mime_type: "image/jpeg",
  file_name: "photo.jpg",
};

describe("incoming Meta media download allowlist", () => {
  it("rejects a non-Meta host before fetch", async () => {
    let fetched = false;
    await expect(
      downloadIncomingAttachment(
        { ...attachment, url: "https://attacker.example/photo.jpg" },
        {
          timeoutMs: 1_000,
          maxBytes: 1_000,
          allowedHosts: ["fbcdn.net"],
          fetchImpl: (async () => {
            fetched = true;
            return new Response("nope");
          }) as typeof fetch,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(fetched).toBe(false);
  });

  it("rejects plain http even on an allowed host", async () => {
    await expect(
      downloadIncomingAttachment(
        { ...attachment, url: "http://scontent.xx.fbcdn.net/photo.jpg" },
        {
          timeoutMs: 1_000,
          maxBytes: 1_000,
          allowedHosts: ["fbcdn.net"],
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("downloads from an allowed Meta CDN suffix", async () => {
    const result = await downloadIncomingAttachment(attachment, {
      timeoutMs: 1_000,
      maxBytes: 1_000,
      allowedHosts: ["fbcdn.net"],
      fetchImpl: (async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        })) as typeof fetch,
    });
    expect(result.kind).toBe("image");
    expect(result.contentType).toBe("image/jpeg");
    expect(result.buffer.byteLength).toBe(3);
  });
});
