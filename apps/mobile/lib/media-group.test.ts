import { describe, expect, it } from "vitest";

import {
  canPairMediaCaption,
  captionLinksToMedia,
  captionRetryTarget,
  findMediaForCaption,
  groupedMediaForDisplay,
  isLinkedCaptionMessage,
  isLinkedMediaMessage,
  isReservedClientId,
  mediaGroupInfo,
  stripResidualMediaCaptions,
} from "./media-group";
import type { BetaMessage } from "./types";

function message(
  id: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    timestamp: "2026-12-09T10:00:00.000Z",
    direction: "outgoing",
    kind: "text",
    status: "sent",
    text: id,
    media: null,
    poll: null,
    reactions: [],
    raw_metadata: null,
    ...overrides,
  } as BetaMessage;
}

const mediaRow = (id: string, overrides: Partial<BetaMessage> = {}) =>
  message(id, {
    kind: "image",
    text: null,
    media: { id: `media-${id}` } as BetaMessage["media"],
    timestamp: "2026-12-09T10:00:00.000Z",
    raw_metadata: {
      media_group_id: "group-1",
      media_group_role: "media",
    },
    ...overrides,
  });

const captionRow = (id: string, overrides: Partial<BetaMessage> = {}) =>
  message(id, {
    kind: "text",
    text: "sunset",
    timestamp: "2026-12-09T10:00:00.001Z",
    raw_metadata: {
      media_group_id: "group-1",
      media_group_role: "caption",
      caption_of: "m1",
    },
    ...overrides,
  });

describe("mediaGroupInfo", () => {
  it("reads group id, role and caption_of", () => {
    expect(mediaGroupInfo(captionRow("cap"))).toEqual({
      groupId: "group-1",
      role: "caption",
      captionOf: "m1",
    });
    expect(mediaGroupInfo(mediaRow("m1"))).toEqual({
      groupId: "group-1",
      role: "media",
      captionOf: null,
    });
  });

  it("rejects missing groups, unknown roles and non-object metadata", () => {
    expect(mediaGroupInfo(message("plain"))).toBeNull();
    expect(
      mediaGroupInfo(
        message("bad", {
          raw_metadata: {
            media_group_id: "g",
            media_group_role: "other",
          } as unknown as BetaMessage["raw_metadata"],
        }),
      ),
    ).toBeNull();
    expect(
      mediaGroupInfo(
        message("bad", { raw_metadata: { media_group_role: "caption" } }),
      ),
    ).toBeNull();
    expect(
      mediaGroupInfo(message("bad", { raw_metadata: { media_group_id: "  " } })),
    ).toBeNull();
  });

  it("classifies the media and caption halves", () => {
    expect(isLinkedMediaMessage(mediaRow("m1"))).toBe(true);
    expect(isLinkedCaptionMessage(mediaRow("m1"))).toBe(false);
    expect(isLinkedCaptionMessage(captionRow("cap"))).toBe(true);
    expect(isLinkedCaptionMessage(message("plain"))).toBe(false);
    // A media-role row without media is not a visual half.
    expect(isLinkedMediaMessage(mediaRow("m1", { media: null }))).toBe(false);
  });
});

describe("pairing", () => {
  it("pairs matching group rows regardless of caption_of resolution", () => {
    expect(canPairMediaCaption(mediaRow("m1"), captionRow("cap"))).toBe(true);
    expect(
      canPairMediaCaption(
        mediaRow("m1", { id: "local:1" }),
        captionRow("cap", {
          raw_metadata: {
            media_group_id: "group-1",
            media_group_role: "caption",
            caption_of: "local:1",
          },
        }),
      ),
    ).toBe(true);
    // Tolerates an unresolved caption_of (optimistic/server id mismatch).
    expect(
      canPairMediaCaption(
        mediaRow("m1"),
        captionRow("cap", {
          raw_metadata: {
            media_group_id: "group-1",
            media_group_role: "caption",
            caption_of: "missing",
          },
        }),
      ),
    ).toBe(true);
  });

  it("refuses pairs across groups, roles, deletion or empty captions", () => {
    expect(
      canPairMediaCaption(
        mediaRow("m1", {
          raw_metadata: { media_group_id: "other", media_group_role: "media" },
        }),
        captionRow("cap"),
      ),
    ).toBe(false);
    expect(
      canPairMediaCaption(mediaRow("m1"), mediaRow("m2")),
    ).toBe(false);
    expect(
      canPairMediaCaption(mediaRow("m1"), captionRow("cap", { deleted: true })),
    ).toBe(false);
    expect(
      canPairMediaCaption(mediaRow("m1", { deleted: true }), captionRow("cap")),
    ).toBe(false);
    expect(
      canPairMediaCaption(mediaRow("m1"), captionRow("cap", { text: "  " })),
    ).toBe(false);
    expect(canPairMediaCaption(mediaRow("m1"), null)).toBe(false);
  });

  it("prefers an explicit caption_of match and falls back to the group", () => {
    const first = mediaRow("m1");
    const second = mediaRow("m2", {
      raw_metadata: { media_group_id: "group-2", media_group_role: "media" },
    });
    expect(findMediaForCaption(captionRow("cap"), [first, second])?.id).toBe(
      "m1",
    );
    expect(
      findMediaForCaption(captionRow("cap", {
        raw_metadata: {
          media_group_id: "group-1",
          media_group_role: "caption",
          caption_of: "m2",
        },
      }), [first]),
    )?.not.toBeNull();
    expect(
      findMediaForCaption(captionRow("cap", {
        raw_metadata: {
          media_group_id: "missing-group",
          media_group_role: "caption",
          caption_of: "m1",
        },
      }), [first]),
    ).toBeNull();
    expect(
      findMediaForCaption(captionRow("cap", {
        raw_metadata: {
          media_group_id: "group-1",
          media_group_role: "caption",
          caption_of: null,
        } as unknown as BetaMessage["raw_metadata"],
      }), [mediaRow("m1", { media: { id: "x" } as BetaMessage["media"] })]),
    )?.not.toBeNull();
    expect(captionLinksToMedia(mediaRow("m1"), captionRow("cap"))).toBe(true);
    expect(
      captionLinksToMedia(mediaRow("m2"), captionRow("cap")),
    ).toBe(false);
  });
});

