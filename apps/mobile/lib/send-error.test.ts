import { describe, expect, it } from "vitest";

import { parseSendError, sendErrorDetail } from "./send-error";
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
