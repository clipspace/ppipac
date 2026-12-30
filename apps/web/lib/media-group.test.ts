import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import {
  canPairMediaCaption,
  captionLinksToMedia,
  captionRetryTarget,
  findMediaForCaption,
  groupedMediaForDisplay,
  isLinkedCaptionMessage,
  isLinkedMediaMessage,
  isReservedClientId,
  pairMediaCaptions,
  preserveLocalMediaCaption,
  stripResidualMediaCaptions,
} from "./media-group";
import {
  buildCaptionRetryBody,
  buildRetryBody,
  canRetryMessage,
} from "./send-resilience";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "u1",
    direction: "outgoing",
    kind: "image",
    text: null,
    media: {
      id: "media-1",
      kind: "image",
      file_name: "photo.jpg",
      mime_type: "image/jpeg",
      size_bytes: 10,
      width: 1,
      height: 1,
      duration_ms: null,
      thumbnail_available: false,
    },
    timestamp: "2026-12-23T12:00:00Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

const mediaRow = message({
  id: "media-row",
  client_id: "client-1",
  raw_metadata: { media_group_id: "g1", media_group_role: "media" },
});
const captionRow = message({
  id: "caption-row",
  client_id: "ppipac:caption:1",
  kind: "text",
  text: "Nice photo",
  media: null,
  raw_metadata: {
    media_group_id: "g1",
    media_group_role: "caption",
    caption_of: "media-row",
  },
});

describe("media caption grouping", () => {
  it("identifies linked rows and pairs them without hiding unpaired rows", () => {
    expect(isLinkedMediaMessage(mediaRow)).toBe(true);
    expect(isLinkedCaptionMessage(captionRow)).toBe(true);
    expect(canPairMediaCaption(mediaRow, captionRow)).toBe(true);
    expect(findMediaForCaption(captionRow, [mediaRow])).toBe(mediaRow);
    const { pairs, hiddenCaptionIds } = pairMediaCaptions([mediaRow, captionRow]);
    expect(pairs.get("media-row")?.caption?.id).toBe("caption-row");
    expect(hiddenCaptionIds.has("caption-row")).toBe(true);

    const unmatched = pairMediaCaptions([
      mediaRow,
      { ...captionRow, raw_metadata: { ...captionRow.raw_metadata, media_group_id: "g2" } },
    ]);
    expect(unmatched.pairs.size).toBe(0);
    expect(unmatched.hiddenCaptionIds.size).toBe(0);
  });

  it("merges caption reactions and suppresses duplicate text on display", () => {
    const display = groupedMediaForDisplay(
      { ...mediaRow, text: "optimistic caption" },
      { ...captionRow, reactions: [{ emoji: "❤️", sender_id: "u2" }] as Message["reactions"] },
    );
    expect(display.text).toBeNull();
    expect(display.reactions).toHaveLength(1);
  });

  it("links captions to their media by id or client id", () => {
    expect(captionLinksToMedia(mediaRow, captionRow)).toBe(true);
    expect(
      captionLinksToMedia(
        { ...mediaRow, id: "other-row" },
        {
          ...captionRow,
          raw_metadata: { ...captionRow.raw_metadata, caption_of: "client-1" },
        },
      ),
    ).toBe(true);
    expect(
      captionLinksToMedia(
        { ...mediaRow, id: "other-row", client_id: null },
        captionRow,
      ),
    ).toBe(false);
  });

  it("strips residual optimistic caption text once the caption row exists", () => {
    const residual = { ...mediaRow, text: "optimistic caption" };
    const stripped = stripResidualMediaCaptions([residual, captionRow]);
    expect(stripped[0]?.text).toBeNull();
    // The input rows are untouched.
    expect(residual.text).toBe("optimistic caption");
    // A deleted caption still counts as present; no caption row leaves text.
    const deletedCaption = { ...captionRow, deleted: true };
    expect(
      stripResidualMediaCaptions([residual, deletedCaption])[0]?.text,
    ).toBeNull();
    expect(stripResidualMediaCaptions([residual])[0]?.text).toBe(
      "optimistic caption",
    );
  });

  it("retries failed captions through the media send and refuses reserved ids", () => {
    expect(isReservedClientId("ppipac:caption:1")).toBe(true);
    expect(isReservedClientId("client-1")).toBe(false);
    const failedCaption = { ...captionRow, status: "failed" as const, text: "Nice photo" };
    const target = captionRetryTarget(failedCaption, mediaRow);
    expect(target).toEqual({
      clientId: "client-1",
      mediaId: "media-1",
      replyTo: null,
      threadId: null,
      viewOnce: false,
    });
    expect(buildCaptionRetryBody(failedCaption, target!)).toMatchObject({
      client_id: "client-1",
      text: "Nice photo",
      media_ids: ["media-1"],
    });
    expect(
      captionRetryTarget(failedCaption, { ...mediaRow, status: "failed" }),
    ).toBeNull();
  });
});

describe("send retry bodies", () => {
  it("reuses the original client_id and metadata", () => {
    expect(
      canRetryMessage({
        ...captionRow,
        id: "saved",
        client_id: "saved-client",
        status: "failed",
      }),
    ).toBe(true);
    const body = buildRetryBody(
      {
        ...captionRow,
        client_id: "saved-client",
        status: "failed",
        reply_to: "reply-1",
        view_once: true,
        thread_id: "thread-1",
        mentions: [{ token: "420777123456", name: "Ann" }],
        raw_metadata: { mention_all: true },
      },
      { newClientId: "other" },
    );
    expect(body).toEqual({
      client_id: "saved-client",
      text: "Nice photo",
      reply_to: "reply-1",
      thread_id: "thread-1",
      view_once: true,
      mentions: ["420777123456"],
      mention_all: true,
    });
  });

  it("allocates a new id only for local optimistic rows and refuses reserved ids", () => {
    expect(
      buildRetryBody(
        { ...captionRow, id: "local:1", client_id: undefined, status: "failed" },
        { newClientId: "fresh" },
      )?.client_id,
    ).toBe("fresh");
    expect(
      buildRetryBody({ ...captionRow, client_id: "ppipac:caption:x" }),
    ).toBeNull();
    expect(
      canRetryMessage({
        ...captionRow,
        id: "local:1",
        client_id: null,
        status: "failed",
      }),
    ).toBe(true);
  });
});


describe("failed split media caption retry", () => {
  it("keeps the optimistic caption text on a text-less failed media row", () => {
    const optimistic = message({
      id: "local:1",
      client_id: "cid-fail",
      text: "no caption row",
      media: mediaRow.media,
      raw_metadata: null,
      status: "pending",
    });
    const failedMedia = message({
      id: "server-fail",
      client_id: "cid-fail",
      kind: "image",
      text: null,
      media: mediaRow.media,
      status: "failed",
      raw_metadata: {
        media_group_id: "group-fail",
        media_group_role: "media",
        send_error: {
          code: "bridge_unavailable",
          message: "Instagram rejected the photo.",
          at: "2026-12-23T12:00:00.000Z",
        },
      },
    });
    expect(preserveLocalMediaCaption(failedMedia, optimistic).text).toBe(
      "no caption row",
    );
    const body = buildRetryBody(
      preserveLocalMediaCaption(failedMedia, optimistic),
      {},
    );
    expect(body).toMatchObject({
      client_id: "cid-fail",
      media_ids: ["media-1"],
      text: "no caption row",
    });
  });
});
