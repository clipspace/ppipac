import { describe, expect, it } from "vitest";
import type { MediaRef, Message, MessageReplyPreview } from "@ppipac/contracts";

import {
  canonicalPrivateReplySnippet,
  composePrivateReplyFallbackText,
  isPrivateReplyUnsupportedError,
  parseLegacyBlockquote,
  parsePrivateReplySnapshot,
  privateReplyAuthorLabel,
  privateReplyDraftFromMessage,
  privateReplyJumpHref,
  privateReplyJumpTarget,
  privateReplyPreviewFromDraft,
  privateReplySnippetDisplay,
  privateReplySnapshotFromDraft,
  privateReplySnapshotFromMessage,
  privateReplySnapshotForMessage,
} from "@/lib/private-reply";
import {
  createOutboxEntry,
  fallbackOutboxPrivateReply,
  markOutboxFailed,
  markOutboxRetry,
  markOutboxSending,
  optimisticMessageFromEntry,
  parseOutboxEntries,
  retryOutboxEntry,
  serializeOutboxEntries,
} from "@/lib/outbox";
import { dictionaries, SUPPORTED_LOCALES } from "@/lib/i18n/locales";

const mediaRef: MediaRef = {
  id: "media-1",
  kind: "image",
  mime_type: "image/jpeg",
  file_name: "photo.jpg",
  size_bytes: 120,
  width: 800,
  height: 600,
  duration_ms: null,
  thumbnail_available: false,
};

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "group-msg-1",
    chat_id: "group-chat-1",
    sender_id: "20000000-0000-4000-8000-000000000001",
    sender_name: "Alice",
    direction: "incoming",
    kind: "text",
    text: "Meet at eight",
    media: null,
    timestamp: "2026-12-31T12:00:00.000Z",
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

