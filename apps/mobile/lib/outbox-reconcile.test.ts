import { describe, expect, it } from "vitest";

import {
  applyOutboxFailedToPages,
  applyOutboxMediaUploadedToPages,
  applyOutboxSentToChatRows,
  applyOutboxSentToPages,
} from "./outbox-reconcile";
import type { OutboxEntry } from "./outbox";
import type { MessagePages } from "./message-cache";
import type { BetaMessage, ChatRow } from "./types";

function optimistic(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "local:1",
    chat_id: "chat-1",
    sender_id: "u1",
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
    reply_to: null,
    reactions: [],
    status: "pending",
    raw_metadata: null,
    client_id: "cid-1",
    ...overrides,
  } as BetaMessage;
}

function server(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    ...optimistic(),
    id: "server-uuid",
    status: "sent",
    ...overrides,
  };
}

function pages(message: BetaMessage): MessagePages {
  return {
    pages: [{ messages: [message], has_more: false, next_cursor: null }],
    pageParams: [null],
  };
}

function entry(overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    id: "out-1",
    client_id: "cid-1",
    user_id: "u1",
    chat_id: "chat-1",
    body: { client_id: "cid-1", text: "hello" },
    media: [],
    created_at: 100,
    attempts: 0,
    status: "sending",
    optimistic_id: "local:1",
    ...overrides,
  };
}

describe("outbox cache reconciliation", () => {
  it("replaces the optimistic row without creating a duplicate", () => {
    const before = pages(optimistic());
    const saved = server();
    const after = applyOutboxSentToPages(before, entry(), saved);
    expect(after.pages[0]?.messages).toHaveLength(1);
    expect(after.pages[0]?.messages[0]).toMatchObject({
      id: "server-uuid",
      client_id: "cid-1",
      status: "sent",
    });
    // A second echo/response with the same client id still leaves one row.
    const twice = applyOutboxSentToPages(after, entry(), saved);
    expect(twice.pages[0]?.messages).toHaveLength(1);
    expect(twice.pages[0]?.messages[0]?.id).toBe("server-uuid");
  });

  it("promotes an accepted pending 201 row with a remote_id to sent", () => {
    const saved = server({ status: "pending", remote_id: "wa-remote-5" });
    const after = applyOutboxSentToPages(pages(optimistic()), entry(), saved);
    expect(after.pages[0]?.messages).toHaveLength(1);
    expect(after.pages[0]?.messages[0]).toMatchObject({
      id: "server-uuid",
      status: "sent",
      remote_id: "wa-remote-5",
    });
  });

  it("carries client_id onto a saved row that omitted it", () => {
    const saved = server({ client_id: undefined });
    const after = applyOutboxSentToPages(pages(optimistic()), entry(), saved);
    expect(after.pages[0]?.messages[0]?.client_id).toBe("cid-1");
    expect(after.pages[0]?.messages).toHaveLength(1);
  });

  it("accepts a 201 response row whose status is failed (server recorded it)", () => {
    const saved = server({
      status: "failed",
      raw_metadata: {
        send_error: { code: "bridge_unavailable", message: "down", at: "x" },
      },
    });
    const after = applyOutboxSentToPages(pages(optimistic()), entry(), saved);
    expect(after.pages[0]?.messages).toHaveLength(1);
    expect(after.pages[0]?.messages[0]).toMatchObject({
      id: "server-uuid",
      status: "failed",
    });
    expect(
      (after.pages[0]?.messages[0]?.raw_metadata as { send_error?: { code?: string } })
        .send_error?.code,
    ).toBe("bridge_unavailable");
  });

  it("patches a pending optimistic row failed with send_error metadata", () => {
    const metadata = {
      send_error: { code: "payload_too_large", message: "too big", at: "x" },
    };
    const after = applyOutboxFailedToPages(pages(optimistic()), entry(), {
      code: "payload_too_large",
      metadata,
    });
    expect(after.pages[0]?.messages[0]).toMatchObject({
      id: "local:1",
      status: "failed",
      raw_metadata: metadata,
    });
    // Never downgrades an already delivered row.
    const sent = pages(optimistic({ status: "sent" }));
    expect(
      applyOutboxFailedToPages(sent, entry(), {
        code: "payload_too_large",
        metadata,
      }),
    ).toBe(sent);
  });

  it("shows the uploaded media id on the pending bubble without a new row", () => {
    const pending = optimistic({
      kind: "image",
      text: null,
      pending_media_id: "outbox:cid-1",
    });
    const after = applyOutboxMediaUploadedToPages(
      pages(pending),
      entry(),
      "media-9",
    );
    expect(after.pages[0]?.messages).toHaveLength(1);
    expect(after.pages[0]?.messages[0]?.pending_media_id).toBe("media-9");
    expect(after.pages[0]?.messages[0]?.id).toBe("local:1");
  });

  it("updates the inbox row's last message to the saved row or failure", () => {
    const row = {
      chat: {
        id: "chat-1",
        title: "Chat",
        kind: "direct",
        source: "local",
        unread_count: 0,
        last_message_at: "2026-12-27T10:00:00.000Z",
        last_message_preview: "hello",
      },
      last_message: optimistic(),
    } as unknown as ChatRow;
    const sentRows = applyOutboxSentToChatRows([row], entry(), server());
    expect(sentRows[0]?.last_message?.id).toBe("server-uuid");
    expect(sentRows[0]?.last_message?.status).toBe("sent");
    expect(sentRows[0]?.chat.unread_count).toBe(0);
  });
});

describe("201 failed-then-sent server reconciliation", () => {
  it("keeps one row when a retryable failed 201 row is later resent", () => {
    const before = pages(optimistic());
    const failedRow = server({
      status: "failed",
      raw_metadata: {
        send_error: { code: "bridge_unavailable", message: "down", at: "x" },
      },
    });
    const afterFailed = applyOutboxSentToPages(before, entry(), failedRow);
    expect(afterFailed.pages[0]?.messages).toHaveLength(1);
    expect(afterFailed.pages[0]?.messages[0]).toMatchObject({
      id: "server-uuid",
      status: "failed",
    });
    const resent = server({ status: "sent" });
    const afterSent = applyOutboxSentToPages(
      afterFailed,
      entry(),
      resent,
    );
    expect(afterSent.pages[0]?.messages).toHaveLength(1);
    expect(afterSent.pages[0]?.messages[0]).toMatchObject({
      id: "server-uuid",
      status: "sent",
    });
  });
});

describe("failed metadata updates", () => {
  it("replaces stale retryable send_error metadata when the entry fails permanently", () => {
    const before = pages(
      server({
        status: "failed",
        raw_metadata: {
          send_error: {
            code: "bridge_unavailable",
            message: "old raw provider text",
            at: "old",
          },
        },
      }),
    );
    const metadata = {
      send_error: {
        code: "payload_too_large",
        message: "too big",
        at: "new",
      },
    };
    const after = applyOutboxFailedToPages(before, entry(), {
      code: "payload_too_large",
      metadata,
    });
    expect(after.pages[0]?.messages).toHaveLength(1);
    expect(after.pages[0]?.messages[0]).toMatchObject({
      status: "failed",
      raw_metadata: metadata,
    });
    // Delivered rows are never downgraded or rewritten.
    const delivered = pages(server({ status: "delivered" }));
    expect(
      applyOutboxFailedToPages(delivered, entry(), {
        code: "payload_too_large",
        metadata,
      }),
    ).toBe(delivered);
  });
});
