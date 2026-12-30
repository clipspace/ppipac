import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { parseSendError, sendErrorTranslationKey } from "./send-error";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "u1",
    direction: "outgoing",
    kind: "text",
    text: "hi",
    media: null,
    timestamp: "2026-12-23T12:00:00Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "failed",
    raw_metadata: null,
    ...overrides,
  };
}

describe("send error mapping", () => {
  it("maps known codes without exposing message text", () => {
    expect(
      parseSendError({
        send_error: {
          code: "http_429",
          message: "secret provider payload",
          at: "2026-12-23T12:00:00Z",
        },
      }),
    ).toEqual({
      code: "http_429",
      at: "2026-12-23T12:00:00Z",
      detailKey: "message.sendError.rateLimited",
    });
    expect(
      parseSendError({ send_error: { code: "unsupported_capability" } })?.detailKey,
    ).toBe("message.sendError.unsupported");
    expect(
      parseSendError({ send_error: { code: "file_too_large" } })?.detailKey,
    ).toBe("message.sendError.tooLarge");
    expect(
      parseSendError({ send_error: { code: "media_storage_failed" } })?.detailKey,
    ).toBe("message.sendError.upload");
    expect(
      parseSendError({ send_error: { code: "media_missing" } })?.detailKey,
    ).toBe("message.sendError.upload");
    expect(
      parseSendError({ send_error: { code: "weird", message: "photo upload failed" } })
        ?.detailKey,
    ).toBe("message.sendError.format");
    expect(
      parseSendError({ send_error: { code: "weird", message: "x" } })?.detailKey,
    ).toBe("message.sendError.generic");
    expect(
      parseSendError({ send_error: { code: "unconfirmed", message: "x" } })
        ?.detailKey,
    ).toBe("message.sendError.unconfirmed");
  });

  it("returns null for non-failed messages and invalid metadata", () => {
    expect(parseSendError(null)).toBeNull();
    expect(parseSendError({ send_error: [] })).toBeNull();
    expect(sendErrorTranslationKey(message({ status: "sent" }))).toBeNull();
    expect(sendErrorTranslationKey(message())).toBe("message.sendError.generic");
    expect(
      sendErrorTranslationKey(
        message({
          raw_metadata: {
            send_error: { code: "http_502", message: "", at: "" },
          },
        }),
      ),
    ).toBe("message.sendError.bridgeDown");
  });
});
