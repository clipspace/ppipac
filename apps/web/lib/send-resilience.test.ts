import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { buildRetryBody, canRetryMessage } from "./send-resilience";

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
