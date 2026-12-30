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

describe("send error parity and privacy", () => {
  it("maps pending and missing-device attachment codes to safe copy", () => {
    expect(
      parseSendError({ send_error: { code: "pending", message: "waiting" } })
        ?.detailKey,
    ).toBe("message.sendError.pending");
    expect(
      parseSendError({
        send_error: { code: "outbox_media_missing", message: "gone" },
      })?.detailKey,
    ).toBe("offline.outboxMediaMissing");
    expect(
      parseSendError({
        send_error: { code: "  Media_Upload_Failed  ", message: "x" },
      })?.detailKey,
    ).toBe("message.sendError.upload");
  });

  it("maps dead bridge/account sessions to reconnect copy by code or message", () => {
    for (const code of [
      "session_inactive",
      "session_not_active",
      "not_logged_in",
      "logged_out",
      "disconnected",
      "bridge_disconnected",
    ]) {
      expect(
        parseSendError({ send_error: { code, message: "provider" } })?.detailKey,
        code,
      ).toBe("message.sendError.session");
    }
    for (const [code, text] of [
      ["not_found", "not_found: Meta account session is not active"],
      ["http_404", "Meta account session is not active"],
      ["bridge_error", "WhatsApp is not connected"],
      ["bridge_error", "not logged in"],
      ["bridge_error", "bridge disconnected"],
      ["bridge_error", "session expired, sign in again"],
    ] as const) {
      expect(
        parseSendError({ send_error: { code, message: text } })?.detailKey,
        text,
      ).toBe("message.sendError.session");
    }
    expect(
      parseSendError({
        send_error: { code: "not_found", message: "media not found" },
      })?.detailKey,
    ).toBe("message.sendError.generic");
  });

  it("never returns raw Java, Expo or filesystem details", () => {
    const raw =
      "Call to function 'ExponentFileSystem.getInfoAsync' has been rejected. → Caused by: java.io.IOException: Location '/data/user/0/dev.ppipac/cache/x.mp4' isn't readable.";
    const info = parseSendError({
      send_error: { code: "media_upload_failed", message: raw, at: "t" },
    });
    expect(info).toEqual({
      code: "media_upload_failed",
      at: "t",
      detailKey: "message.sendError.upload",
    });
    const serialized = JSON.stringify(info);
    expect(serialized).not.toContain("ExponentFileSystem");
    expect(serialized).not.toContain("java.io");
    expect(serialized).not.toContain("/data/user");
    expect(
      parseSendError({ send_error: { code: "weird", message: raw } })?.detailKey,
    ).toBe("message.sendError.format");
    expect(
      parseSendError({
        send_error: { code: "weird", message: "java.io.FileNotFoundException: /tmp/x" },
      })?.detailKey,
    ).toBe("message.sendError.generic");
  });
});
