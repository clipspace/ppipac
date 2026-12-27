import { describe, expect, it } from "vitest";

import { BadRequestError } from "../src/errors.js";
import {
  downloadIncomingAttachment,
  mediaKindForAttachment,
  sniffAudioMimeType,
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

  it("sniffs the real audio container and overrides a video/mp4 CDN header", async () => {
    const samples: Array<{ bytes: Buffer; expected: string }> = [
      {
        bytes: Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]),
        expected: "audio/mpeg",
      },
      {
        bytes: Buffer.from([0xff, 0xfb, 0x90, 0x00]),
        expected: "audio/mpeg",
      },
      {
        bytes: Buffer.from([
          0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x34, 0x61,
          0x20,
        ]),
        expected: "audio/mp4",
      },
      {
        bytes: Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]),
        expected: "audio/ogg",
      },
      {
        bytes: Buffer.from([
          0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56,
          0x45,
        ]),
        expected: "audio/wav",
      },
      {
        bytes: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]),
        expected: "audio/webm",
      },
    ];
    for (const sample of samples) {
      const result = await downloadIncomingAttachment(
        {
          type: "voice",
          url: "https://scontent.xx.fbcdn.net/voice",
          mime_type: null,
          file_name: null,
        },
        {
          timeoutMs: 1_000,
          maxBytes: 1_000,
          allowedHosts: ["fbcdn.net"],
          fetchImpl: (async () =>
            new Response(new Uint8Array(sample.bytes), {
              status: 200,
              headers: { "content-type": "video/mp4" },
            })) as typeof fetch,
        },
      );
      expect(result.kind).toBe("audio");
      expect(result.contentType).toBe(sample.expected);
      expect(sniffAudioMimeType(sample.bytes)).toBe(sample.expected);
    }
  });

  it("never forwards a non-audio CDN MIME for an audio upload kind", async () => {
    const result = await downloadIncomingAttachment(
      {
        type: "voice",
        url: "https://scontent.xx.fbcdn.net/voice.bin",
        mime_type: null,
        file_name: null,
      },
      {
        timeoutMs: 1_000,
        maxBytes: 1_000,
        allowedHosts: ["fbcdn.net"],
        fetchImpl: (async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "video/mp4" },
          })) as typeof fetch,
      },
    );
    expect(result.kind).toBe("audio");
    expect(result.contentType).toBe("audio/mpeg");
  });

  it("keeps valid video downloads as video/mp4", async () => {
    const mp4 = Buffer.alloc(12);
    mp4.write("ftyp", 4, "ascii");
    const result = await downloadIncomingAttachment(
      {
        type: "video",
        url: "https://scontent.xx.fbcdn.net/clip.mp4",
        mime_type: null,
        file_name: null,
      },
      {
        timeoutMs: 1_000,
        maxBytes: 1_000,
        allowedHosts: ["fbcdn.net"],
        fetchImpl: (async () =>
          new Response(new Uint8Array(mp4), {
            status: 200,
            headers: { "content-type": "video/mp4" },
          })) as typeof fetch,
      },
    );
    expect(result.kind).toBe("video");
    expect(result.contentType).toBe("video/mp4");
  });
});
