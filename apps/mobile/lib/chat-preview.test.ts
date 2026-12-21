import { describe, expect, it } from "vitest";

import { previewSemantics } from "./chat-preview";
import type { BetaMessage } from "./types";

/** Only the fields the preview reads; the rest of a message is not its job. */
function message(overrides: Partial<BetaMessage>): BetaMessage {
  return {
    direction: "incoming",
    kind: "text",
    media: null,
    poll: null,
    status: "sent",
    ...overrides,
  } as BetaMessage;
}

describe("inbox preview semantics", () => {
  it("has nothing to show for an empty row", () => {
    expect(previewSemantics(null)).toEqual({ glyph: null, receipt: null });
  });

  it("prefixes each media kind with its own glyph", () => {
    const kinds = ["image", "video", "audio", "document", "sticker"] as const;
    for (const kind of kinds) {
      const media = { kind } as BetaMessage["media"];
      expect(previewSemantics(message({ media })).glyph, kind).toBe(kind);
    }
  });

  it("draws a poll as a poll, not as text", () => {
    expect(
      previewSemantics(message({ poll: { question: "Lunch?" } as BetaMessage["poll"] }))
        .glyph,
    ).toBe("poll");
  });

  it("ticks your own last message and leaves an incoming one alone", () => {
    // The row draws one check for `sent` and the double check for the rest.
    expect(
      previewSemantics(message({ direction: "outgoing", status: "sent" })).receipt,
    ).toBe("sent");
    expect(
      previewSemantics(message({ direction: "outgoing", status: "delivered" }))
        .receipt,
    ).toBe("delivered");
    expect(
      previewSemantics(message({ direction: "outgoing", status: "read" })).receipt,
    ).toBe("read");
    expect(
      previewSemantics(message({ direction: "incoming", status: "read" })).receipt,
    ).toBeNull();
  });

  it("does not tick a message that has not left or has failed", () => {
    expect(
      previewSemantics(message({ direction: "outgoing", status: "pending" }))
        .receipt,
    ).toBeNull();
    expect(
      previewSemantics(message({ direction: "outgoing", status: "failed" }))
        .receipt,
    ).toBeNull();
  });

  it("keeps system notices plain", () => {
    expect(previewSemantics(message({ kind: "system" }))).toEqual({
      glyph: null,
      receipt: null,
    });
  });

  it("gives a call a phone or video glyph", () => {
    expect(
      previewSemantics(message({ kind: "call", raw_metadata: { is_video: false } }))
        .glyph,
    ).toBe("phone");
    expect(
      previewSemantics(message({ kind: "call", raw_metadata: { is_video: true } }))
        .glyph,
    ).toBe("video");
  });
});
