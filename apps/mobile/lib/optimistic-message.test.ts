import { describe, expect, it } from "vitest";

import { optimisticMessageKind } from "./optimistic-message";

describe("optimistic message kind", () => {
  it("is text when there is no media", () => {
    expect(optimisticMessageKind({})).toBe("text");
    expect(optimisticMessageKind({ media_ids: [] })).toBe("text");
  });

  it("follows the staged media kind instead of hard-coding photo", () => {
    expect(optimisticMessageKind({ media_ids: ["m"] }, { kind: "video" })).toBe(
      "video",
    );
    expect(optimisticMessageKind({ media_ids: ["m"] }, { kind: "image" })).toBe(
      "image",
    );
    expect(optimisticMessageKind({ media_ids: ["m"] }, { kind: "audio" })).toBe(
      "audio",
    );
    expect(
      optimisticMessageKind({ media_ids: ["m"] }, { kind: "document" }),
    ).toBe("document");
    expect(optimisticMessageKind({ media_ids: ["m"] }, { kind: "sticker" })).toBe(
      "sticker",
    );
  });

  it("renders a recorded voice note as voice", () => {
    expect(
      optimisticMessageKind(
        { media_ids: ["m"] },
        { kind: "audio", voiceNote: true },
      ),
    ).toBe("voice");
    expect(optimisticMessageKind({ media_ids: ["m"] }, { kind: "voice" })).toBe(
      "voice",
    );
  });

  it("falls back to photo when no hint reached the screen", () => {
    expect(optimisticMessageKind({ media_ids: ["m"] })).toBe("image");
    expect(optimisticMessageKind({ media_ids: ["m"] }, null)).toBe("image");
  });
});
