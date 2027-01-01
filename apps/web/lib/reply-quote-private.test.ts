import { describe, expect, it } from "vitest";
import type { Message, MessageReplyPreview } from "@ppipac/contracts";

import {
  collectMissingReplyTargets,
  normalizeReplyPreview,
  resolveReplyQuote,
} from "@/lib/reply-quote";
import { buildRetryBody } from "@/lib/send-resilience";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "dm-reply-1",
    chat_id: "dm-chat-1",
    sender_id: "me",
    direction: "outgoing",
    kind: "text",
    text: "My private answer",
    media: null,
    timestamp: "2026-12-31T12:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: "group-msg-1",
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

const hydratedReply = {
  id: "group-msg-1",
  direction: null,
  sender_id: "u2",
  sender_name: "Alice",
  kind: "text",
  text: "Secret plan",
  media: null,
  deleted: false,
  created_at: "2026-12-31T11:00:00.000Z",
  private_reply: true,
  source_chat_id: "group-1",
  source_chat_title: "Team",
  source_sender_name: "Alice",
  source_sender_id: "u2",
  source_message_id: "group-msg-1",
  source_kind: "text",
  source_text_snapshot: "Secret plan",
} as unknown as MessageReplyPreview;

describe("resolveReplyQuote private replies", () => {
  it("resolves hydrated cross-chat source metadata for rendering and jump", () => {
    const quote = resolveReplyQuote(message({ reply: hydratedReply }), {
      chatTitle: "Alice",
      currentUserId: "me",
    });
    expect(quote).toMatchObject({
      author: "Alice",
      snippet: "Secret plan",
      groupTitle: "Team",
      privateReply: true,
      crossChat: true,
      sourceChatId: "group-1",
      sourceMessageId: "group-msg-1",
      sourceRemoteId: null,
      targetChatId: "group-1",
      targetId: "group-msg-1",
      snippetKind: "text",
      state: "ready",
    });
  });

  it("resolves a private snapshot stored in raw_metadata when reply hydration is absent", () => {
    const quote = resolveReplyQuote(
      message({
        reply: null,
        raw_metadata: {
          private_reply: true,
          source_chat_id: "group-1",
          source_chat_title: "Team",
          source_sender_name: "Ada",
          source_sender_id: "u3",
          source_message_id: "group-msg-9",
          source_kind: "voice",
          source_media_kind: "audio",
          source_text_snapshot: null,
        },
      }),
      { chatTitle: "Alice", currentUserId: "me" },
    );
    expect(quote).toMatchObject({
      author: "Ada",
      snippet: "Voice note",
      snippetKind: "voice",
      groupTitle: "Team",
      sourceChatId: "group-1",
      sourceMessageId: "group-msg-9",
      privateReply: true,
      crossChat: true,
      quotedHasMedia: true,
    });
  });

  it("keeps view-once and deleted private sources neutral", () => {
    const once = resolveReplyQuote(
      message({
        reply: {
          ...hydratedReply,
          kind: "image",
          text: "caption secret",
          source_kind: "image",
          source_text_snapshot: "caption secret",
          source_view_once: true,
        } as unknown as MessageReplyPreview,
      }),
      { chatTitle: "Alice" },
    );
    expect(once?.snippet).toBe("View-once photo");
    expect(once?.snippet).not.toContain("secret");
    expect(once?.viewOnce).toBe(true);
    expect(once?.snippetKind).toBe("view_once");

    const deleted = resolveReplyQuote(
      message({
        reply: {
          ...hydratedReply,
          deleted: true,
        } as unknown as MessageReplyPreview,
      }),
      { chatTitle: "Alice" },
    );
    expect(deleted?.snippet).toBe("Message deleted");
    expect(deleted?.author).toBe("Earlier message");
    expect(deleted?.snippet).not.toContain("Secret plan");
    expect(deleted?.privateReply).toBe(true);
    expect(deleted?.groupTitle).toBe("Team");
  });

  it("parses the server's raw_metadata.quoted_snapshot private shape", () => {
    const quote = resolveReplyQuote(
      message({
        reply: null,
        reply_to: "group-msg-1",
        raw_metadata: {
          quoted_snapshot: {
            remote_id: "wa-src-1",
            sender_remote_id: "u2@s.whatsapp.net",
            sender_name: "Alice",
            kind: "image",
            text_snippet: "See this",
            media_kind: "image",
            media_mime_type: "image/jpeg",
            view_once: false,
            deleted: false,
            private_reply: true,
            source_chat_id: "group-1",
            source_chat_title: "Team",
            source_sender_name: "Alice",
            source_sender_id: "u2@s.whatsapp.net",
            source_message_id: "group-msg-1",
            source_remote_id: "wa-src-1",
            source_kind: "image",
            source_text_snapshot: "See this",
          },
        } as unknown as Message["raw_metadata"],
      }),
      { chatTitle: "Alice", currentUserId: "me" },
    );
    expect(quote).toMatchObject({
      author: "Alice",
      snippet: "See this",
      groupTitle: "Team",
      privateReply: true,
      crossChat: true,
      sourceChatId: "group-1",
      sourceMessageId: "group-msg-1",
      sourceRemoteId: "wa-src-1",
      mediaKind: "image",
      snippetKind: "text",
    });
  });

  it("preserves the server's flat hydrated preview fields and redacts view-once", () => {
    const normalized = normalizeReplyPreview({
      id: "group-msg-1",
      sender_id: "u2",
      sender_name: "Alice",
      kind: "image",
      text: "View-once photo",
      media: null,
      deleted: false,
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Team",
      source_sender_name: "Alice",
      source_sender_id: "u2",
      source_message_id: "group-msg-1",
      source_kind: "image",
      source_text_snapshot: null,
    });
    expect(normalized).toMatchObject({
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Team",
      source_message_id: "group-msg-1",
      source_text_snapshot: null,
    });
    const quote = resolveReplyQuote(
      message({ reply: normalized }),
      { chatTitle: "Alice" },
    );
    expect(quote?.snippet).toBe("View-once photo");
    expect(quote?.viewOnce).toBe(true);
    expect(quote?.snippetKind).toBe("view_once");

    const ordinary = resolveReplyQuote(
      message({
        reply: null,
        reply_to: "target-1",
        raw_metadata: {
          quoted_snapshot: {
            sender_name: "Ada",
            text_snippet: "old",
          },
        },
      }),
      { chatTitle: "Alice" },
    );
    expect(ordinary?.privateReply).toBe(false);
    expect(ordinary?.snippet).toBe("old");
  });

  it("does not try to context-fetch a cross-chat private source id", () => {
    const missing = collectMissingReplyTargets(
      [
        message({
          reply: null,
          raw_metadata: {
            private_reply: true,
            source_chat_id: "group-1",
            source_message_id: "group-msg-1",
            source_sender_name: "Alice",
          },
        }),
      ],
      new Set(),
      new Set(),
      8,
    );
    expect(missing).toEqual([]);
  });
});

describe("retry body for private replies", () => {
  it("reuses private_reply_message_id instead of cross-chat reply_to", () => {
    const body = buildRetryBody({
      id: "dm-failed-1",
      client_id: "client-private-1",
      direction: "outgoing",
      status: "failed",
      text: "My private answer",
      media: null,
      reply_to: "group-msg-1",
      reply: hydratedReply,
      view_once: false,
      mentions: null,
      raw_metadata: null,
    });
    expect(body).toMatchObject({
      client_id: "client-private-1",
      text: "My private answer",
      private_reply_message_id: "group-msg-1",
    });
    expect(body?.reply_to).toBeUndefined();
  });
});
