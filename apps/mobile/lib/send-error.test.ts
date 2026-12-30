import { describe, expect, it } from "vitest";

import { outboxWaitReason, parseSendError, sendErrorDetail } from "./send-error";
import { outboxSendErrorMetadata } from "./outbox";
import type { BetaMessage } from "./types";

function failed(rawMetadata: BetaMessage["raw_metadata"]): BetaMessage {
  return {
    id: "m1",
    chat_id: "c1",
    sender_id: "u1",
    direction: "outgoing",
    kind: "image",
    text: null,
    media: null,
    timestamp: "2026-12-20T10:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "failed",
    raw_metadata: rawMetadata,
  } as BetaMessage;
}

const sendError = (code: string, message = "provider details") => ({
  send_error: { code, message, at: "2026-12-20T10:00:00.000Z" },
});

describe("send error details", () => {
  it("maps known codes and statuses to fixed sentences", () => {
    expect(parseSendError(sendError("bridge_unavailable"))?.detailKey).toBe(
      "message.sendError.bridgeDown",
    );
    expect(parseSendError(sendError("http_502"))?.detailKey).toBe(
      "message.sendError.bridgeDown",
    );
    expect(parseSendError(sendError("upload_failed"))?.detailKey).toBe(
      "message.sendError.upload",
    );
    expect(parseSendError(sendError("media_upload_failed"))?.detailKey).toBe(
      "message.sendError.upload",
    );
    expect(parseSendError(sendError("http_413"))?.detailKey).toBe(
      "message.sendError.tooLarge",
    );
    expect(parseSendError(sendError("rate_limited"))?.detailKey).toBe(
      "message.sendError.rateLimited",
    );
    expect(parseSendError(sendError("unauthorized"))?.detailKey).toBe(
      "message.sendError.session",
    );
    expect(parseSendError(sendError("network_error"))?.detailKey).toBe(
      "message.sendError.network",
    );
    expect(parseSendError(sendError("internal_error"))?.detailKey).toBe(
      "message.sendError.generic",
    );
  });

  it("maps unconfirmed expiry to an honest check-before-resend copy", () => {
    const raw = sendError(
      "unconfirmed",
      "no send response from the bridge",
    );
    expect(parseSendError(raw)?.detailKey).toBe(
      "message.sendError.unconfirmed",
    );
    const text = sendErrorDetail(failed(raw));
    expect(text).toBe(
      "Unconfirmed — check if it was delivered before resending.",
    );
    expect(text).not.toContain("bridge");
  });

  it("maps an inactive bridge/account session to the reconnect copy", () => {
    for (const [code, message] of [
      ["not_found", "not_found: Meta account session is not active"],
      ["http_404", "Meta account session is not active"],
      ["bridge_error", "WhatsApp is not connected"],
      ["bridge_error", "not logged in"],
      ["bridge_error", "bridge disconnected"],
      ["bridge_error", "session expired, sign in again"],
    ] as const) {
      expect(parseSendError(sendError(code, message))?.detailKey, message).toBe(
        "message.sendError.session",
      );
    }
    const text = sendErrorDetail(
      failed(sendError("not_found", "not_found: Meta account session is not active")),
    );
    expect(text).toBe(
      "This account needs to reconnect. Reconnect it in Accounts, then try again.",
    );
    expect(text).not.toContain("Meta");
    expect(text).not.toContain("not_found");
    // An unrelated missing resource must stay generic rather than nag about reconnect.
    expect(
      parseSendError(sendError("not_found", "media not found"))?.detailKey,
    ).toBe("message.sendError.generic");
  });

  it("classifies media format rejections without quoting provider text", () => {
    const raw = "Instagram video upload requires an MP4 video (video/mp4)";
    const info = parseSendError(sendError("unsupported_capability", raw));
    expect(info?.detailKey).toBe("message.sendError.format");
    const text = sendErrorDetail(failed(sendError("unsupported_capability", raw)));
    expect(text).toBe("This source needs a JPEG photo or MP4 video.");
    expect(text).not.toContain("Instagram");
    expect(text).not.toContain("MP4 video (video/mp4)");

    expect(
      parseSendError(
        sendError("bridge_unavailable", "secret-token-123 provider said no"),
      )?.detailKey,
    ).toBe("message.sendError.bridgeDown");
    const leak = sendErrorDetail(
      failed(sendError("bridge_unavailable", "secret-token-123 provider said no")),
    );
    expect(leak).not.toContain("secret-token-123");
    expect(leak).not.toContain("provider said no");
  });

  it("falls back to the generic sentence for missing or malformed metadata", () => {
    expect(parseSendError(null)).toBeNull();
    expect(parseSendError({})).toBeNull();
    expect(parseSendError({ send_error: "nope" })).toBeNull();
    expect(parseSendError({})).toBeNull();
    expect(sendErrorDetail(failed(null))).toBe("The message could not be sent.");
    expect(
      sendErrorDetail(
        failed({
          send_error: { code: 123 },
        } as unknown as BetaMessage["raw_metadata"]),
      ),
    ).toBe("The message could not be sent.");
    expect(sendErrorDetail(failed(sendError("brand_new_code")))).toBe(
      "The message could not be sent.",
    );
  });

  it("has no detail for messages that are not failed", () => {
    const pending = { ...failed(sendError("bridge_unavailable")), status: "sent" as const };
    expect(sendErrorDetail(pending)).toBeNull();
    expect(parseSendError(sendError("bridge_unavailable"))).toMatchObject({
      code: "bridge_unavailable",
      at: "2026-12-20T10:00:00.000Z",
    });
  });
});

describe("outbox failure detail mapping", () => {
  it("maps outbox send_error metadata without quoting the raw provider message", () => {
    const metadata = outboxSendErrorMetadata(
      {
        code: "bridge_unavailable",
        message: "secret-token-123 provider said no",
      },
      1_700_000_000_000,
    );
    const detail = sendErrorDetail({
      status: "failed",
      raw_metadata: metadata,
    });
    expect(detail).toBe("The connection to this source is down.");
    expect(detail).not.toContain("secret-token");
  });

  it("never surfaces the verbose pending-acceptance reason in the queue banner", () => {
    const pending = {
      id: "e1",
      client_id: "cid-e1",
      user_id: "u1",
      chat_id: "c1",
      body: { client_id: "cid-e1", text: "hi" },
      media: [],
      created_at: 100,
      attempts: 1,
      status: "queued" as const,
      last_error: "pending",
      last_error_code: "pending",
      next_attempt_at: 2_100,
    };
    expect(outboxWaitReason([pending])).toBeNull();
    expect(
      outboxWaitReason([
        {
          ...pending,
          last_error: "bridge unreachable",
          last_error_code: "network_error",
        },
      ]),
    ).toEqual({ chatId: "c1", detailKey: "message.sendError.network" });
  });
});