describe("display helpers", () => {
  it("strips local residual caption text once the caption row exists", () => {
    const media = mediaRow("m1", { text: "optimistic caption" });
    const caption = captionRow("cap");
    const rows = stripResidualMediaCaptions([caption, media]);
    expect((rows[1] as BetaMessage).text).toBeNull();
    // Raw objects are not mutated.
    expect(media.text).toBe("optimistic caption");

    const alone = stripResidualMediaCaptions([media]);
    expect(alone).toBe(alone);
    expect(alone[0]).toBe(media);
    expect(alone[0]!.text).toBe("optimistic caption");

    // Even a deleted caption row clears the duplicate; the deleted row itself
    // stays in the list for its own fallback bubble.
    const deletedCaption = captionRow("cap", { deleted: true });
    const cleaned = stripResidualMediaCaptions([deletedCaption, media]);
    expect((cleaned[1] as BetaMessage).text).toBeNull();
  });

  it("merges caption reads into the grouped media row for Seen by", () => {
    const media = mediaRow("m1", {
      reads: [
        {
          remote_id: "u2",
          name: "Ada",
          read_at: "2026-12-09T10:01:00.000Z",
        },
      ],
    });
    const caption = captionRow("cap", {
      reads: [
        {
          remote_id: "u3",
          name: "Cy",
          read_at: "2026-12-09T10:02:00.000Z",
        },
      ],
    });
    const display = groupedMediaForDisplay(media, caption);
    expect(display.reads?.map((reader) => reader.remote_id)).toEqual(["u2", "u3"]);
    expect(media.reads).toHaveLength(1);
    expect(caption.reads).toHaveLength(1);
    const plain = mediaRow("m3");
    expect(groupedMediaForDisplay(plain, captionRow("cap3"))).toBe(plain);
  });

  it("builds a safe retry target for a failed caption through its media row", () => {
    const media = mediaRow("m1", {
      client_id: "send-client-1",
      media: { id: "media-1" } as BetaMessage["media"],
      reply_to: "reply-1",
      thread_id: "thread-1",
      view_once: true,
    });
    const failedCaption = captionRow("cap", {
      client_id: "ppipac:caption:abcd",
      status: "failed",
      text: "sunset caption",
    });
    expect(captionRetryTarget(failedCaption, media)).toEqual({
      clientId: "send-client-1",
      mediaId: "media-1",
      replyTo: "reply-1",
      threadId: "thread-1",
      viewOnce: true,
    });
    // Not failed / wrong role / missing media / reserved or empty client ids
    // cannot be retried safely.
    expect(
      captionRetryTarget({ ...failedCaption, status: "sent" }, media),
    ).toBeNull();
    expect(
      captionRetryTarget({ ...failedCaption, direction: "incoming" }, media),
    ).toBeNull();
    expect(
      captionRetryTarget(failedCaption, { ...media, media: null }),
    ).toBeNull();
    expect(
      captionRetryTarget(failedCaption, { ...media, client_id: "  " }),
    ).toBeNull();
    expect(
      captionRetryTarget(failedCaption, { ...media, client_id: "ppipac:caption:x" }),
    ).toBeNull();
    // A failed media row must not be resent by a caption retry.
    expect(
      captionRetryTarget(failedCaption, { ...media, status: "failed" }),
    ).toBeNull();
    expect(
      captionRetryTarget(
        failedCaption,
        { ...media, raw_metadata: { media_group_id: "other", media_group_role: "media" } },
      ),
    ).toBeNull();
    // Normal user client ids are retryable; reserved server namespaces are not.
    expect(isReservedClientId("cid-1")).toBe(false);
    expect(isReservedClientId("ppipac:caption:123")).toBe(true);
    expect(isReservedClientId("caption:abcdef")).toBe(true);
    expect(isReservedClientId(null)).toBe(false);
  });

  it("derives the grouped media row without mutating it", () => {
    const media = mediaRow("m1", {
      text: "local caption",
      reactions: [
        { emoji: "❤️", sender_id: "u2", timestamp: "2026-12-09T10:01:00.000Z" },
      ],
    });
    const caption = captionRow("cap", {
      reactions: [
        { emoji: "👍", sender_id: "u3", timestamp: "2026-12-09T10:02:00.000Z" },
      ],
    });
    const display = groupedMediaForDisplay(media, caption);
    expect(display.text).toBeNull();
    expect(display.reactions.map((reaction) => reaction.emoji)).toEqual([
      "❤️",
      "👍",
    ]);
    expect(media.text).toBe("local caption");
    expect(caption.reactions).toHaveLength(1);

    const plain = mediaRow("m2");
    expect(groupedMediaForDisplay(plain, captionRow("cap2"))).toBe(plain);
  });
});
