import { describe, expect, it } from "vitest";

import type { BetaMessage } from "./types";
import {
  autoRequeueCandidate,
  manualRetryCandidate,
  outboxBodyFromFailedMessage,
  shouldAutoRequeueFailedMessage,
} from "./outbox-requeue";

function failed(
  rawMetadata: BetaMessage["raw_metadata"],
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id: "server-1",
    chat_id: "chat-1",
    client_id: "cid-1",
    sender_id: "u1",
    direction: "outgoing",
    kind: "text",
    text: "hello",
    media: null,
    timestamp: "2026-12-30T10:00:00.000Z",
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
    poll: null,
    thread_id: null,
    ...overrides,
  } as BetaMessage;
}

const sendError = (code: string) => ({
  send_error: { code, message: "secret provider text", at: "x" },
});

describe("auto-requeueing failed server rows", () => {
  it("requeues unconfirmed and retryable bridge/network rows with the same client_id", () => {
    for (const code of [
      "unconfirmed",
      "bridge_unavailable",
      "timeout",
      "http_503",
      "rate_limited",
    ]) {
      const message = failed(sendError(code));
      expect(shouldAutoRequeueFailedMessage(message), code).toBe(true);
      const candidate = autoRequeueCandidate(message);
      expect(candidate?.chatId).toBe("chat-1");
      expect(candidate?.optimisticId).toBe("server-1");
      expect(candidate?.body).toMatchObject({
        client_id: "cid-1",
        text: "hello",
      });
    }
  });

  it("preserves media id, reply, thread, view-once, mentions and poll", () => {
    const candidate = autoRequeueCandidate(
      failed(sendError("unconfirmed"), {
        media: { id: "media-9" } as BetaMessage["media"],
        reply_to: "reply-1",
        thread_id: "thread-1",
        view_once: true,
        mentions: [{ token: "peer-1", name: "Anna" }],
        poll: {
          id: "poll-1",
          question: "Lunch?",
          options: [{ id: "o1", text: "Yes" }],
          multiple: false,
          anonymous: true,
          expires_at: null,
          closed: false,
          native: false,
          votes: [],
          totals: [],
        } as BetaMessage["poll"],
      }),
    );
    expect(candidate?.body).toMatchObject({
      client_id: "cid-1",
      text: "hello",
      media_ids: ["media-9"],
      reply_to: "reply-1",
      thread_id: "thread-1",
      view_once: true,
      mentions: ["peer-1"],
      poll: {
        question: "Lunch?",
        options: ["Yes"],
        multiple: false,
        anonymous: true,
      },
    });
  });

  it("never auto-requeues permanent rejections, local rows or captions", () => {
    expect(shouldAutoRequeueFailedMessage(failed(sendError("payload_too_large")))).toBe(false);
    expect(shouldAutoRequeueFailedMessage(failed(sendError("unsupported_capability")))).toBe(false);
    expect(shouldAutoRequeueFailedMessage(failed(null))).toBe(false);
    expect(
      autoRequeueCandidate(failed(sendError("unconfirmed"), { client_id: null })),
    ).toBeNull();
    expect(
      autoRequeueCandidate(
        failed(sendError("unconfirmed"), { id: "local:1" }),
      ),
    ).toBeNull();
    expect(
      autoRequeueCandidate(
        failed(sendError("unconfirmed"), { client_id: "ppipac:caption:abc" }),
      ),
    ).toBeNull();
    expect(
      autoRequeueCandidate(
        failed(sendError("unconfirmed"), {
          raw_metadata: {
            ...sendError("unconfirmed"),
            media_group_id: "g1",
            media_group_role: "caption",
            caption_of: "media-1",
          },
        }),
      ),
    ).toBeNull();
  });

  it("manual retry can enqueue a permanent failed server row but never a local one", () => {
    const permanent = failed(sendError("unsupported_capability"));
    expect(shouldAutoRequeueFailedMessage(permanent)).toBe(false);
    expect(manualRetryCandidate(permanent)?.body).toMatchObject({
      client_id: "cid-1",
      text: "hello",
    });
    expect(
      manualRetryCandidate(
        failed(sendError("unsupported_capability"), { id: "local:9" }),
      ),
    ).toBeNull();
  });

  it("builds no body for incoming or non-failed rows", () => {
    expect(
      outboxBodyFromFailedMessage(
        failed(sendError("unconfirmed"), { direction: "incoming" }),
      ),
    ).toBeNull();
    expect(
      outboxBodyFromFailedMessage(
        failed(sendError("unconfirmed"), { status: "sent" }),
      ),
    ).toBeNull();
  });
});
