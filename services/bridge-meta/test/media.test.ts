import { describe, expect, it } from "vitest";

import { BadRequestError } from "../src/errors.js";
import {
  downloadIncomingAttachment,
  mediaKindForAttachment,
} from "../src/meta/media.js";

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

  it("maps Meta voice attachments to server audio upload kinds", () => {
    expect(mediaKindForAttachment("voice")).toBe("audio");
    expect(mediaKindForAttachment("audio")).toBe("audio");
  });

  it("downloads Meta voice attachments as audio with an audio fallback MIME", async () => {
    const result = await downloadIncomingAttachment(
      {
        type: "voice",
        url: "https://scontent.xx.fbcdn.net/voice.m4a",
        mime_type: null,
        file_name: null,
      },
      {
        timeoutMs: 1_000,
        maxBytes: 1_000,
        allowedHosts: ["fbcdn.net"],
        fetchImpl: (async () =>
          new Response(new Uint8Array([1, 2, 3]), { status: 200 })) as typeof fetch,
      },
    );
    expect(result.kind).toBe("audio");
    expect(result.contentType).toBe("audio/mpeg");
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
