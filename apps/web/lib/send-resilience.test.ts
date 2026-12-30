import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { buildCaptionRetryBody, buildRetryBody, canRetryMessage } from "./send-resilience";

function failedMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "local:temp-1",
    chat_id: "chat-1",
    client_id: "client-1",
    sender_id: "user-1",
    direction: "outgoing",
    kind: "text",
    text: "hello",
    media: null,
    timestamp: "2026-12-27T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: "m-1",
    reactions: [],
    status: "failed",
    raw_metadata: null,
    ...overrides,
  };
}

describe("send resilience", () => {
  it("reuses the original client_id when retrying a failed row", () => {
    const body = buildRetryBody(failedMessage({ view_once: true }), {
      newClientId: "fresh-id",
    });
    expect(body?.client_id).toBe("client-1");
    expect(body?.text).toBe("hello");
    expect(body?.reply_to).toBe("m-1");
    expect(body?.view_once).toBe(true);
  });

  it("falls back to a new client_id only when the row has none", () => {
    const body = buildRetryBody(failedMessage({ client_id: null }), {
      newClientId: "fresh-id",
    });
    expect(body?.client_id).toBe("fresh-id");
  });

  it("preserves pending mentions and rejects reserved client ids", () => {
    const body = buildRetryBody({
      ...failedMessage(),
      raw_metadata: { mention_all: true },
      pending_mentions: ["u-2"],
    } as Parameters<typeof buildRetryBody>[0]);
    expect(body?.mentions).toEqual(["u-2"]);
    expect(body?.mention_all).toBe(true);
    expect(buildRetryBody(failedMessage({ client_id: "caption:123" }))).toBeNull();
  });

  it("allows retry only for failed outgoing rows with a usable key", () => {
    expect(canRetryMessage(failedMessage())).toBe(true);
    expect(canRetryMessage(failedMessage({ status: "sent" }))).toBe(false);
    expect(canRetryMessage(failedMessage({ id: "server-1", client_id: null }))).toBe(false);
    expect(canRetryMessage(failedMessage({ id: "server-1", client_id: "caption:1" }))).toBe(false);
  });
});

describe("send resilience edge cases", () => {
  it("retries optimistic local rows even without a client id", () => {
    expect(canRetryMessage(failedMessage({ id: "local:temp-1", client_id: null }))).toBe(true);
    expect(canRetryMessage(failedMessage({ id: "server-1", client_id: "   " }))).toBe(false);
    expect(canRetryMessage(failedMessage({ id: "server-1", client_id: "  cid  " }))).toBe(true);
    expect(canRetryMessage(failedMessage({ status: "pending" }))).toBe(false);
    expect(canRetryMessage(failedMessage({ direction: "incoming" }))).toBe(false);
    expect(canRetryMessage(failedMessage({ id: "server-1", client_id: "ppipac:caption:1" }))).toBe(false);
  });

  it("rebuilds media, thread and mention retry bodies safely", () => {
    const mediaMessage = {
      ...failedMessage({ text: "   " }),
      media: {
        id: "media-9",
        kind: "image" as const,
        mime_type: "image/jpeg",
        file_name: "x.jpg",
        size_bytes: 10,
        width: 10,
        height: 10,
        duration_ms: null,
        thumbnail_available: false,
      },
      thread_id: "thread-3",
      mentions: [{ token: " 4207 ", name: "Ann" }, { token: "", name: "X" }],
    };
    expect(buildRetryBody(mediaMessage)).toEqual({
      client_id: "client-1",
      media_ids: ["media-9"],
      thread_id: "thread-3",
      mentions: ["4207"],
      reply_to: "m-1",
    });
    expect(
      buildRetryBody(mediaMessage, { mentionIds: ["u-9"] })?.mentions,
    ).toEqual(["u-9"]);
    expect(
      buildRetryBody(
        { ...failedMessage(), pending_media_id: "media-p", pending_mentions: ["u-2"] } as Parameters<
          typeof buildRetryBody
        >[0],
        { newClientId: "fresh" },
      ),
    ).toMatchObject({
      client_id: "client-1",
      media_ids: ["media-p"],
      mentions: ["u-2"],
    });
    expect(buildRetryBody(failedMessage({ text: "  " }))).toBeNull();
    expect(buildRetryBody(failedMessage(), { newClientId: "   " })).toMatchObject({
      client_id: "client-1",
    });
  });

  it("preserves caption retry target fields and mention metadata", () => {
    const caption = {
      ...failedMessage({
        text: "Nice photo",
        raw_metadata: { mention_all: true },
      }),
      pending_mentions: ["u-2"],
    };
    const body = buildCaptionRetryBody(
      caption,
      {
        clientId: "caption-client",
        mediaId: "media-1",
        replyTo: "m-1",
        threadId: "t-1",
        viewOnce: true,
      },
    );
    expect(body).toEqual({
      client_id: "caption-client",
      text: "Nice photo",
      media_ids: ["media-1"],
      reply_to: "m-1",
      thread_id: "t-1",
      view_once: true,
      mentions: ["u-2"],
      mention_all: true,
    });
    expect(
      buildCaptionRetryBody(failedMessage({ text: null }), {
        clientId: "caption-client",
        mediaId: "media-1",
        replyTo: null,
        threadId: null,
        viewOnce: false,
      }),
    ).toEqual({
      client_id: "caption-client",
      media_ids: ["media-1"],
    });
  });
});
