import { describe, expect, it } from "vitest";

import { MediaUploadError } from "../src/errors.js";
import {
  classifyMediaFailure,
  describeMediaFailure,
  isRetriableMediaFailure,
  mediaFailureStatus,
  mediaSource,
} from "../src/whatsapp/media-failure.js";

function boom(message: string, statusCode?: number): Error {
  const error = new Error(message);
  if (statusCode !== undefined) {
    Object.assign(error, { status: statusCode });
  }
  return error;
}

const mediaKey = new Uint8Array(32).fill(7);

describe("classifyMediaFailure", () => {
  it("reads the HTTP status off a Boom error", () => {
    expect(mediaFailureStatus(boom("nope", 404))).toBe(404);
    expect(mediaFailureStatus({ output: { statusCode: 503 } })).toBe(503);
    expect(mediaFailureStatus(new Error("plain"))).toBeNull();
  });

  it("treats an expired signed URL (403) as worth a fresh request", () => {
    const failure = classifyMediaFailure(boom("Failed to fetch stream from x", 403));
    expect(failure.reason).toBe("fetch_failed");
    expect(failure.status).toBe(403);
    expect(isRetriableMediaFailure(failure)).toBe(true);
  });

  it("leaves 404/410 to Baileys' own reupload retry", () => {
    const failure = classifyMediaFailure(boom("Failed to fetch stream from x", 404));
    expect(failure.reason).toBe("fetch_failed");
    expect(isRetriableMediaFailure(failure)).toBe(false);
  });

  it("recognises a stanza with no URL as recoverable", () => {
    const failure = classifyMediaFailure(
      boom("No valid media URL or directPath present in message"),
    );
    expect(failure.reason).toBe("no_media_url");
    expect(failure.status).toBeNull();
    expect(isRetriableMediaFailure(failure)).toBe(true);
  });

  it("never retries a stanza without a mediaKey", () => {
    const failure = classifyMediaFailure(
      boom("No mediaKey present in message"),
    );
    expect(failure.reason).toBe("no_media_key");
    expect(isRetriableMediaFailure(failure)).toBe(false);
  });

  it("separates undecryptable bytes from a network error", () => {
    expect(classifyMediaFailure(boom("MAC verification failed")).reason).toBe(
      "unreadable",
    );
    expect(classifyMediaFailure(new Error("socket hang up")).reason).toBe(
      "unknown",
    );
  });

  it("formats the counter key with the status when there is one", () => {
    expect(describeMediaFailure(classifyMediaFailure(boom("x", 403)))).toBe(
      "fetch_failed(403)",
    );
    expect(
      describeMediaFailure(classifyMediaFailure(boom("No valid media URL or directPath"))),
    ).toBe("no_media_url");
  });

  it("keeps the real status and reason when the server rejects an upload", () => {
    const tooLarge = classifyMediaFailure(
      new MediaUploadError(413, "upload is too large", 12_000_000),
    );
    expect(tooLarge.reason).toBe("upload_failed");
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.detail).toBe("upload is too large");
    expect(isRetriableMediaFailure(tooLarge)).toBe(false);
    expect(describeMediaFailure(tooLarge)).toBe("upload_failed(413)");

    // A locked vault is worth retrying after unlock; a 400 never is.
    expect(
      isRetriableMediaFailure(
        classifyMediaFailure(new MediaUploadError(423, "vault is locked", 10)),
      ),
    ).toBe(true);
    expect(
      isRetriableMediaFailure(
        classifyMediaFailure(new MediaUploadError(400, "unsupported media type", 10)),
      ),
    ).toBe(false);
  });
});

describe("mediaSource", () => {
  it("reports a mediaKey without a URL (history sync case)", () => {
    const source = mediaSource({
      imageMessage: { mediaKey, url: "", directPath: "", mimetype: "image/jpeg" },
    });
    expect(source.contentType).toBe("imageMessage");
    expect(source.mediaKey).toEqual(mediaKey);
    expect(source.hasUrl).toBe(false);
    expect(source.hasDirectPath).toBe(false);
  });

  it("unwraps view-once and ephemeral containers", () => {
    const source = mediaSource({
      viewOnceMessageV2: {
        message: {
          imageMessage: { mediaKey, url: "https://mmg.whatsapp.net/x", directPath: "/x" },
        },
      },
    });
    expect(source.mediaKey).toEqual(mediaKey);
    expect(source.hasUrl).toBe(true);
    expect(source.hasDirectPath).toBe(true);
  });

  it("returns no key for a stanza that is not media", () => {
    const source = mediaSource({ conversation: "hello" });
    expect(source.mediaKey).toBeNull();
    expect(source.hasUrl).toBe(false);
  });
});
