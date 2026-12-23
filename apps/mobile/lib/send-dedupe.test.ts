import { describe, expect, it } from "vitest";

import { findDuplicateOutgoingSend } from "./send-dedupe";
import type { BetaMessage } from "./types";

function outgoing(
  id: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    timestamp: "2026-12-20T10:00:00.000Z",
    direction: "outgoing",
    kind: "image",
    status: "failed",
    text: "caption",
    media: { id: "media-1", kind: "image" } as BetaMessage["media"],
    poll: null,
    reactions: [],
    ...overrides,
  } as BetaMessage;
}

describe("duplicate outgoing send detection", () => {
  it("matches a failed media+caption send by media id and caption", () => {
    const failed = outgoing("server-1");
    const match = findDuplicateOutgoingSend([failed], {
      client_id: "new-cid",
      text: "caption",
      media_ids: ["media-1"],
    });
    expect(match?.reason).toBe("media");
    expect(match?.message.id).toBe("server-1");
  });

  it("matches pending media sends, respects caption differences and ignores sent rows", () => {
    const pending = outgoing("server-1", { status: "pending" });
    expect(
      findDuplicateOutgoingSend([pending], {
        client_id: "new",
        text: "caption",
        media_ids: ["media-1"],
      })?.message.id,
    ).toBe("server-1");
    expect(
      findDuplicateOutgoingSend([pending], {
        client_id: "new",
        text: "different caption",
        media_ids: ["media-1"],
      }),
    ).toBeNull();
    const sent = outgoing("server-2", { status: "sent" });
    expect(
      findDuplicateOutgoingSend([sent], {
        client_id: "new",
        text: "caption",
        media_ids: ["media-1"],
      }),
    ).toBeNull();
  });

  it("matches the same client_id even when the body differs", () => {
    const withoutId = outgoing("local:1:2", {
      status: "pending",
      client_id: null,
      text: "caption",
      media: null,
      pending_media_id: "media-1",
    });
    expect(
      findDuplicateOutgoingSend([withoutId], {
        client_id: "cid-1",
        text: "other",
        media_ids: ["media-9"],
      }),
    ).toBeNull();
    const withId = outgoing("local:1:2", {
      status: "pending",
      client_id: "cid-1",
      text: "caption",
      media: null,
      pending_media_id: "media-1",
    });
    const byClient = findDuplicateOutgoingSend([withId], {
      client_id: " cid-1 ",
      text: "other",
      media_ids: ["media-9"],
    });
    expect(byClient?.reason).toBe("client_id");
    expect(byClient?.message.id).toBe("local:1:2");
  });

  it("matches a failed linked caption whose media row is already sent", () => {
    const media = outgoing("server-media", {
      client_id: "cid-media",
      status: "sent",
      text: null,
      media: { id: "media-1", kind: "image" } as BetaMessage["media"],
      raw_metadata: {
        media_group_id: "group-1",
        media_group_role: "media",
      },
    });
    const caption = outgoing("server-caption", {
      client_id: "caption:abc",
      status: "failed",
      text: "caption",
      media: null,
      raw_metadata: {
        media_group_id: "group-1",
        media_group_role: "caption",
        caption_of: "server-media",
      },
    });
    const match = findDuplicateOutgoingSend([media, caption], {
      client_id: "new",
      text: "caption",
      media_ids: ["media-1"],
    });
    expect(match?.reason).toBe("media");
    expect(match?.message.id).toBe("server-caption");
  });

  it("ignores text-only sends and non-matching media", () => {
    const failedText = outgoing("server-1", {
      text: "hello",
      media: null,
      pending_media_id: null,
    });
    expect(
      findDuplicateOutgoingSend([failedText], {
        client_id: "new",
        text: "hello",
      }),
    ).toBeNull();
    expect(
      findDuplicateOutgoingSend([outgoing("server-2")], {
        client_id: "new",
        text: "caption",
        media_ids: ["media-2"],
      }),
    ).toBeNull();
  });
});