describe("private reply snapshots", () => {
  it("builds a bounded snapshot from a source group message", () => {
    const snapshot = privateReplySnapshotFromMessage(
      message({ text: "  Meet   at\neight  " }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    expect(snapshot).toMatchObject({
      private_reply: true,
      source_chat_id: "group-chat-1",
      source_chat_title: "Team",
      source_sender_name: "Alice",
      source_sender_id: "20000000-0000-4000-8000-000000000001",
      source_message_id: "group-msg-1",
      source_kind: "text",
      source_text_snapshot: "Meet at eight",
      source_media_kind: null,
      source_view_once: false,
      source_deleted: false,
    });
  });

  it("keeps media-only and view-once sources as placeholders without leaking content", () => {
    const mediaOnly = privateReplySnapshotFromMessage(
      message({ text: null, kind: "image", media: mediaRef }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    expect(mediaOnly.source_text_snapshot).toBeNull();
    expect(mediaOnly.source_media_kind).toBe("image");
    expect(canonicalPrivateReplySnippet({
      text: mediaOnly.source_text_snapshot,
      kind: mediaOnly.source_kind,
      mediaKind: mediaOnly.source_media_kind,
    })).toBe("Photo");
    expect(privateReplySnippetDisplay({
      text: mediaOnly.source_text_snapshot,
      kind: mediaOnly.source_kind,
      mediaKind: mediaOnly.source_media_kind,
    })).toEqual({ key: "reply.photo" });

    const viewOnce = privateReplySnapshotFromMessage(
      message({
        text: "secret caption",
        kind: "image",
        view_once: true,
        media: mediaRef,
      }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    expect(viewOnce.source_view_once).toBe(true);
    expect(viewOnce.source_text_snapshot).toBeNull();
    expect(viewOnce.source_media_kind).toBeNull();
    expect(canonicalPrivateReplySnippet({
      viewOnce: viewOnce.source_view_once,
      text: viewOnce.source_text_snapshot,
      kind: viewOnce.source_kind,
    })).toBe("View-once photo");
    expect(privateReplySnippetDisplay({
      viewOnce: viewOnce.source_view_once,
      text: viewOnce.source_text_snapshot,
      kind: viewOnce.source_kind,
    })).toEqual({ key: "reply.viewOncePhoto" });
  });

  it("redacts deleted sources and handles own senders", () => {
    const deleted = privateReplySnapshotFromMessage(
      message({ text: "secret", deleted: true }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    expect(deleted.source_deleted).toBe(true);
    expect(deleted.source_text_snapshot).toBeNull();
    expect(privateReplySnippetDisplay({
      deleted: deleted.source_deleted,
      text: deleted.source_text_snapshot,
      kind: deleted.source_kind,
    })).toEqual({ key: "message.messageDeleted" });

    const own = message({ sender_id: "me", sender_name: null, text: "mine" });
    const ownSnapshot = privateReplySnapshotFromMessage(own, null, {
      id: "group-chat-1",
      title: "Team",
    });
    expect(privateReplyAuthorLabel(ownSnapshot, { currentUserId: "me" })).toBe(
      "You",
    );
  });

  it("parses the flat and nested server private-reply fields", () => {
    const flat = parsePrivateReplySnapshot({
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Team",
      source_sender_name: "Alice",
      source_sender_id: "u2",
      source_message_id: "src-1",
      source_remote_id: "remote-1",
      source_kind: "video",
      source_text_snapshot: "Watch this",
    });
    expect(flat).toMatchObject({
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Team",
      source_sender_name: "Alice",
      source_sender_id: "u2",
      source_message_id: "src-1",
      source_remote_id: "remote-1",
      source_kind: "video",
      source_text_snapshot: "Watch this",
    });

    const nested = parsePrivateReplySnapshot({
      private_reply: {
        source_chat_id: "group-1",
        source_sender_name: "Bob",
        source_message_id: "src-2",
        source_kind: "image",
      },
      reply_to: "src-2",
    });
    expect(nested?.source_sender_name).toBe("Bob");
    expect(nested?.source_kind).toBe("image");

    const viaMetadata = privateReplySnapshotForMessage({
      reply: null,
      raw_metadata: {
        private_reply: true,
        source_chat_id: "group-1",
        source_chat_title: "Team",
        source_sender_name: "Ada",
        source_message_id: "src-3",
        source_text_snapshot: "From metadata",
      },
    });
    expect(viaMetadata?.source_text_snapshot).toBe("From metadata");

    expect(parsePrivateReplySnapshot({ private_reply: false })).toBeNull();
    expect(parsePrivateReplySnapshot({ sender_name: "Bob" })).toBeNull();
  });

  it("normalizes a view-once snapshot label to a neutral placeholder", () => {
    const once = parsePrivateReplySnapshot({
      private_reply: true,
      source_chat_id: "group-1",
      source_message_id: "src-1",
      source_kind: "image",
      source_text_snapshot: "View-once photo",
    });
    expect(once?.source_view_once).toBe(true);
    expect(once?.source_text_snapshot).toBeNull();
  });

  it("round-trips a composer draft into the preview used by optimistic rows", () => {
    const source = message({ text: "Quote me" });
    const draft = privateReplyDraftFromMessage(source, "Alice", {
      id: "group-chat-1",
      title: "Team",
    });
    const snapshot = privateReplySnapshotFromDraft(draft);
    expect(snapshot.source_message_id).toBe("group-msg-1");
    expect(snapshot.source_chat_title).toBe("Team");
    const preview = privateReplyPreviewFromDraft(draft);
    expect(preview.private_reply).toBe(true);
    expect(preview.source_message_id).toBe("group-msg-1");
    expect(preview.id).toBe("group-msg-1");
    expect(preview.sender_name).toBe("Alice");
  });
});

describe("private reply fallback and 409 handling", () => {
  it("detects unsupported private reply errors", () => {
    expect(
      isPrivateReplyUnsupportedError({
        status: 409,
        code: "private_reply_unsupported",
        message: "not supported",
      }),
    ).toBe(true);
    expect(
      isPrivateReplyUnsupportedError({
        status: 400,
        code: "bad_request",
        message: "unknown field private_reply_message_id",
      }),
    ).toBe(true);
    expect(
      isPrivateReplyUnsupportedError({
        status: 500,
        code: "bridge_error",
        message: "boom",
      }),
    ).toBe(false);
  });

  it("builds a clean prefixed fallback with no raw blockquote marker", () => {
    const text = composePrivateReplyFallbackText(
      {
        prefix: "Replying privately to Alice in Team:",
        snippet: "Meet at eight",
      },
      "See you there",
    );
    expect(text).toContain("Replying privately to Alice in Team:");
    expect(text).toContain("“Meet at eight”");
    expect(text).toContain("See you there");
    expect(text.split("\n").some((line) => line.startsWith(">"))).toBe(false);
  });

  it("keeps private reply fields through outbox persistence, retry and optimistic rows", () => {
    const snapshot = privateReplySnapshotFromMessage(
      message({ text: "Source quote" }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    const entry = createOutboxEntry({
      client_id: "client-private-1",
      temporary_id: "local:private-1",
      chat_id: "dm-chat-1",
      body: {
        client_id: "client-private-1",
        text: "My reply",
        private_reply_message_id: "group-msg-1",
      },
      sender_id: "me",
      kind: "text",
      text: "My reply",
      private_reply_message_id: "group-msg-1",
      private_reply: snapshot,
    });
    expect(entry.body.private_reply_message_id).toBe("group-msg-1");
    expect(entry.private_reply_message_id).toBe("group-msg-1");
    expect(entry.private_reply?.source_chat_title).toBe("Team");

    const restored = parseOutboxEntries(serializeOutboxEntries([entry]));
    expect(restored).toHaveLength(1);
    expect(restored[0]?.body.private_reply_message_id).toBe("group-msg-1");
    expect(restored[0]?.private_reply_message_id).toBe("group-msg-1");
    expect(restored[0]?.private_reply?.source_message_id).toBe("group-msg-1");

    const optimistic = optimisticMessageFromEntry(
      restored[0]!,
      "me",
    ) as Message & { private_reply_message_id?: string | null };
    expect(optimistic.reply_to).toBe("group-msg-1");
    expect(optimistic.private_reply_message_id).toBe("group-msg-1");
    expect(
      (optimistic.reply as { private_reply?: boolean; source_chat_title?: string })
        .private_reply,
    ).toBe(true);
    expect(
      (optimistic.reply as { source_chat_title?: string }).source_chat_title,
    ).toBe("Team");

    // A retry keeps the same idempotency key and the source quote metadata.
    let entries = markOutboxSending([restored[0]!], "client-private-1", 1_000);
    expect(entries[0]?.body.private_reply_message_id).toBe("group-msg-1");
    entries = markOutboxRetry(entries, "client-private-1", "network_error", 1_500);
    expect(entries[0]?.body.client_id).toBe("client-private-1");
    expect(entries[0]?.body.private_reply_message_id).toBe("group-msg-1");
    expect(entries[0]?.private_reply?.source_chat_title).toBe("Team");
    entries = retryOutboxEntry(entries, "client-private-1", 2_000);
    expect(nextAttemptClientId(entries)).toBe("client-private-1");
    expect(entries[0]?.private_reply?.source_text_snapshot).toBe("Source quote");
  });

  it("rewrites a 409-unsupported entry into a clean normal fallback without duplicate id", () => {
    const snapshot = privateReplySnapshotFromMessage(
      message({ text: "Source quote" }),
      "Alice",
      { id: "group-chat-1", title: "Team" },
    );
    const entry = createOutboxEntry({
      client_id: "client-private-2",
      temporary_id: "local:private-2",
      chat_id: "dm-chat-1",
      body: {
        client_id: "client-private-2",
        text: "My reply",
        private_reply_message_id: "group-msg-1",
      },
      sender_id: "me",
      kind: "text",
      text: "My reply",
      private_reply_message_id: "group-msg-1",
      private_reply: snapshot,
    });
    const failed = markOutboxFailed(
      [entry],
      "client-private-2",
      "private_reply_unsupported",
      1_000,
    );
    const fallback = fallbackOutboxPrivateReply(
      failed,
      "client-private-2",
      "Replying privately to Alice in Team:\n“Source quote”\n\nMy reply",
      2_000,
    );
    expect(fallback).toHaveLength(1);
    const rewritten = fallback[0]!;
    expect(rewritten.body.client_id).toBe("client-private-2");
    expect(rewritten.body.private_reply_message_id).toBeUndefined();
    expect(rewritten.body.reply_to).toBeUndefined();
    const fallbackBody = rewritten.body.text ?? "";
    expect(fallbackBody).toContain("Replying privately to Alice in Team:");
    expect(fallbackBody).toContain("My reply");
    expect(fallbackBody.split("\n").some((line) => line.startsWith(">"))).toBe(
      false,
    );
    expect(rewritten.private_reply_message_id).toBeNull();
    expect(rewritten.private_reply).toBeNull();
    expect(rewritten.status).toBe("queued");

    const optimistic = optimisticMessageFromEntry(rewritten, "me");
    expect(optimistic.reply_to).toBeNull();
    expect(optimistic.reply ?? null).toBeNull();
    expect(optimistic.text).toContain("Replying privately");
    // Fallback already dropped private fields; a second fallback is a no-op.
    expect(
      fallbackOutboxPrivateReply([rewritten], "client-private-2", "again", 3_000)[0],
    ).toBe(rewritten);
  });
});

function nextAttemptClientId(entries: ReturnType<typeof createOutboxEntry>[]) {
  return entries[0]?.body.client_id ?? null;
}

describe("legacy blockquote parsing", () => {
  it("parses the old > Sender: text prefix into a styled quote and body", () => {
    const result = parseLegacyBlockquote(
      "> Alice: first line\n> second line\n\nActual reply",
    );
    expect(result).toEqual({
      sender: "Alice",
      lines: ["first line", "second line"],
      body: "Actual reply",
    });
  });

  it("handles generic blockquotes, quote-only messages and leaves normal text alone", () => {
    expect(parseLegacyBlockquote("> just a quote")).toEqual({
      sender: null,
      lines: ["just a quote"],
      body: "",
    });
    expect(parseLegacyBlockquote("not a quote")).toBeNull();
    expect(parseLegacyBlockquote(null)).toBeNull();
  });
});

describe("private reply jump targets", () => {
  it("builds encoded ?message= links and falls back honestly", () => {
    expect(privateReplyJumpHref("group 1", "msg/1")).toBe(
      "/app/chat/group%201?message=msg%2F1",
    );
    expect(
      privateReplyJumpTarget({
        targetChatId: "group-1",
        targetMessageId: "src-1",
        currentChatId: "dm-1",
        accessibleChatIds: ["dm-1", "group-1"],
      }),
    ).toEqual({
      action: "navigate",
      chatId: "group-1",
      messageId: "src-1",
      href: "/app/chat/group-1?message=src-1",
    });
    expect(
      privateReplyJumpTarget({
        targetChatId: "group-missing",
        targetMessageId: "src-1",
        currentChatId: "dm-1",
        accessibleChatIds: ["dm-1"],
      }),
    ).toEqual({ action: "unavailable" });
    expect(
      privateReplyJumpTarget({
        targetChatId: "dm-1",
        targetMessageId: "src-1",
        currentChatId: "dm-1",
        accessibleChatIds: ["dm-1"],
      }),
    ).toEqual({ action: "current", messageId: "src-1" });
    expect(
      privateReplyJumpTarget({
        targetChatId: null,
        targetMessageId: "src-1",
        currentChatId: "dm-1",
        accessibleChatIds: ["dm-1"],
      }),
    ).toEqual({ action: "unavailable" });
  });
});

describe("private reply i18n parity", () => {
  const keys = [
    "privateReply.label",
    "privateReply.senderGroup",
    "privateReply.unknownSender",
    "privateReply.sourceUnavailable",
    "privateReply.fallbackNotice",
    "privateReply.fallbackPrefix",
    "privateReply.jumpA11y",
    "privateReply.sentAsNormal",
    "reply.photo",
    "reply.video",
    "reply.audio",
    "reply.document",
    "reply.sticker",
    "reply.voice",
    "reply.poll",
    "reply.message",
    "reply.notArrived",
    "reply.viewOncePhoto",
    "reply.viewOnceVideo",
    "reply.viewOnceAudio",
    "reply.viewOnceDocument",
    "reply.viewOnceSticker",
    "reply.viewOnceMedia",
    "composer.replyPrivatelyLabel",
  ] as const;

  it("ships every private reply key in all locales with cs translated and others falling back to English", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(dictionaries[locale][key]?.trim(), `${locale} ${key}`).toBeTruthy();
      }
    }
    expect(dictionaries.cs["privateReply.label"]).toBe("Soukromá odpověď");
    expect(dictionaries.cs["reply.photo"]).toBe("Fotka");
    expect(dictionaries.cs["privateReply.fallbackNotice"]).toContain("běžná zpráva");
    expect(dictionaries.de["privateReply.label"]).toBe("Private reply");
    expect(dictionaries.ja["reply.voice"]).toBe("Voice note");
  });
});
