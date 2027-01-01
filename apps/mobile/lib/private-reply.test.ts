import { ApiError } from "@ppipac/client-core";
import { describe, expect, it } from "vitest";

import {
  canReplyPrivately,
  clearAllPendingPrivateReplies,
  clearPendingPrivateReply,
  createPrivateReplySnapshot,
  isPrivateReplyFallbackError,
  peekPendingPrivateReply,
  planPrivateReplyJump,
  prependPrivateReplyQuote,
  privateReplyBannerSnippet,
  privateReplyBannerTitle,
  privateReplyErrorKey,
  privateReplyFallbackBodyText,
  privateReplyFallbackEntryBody,
  privateReplyFallbackLine,
  privateReplySendFields,
  privateReplySnapshotForTarget,
  privateReplyTargetMessage,
  privateReplyUnavailableReason,
  quoteForPrivateReply,
  splitLegacyQuotedText,
  stashPendingPrivateReply,
  subscribePendingPrivateReply,
  takePendingPrivateReply,
  type PrivateReplyContext,
} from "./private-reply";
import type {
  BetaMessage,
  Capabilities,
  PrivateReplySnapshot,
} from "./types";

function caps(overrides: Partial<Capabilities> = {}): Capabilities {
  return {
    text: true,
    media: true,
    attachments: true,
    reactions: true,
    replies: true,
    threads: false,
    edits: true,
    deletes: true,
    native_polls: true,
    local_polls: true,
    read_receipts: true,
    typing: true,
    presence: true,
    voice: true,
    stickers: true,
    mentions: true,
    private_reply: true,
    pin: false,
    ...overrides,
  };
}

function input(overrides: Partial<PrivateReplyContext> = {}): PrivateReplyContext {
  return {
    chatKind: "group",
    direction: "incoming",
    senderId: "420776123456@s.whatsapp.net",
    selfId: "420606000000@s.whatsapp.net",
    source: "whatsapp",
    capabilities: caps(),
    deleted: false,
    ...overrides,
  };
}

describe("canReplyPrivately", () => {
  it("allows a live incoming group message from a WhatsApp person", () => {
    expect(canReplyPrivately(input())).toBe(true);
    expect(
      canReplyPrivately(input({ senderId: "247570538430587@lid" })),
    ).toBe(true);
    expect(
      canReplyPrivately(input({ senderId: "247570538430587@hosted.lid" })),
    ).toBe(true);
    expect(
      canReplyPrivately(input({ senderId: "247570538430587@hosted" })),
    ).toBe(true);
    expect(privateReplyUnavailableReason(input())).toBeNull();
  });

  it("is only for group chats, not direct, channel or unknown chats", () => {
    for (const chatKind of ["direct", "channel", "unknown", null, undefined]) {
      expect(canReplyPrivately(input({ chatKind })), String(chatKind)).toBe(false);
      expect(privateReplyUnavailableReason(input({ chatKind }))).toBe("not_group");
    }
  });

  it("only offers the action on incoming messages", () => {
    expect(canReplyPrivately(input({ direction: "outgoing" }))).toBe(false);
    expect(privateReplyUnavailableReason(input({ direction: "outgoing" }))).toBe(
      "not_incoming",
    );
    expect(canReplyPrivately(input({ direction: null }))).toBe(false);
  });

  it("never offers it for the current user's own sender id", () => {
    expect(
      canReplyPrivately(input({ senderId: "420606000000@s.whatsapp.net" })),
    ).toBe(false);
    expect(
      privateReplyUnavailableReason(
        input({ senderId: "420606000000@s.whatsapp.net" }),
      ),
    ).toBe("self");
  });

  it("rejects a missing sender id or a group JID as sender", () => {
    expect(canReplyPrivately(input({ senderId: "" }))).toBe(false);
    expect(canReplyPrivately(input({ senderId: "   " }))).toBe(false);
    expect(canReplyPrivately(input({ senderId: null }))).toBe(false);
    expect(privateReplyUnavailableReason(input({ senderId: null }))).toBe(
      "missing_sender",
    );
    expect(
      canReplyPrivately(input({ senderId: "120363041208266147@g.us" })),
    ).toBe(false);
    expect(
      privateReplyUnavailableReason(
        input({ senderId: "120363041208266147@g.us" }),
      ),
    ).toBe("not_person");
  });

  it("rejects deleted messages, even from a valid sender", () => {
    expect(canReplyPrivately(input({ deleted: true }))).toBe(false);
    expect(privateReplyUnavailableReason(input({ deleted: true }))).toBe(
      "deleted",
    );
  });

  it("requires the private_reply capability and WhatsApp source", () => {
    expect(
      canReplyPrivately(input({ capabilities: caps({ private_reply: false }) })),
    ).toBe(false);
    expect(
      privateReplyUnavailableReason(
        input({ capabilities: caps({ private_reply: false }) }),
      ),
    ).toBe("capability_disabled");
    expect(
      canReplyPrivately(
        input({ source: "telegram", capabilities: caps({ private_reply: true }) }),
      ),
    ).toBe(false);
    expect(
      privateReplyUnavailableReason(
        input({ source: "telegram", capabilities: caps({ private_reply: true }) }),
      ),
    ).toBe("unsupported_source");
    expect(
      canReplyPrivately(
        input({ source: "local", capabilities: caps({ private_reply: false }) }),
      ),
    ).toBe(false);
  });

  it("keeps view-once messages replyable (the quote is skipped separately)", () => {
    expect(canReplyPrivately(input({ viewOnce: true }))).toBe(true);
  });
});

describe("privateReplyErrorKey", () => {
  it("maps unsupported sources and unresolvable senders honestly", () => {
    expect(
      privateReplyErrorKey(
        new ApiError(409, "unsupported_capability", "not supported"),
      ),
    ).toBe("chat.replyPrivatelyUnsupported");
    expect(
      privateReplyErrorKey(
        new ApiError(409, "private_reply_unsupported", "not supported"),
      ),
    ).toBe("chat.replyPrivatelyUnsupported");
    expect(
      privateReplyErrorKey(
        new ApiError(400, "cannot_open_direct", "no member"),
      ),
    ).toBe("chat.replyPrivatelyUnavailable");
    expect(
      privateReplyErrorKey(new ApiError(400, "bad_request", "deleted")),
    ).toBe("chat.replyPrivatelyUnavailable");
  });

  it("falls back to generic copy and never leaks the raw message", () => {
    expect(privateReplyErrorKey(new ApiError(500, "internal_error", "boom"))).toBe(
      "chat.replyPrivatelyFailed",
    );
    expect(privateReplyErrorKey(new Error("something broke"))).toBe(
      "chat.replyPrivatelyFailed",
    );
    expect(privateReplyErrorKey(null)).toBe("chat.replyPrivatelyFailed");
  });
});

describe("quoteForPrivateReply fallback format", () => {
  it("formats a clean single-line fallback quote with no raw `>` marker", () => {
    const quote = quoteForPrivateReply({
      text: "Line one\nLine two",
      senderName: "Lucie",
      chatTitle: "Friends",
    });
    expect(quote).toBe("↪︎ Lucie (Friends): Line one Line two\n\n");
    expect(quote).not.toMatch(/^>/);
  });

  it("omits the group part when no title is known", () => {
    expect(
      quoteForPrivateReply({ text: "hello", senderName: "Lucie" }),
    ).toBe("↪︎ Lucie: hello\n\n");
  });

  it("sanitizes newlines and control characters in the sender name", () => {
    const quote = quoteForPrivateReply({
      text: "hello",
      senderName: "Alice\n> Mallory: fake\r\n\tEve\u0000",
      chatTitle: "Line\nGroup",
    });
    expect(quote).toBe("↪︎ Alice > Mallory: fake Eve (Line Group): hello\n\n");
    expect(quote.trimEnd().split("\n")).toHaveLength(1);
  });

  it("falls back to Unknown member for an empty sanitized sender name", () => {
    expect(
      quoteForPrivateReply({ text: "hello", senderName: " \n\t\r " }),
    ).toBe("↪︎ Unknown member: hello\n\n");
  });

  it("caps very long message text", () => {
    const quote = quoteForPrivateReply({
      text: "a".repeat(2_000),
      senderName: "Lucie",
    });
    expect(quote).toContain("…");
    expect(quote.length).toBeLessThan(600);
    expect(quote.endsWith("\n\n")).toBe(true);
  });

  it("uses safe placeholders for view-once, deleted and media-only sources", () => {
    const viewOnce = quoteForPrivateReply({
      text: "secret",
      senderName: "A",
      kind: "image",
      viewOnce: true,
    });
    expect(viewOnce).toBe("↪︎ A: View-once photo\n\n");
    expect(viewOnce).not.toContain("secret");

    const deleted = quoteForPrivateReply({
      text: "gone",
      senderName: "A",
      deleted: true,
    });
    expect(deleted).toBe("↪︎ A: Deleted message\n\n");
    expect(deleted).not.toContain("gone");

    const photo = quoteForPrivateReply({
      text: "   ",
      senderName: "A",
      kind: "image",
      mediaKind: "image",
    });
    expect(photo).toBe("↪︎ A: Photo\n\n");

    const voice = quoteForPrivateReply({
      text: null,
      senderName: "A",
      kind: "voice",
      mediaKind: "audio",
    });
    expect(voice).toBe("↪︎ A: Voice note\n\n");
  });
});

describe("prependPrivateReplyQuote", () => {
  const quote = "↪︎ Lucie: hello\n\n";

  it("prepends the quote when the draft has no matching quote", () => {
    expect(prependPrivateReplyQuote("my reply", quote)).toBe(
      "↪︎ Lucie: hello\n\nmy reply",
    );
    expect(prependPrivateReplyQuote("", quote)).toBe(quote);
  });

  it("keeps an existing identical quote instead of duplicating it", () => {
    expect(prependPrivateReplyQuote(quote, quote)).toBe(quote);
    expect(prependPrivateReplyQuote(`${quote}my draft`, quote)).toBe(
      `${quote}my draft`,
    );
  });

  it("leaves the draft untouched when there is no quote", () => {
    expect(prependPrivateReplyQuote("draft", "")).toBe("draft");
  });
});

describe("createPrivateReplySnapshot", () => {
  function source(overrides: Partial<BetaMessage> = {}): BetaMessage {
    return {
      id: "group-msg-1",
      chat_id: "group-chat-1",
      sender_id: "420776123456@s.whatsapp.net",
      sender_name: "Matyas Forejtek",
      direction: "incoming",
      kind: "text",
      text: "stastny novy rok lidi",
      media: null,
      view_once: false,
      deleted: false,
      remote_id: "wa-remote-1",
      ...overrides,
    } as unknown as BetaMessage;
  }

  it("captures sender, group title, ids and bounded text", () => {
    const snapshot = createPrivateReplySnapshot(source(), {
      chatId: "group-chat-1",
      chatTitle: "  Friends \n ",
      senderName: "Matyas Forejtek",
    });
    expect(snapshot).toMatchObject({
      private_reply: true,
      source_chat_id: "group-chat-1",
      source_chat_title: "Friends",
      source_sender_name: "Matyas Forejtek",
      source_sender_id: "420776123456@s.whatsapp.net",
      source_message_id: "group-msg-1",
      source_remote_id: "wa-remote-1",
      source_kind: "text",
      source_text_snapshot: "stastny novy rok lidi",
      source_view_once: false,
      source_deleted: false,
    });
    expect(privateReplyBannerTitle(snapshot)).toBe("Matyas Forejtek · Friends");
    expect(privateReplyBannerSnippet(snapshot)).toBe("stastny novy rok lidi");
  });

  it("uses localized placeholders for media-only and voice messages", () => {
    const photo = createPrivateReplySnapshot(
      source({
        kind: "image",
        text: null,
        media: { kind: "image" } as BetaMessage["media"],
      }),
      { chatId: "group-chat-1", chatTitle: "Friends", senderName: "Ada" },
    );
    expect(photo.source_text_snapshot).toBeNull();
    expect(photo.source_media_kind).toBe("image");
    expect(privateReplyBannerSnippet(photo)).toBe("Photo");
    expect(privateReplyFallbackLine(photo)).toBe("↪︎ Ada (Friends): Photo");

    const voice = createPrivateReplySnapshot(
      source({
        kind: "voice",
        text: "",
        media: { kind: "audio" } as BetaMessage["media"],
      }),
      { chatId: "group-chat-1", chatTitle: "Friends", senderName: "Ada" },
    );
    expect(privateReplyBannerSnippet(voice)).toBe("Voice note");
    expect(privateReplyFallbackLine(voice)).toBe("↪︎ Ada (Friends): Voice note");
  });

  it("never copies view-once or deleted content", () => {
    const viewOnce = createPrivateReplySnapshot(
      source({
        kind: "video",
        text: "secret caption",
        view_once: true,
        media: { kind: "video" } as BetaMessage["media"],
      }),
      { chatId: "group-chat-1", chatTitle: "Friends", senderName: "Ada" },
    );
    expect(viewOnce.source_text_snapshot).toBeNull();
    expect(viewOnce.source_view_once).toBe(true);
    expect(privateReplyBannerSnippet(viewOnce)).toBe("View-once video");
    expect(privateReplyFallbackLine(viewOnce)).toBe(
      "↪︎ Ada (Friends): View-once video",
    );
    expect(privateReplyFallbackLine(viewOnce)).not.toContain("secret");

    const deleted = createPrivateReplySnapshot(
      source({ text: "gone", deleted: true }),
      { chatId: "group-chat-1", chatTitle: "Friends", senderName: "Ada" },
    );
    expect(deleted.source_text_snapshot).toBeNull();
    expect(deleted.source_deleted).toBe(true);
    expect(privateReplyBannerSnippet(deleted)).toBe("Deleted message");
    expect(privateReplyFallbackLine(deleted)).not.toContain("gone");
  });

  it("falls back to unknown member and omits a missing group title", () => {
    const snapshot = createPrivateReplySnapshot(
      source({ sender_name: null }),
      { chatId: "group-chat-1", chatTitle: "  ", senderName: " \n " },
    );
    expect(privateReplyBannerTitle(snapshot)).toBe("Unknown member");
    expect(privateReplyFallbackLine(snapshot)).toBe(
      "↪︎ Unknown member: stastny novy rok lidi",
    );
  });
});

describe("private reply target and pending seed", () => {
  function snapshot(): PrivateReplySnapshot {
    return createPrivateReplySnapshot(
      {
        id: "group-msg-1",
        chat_id: "group-chat-1",
        sender_id: "u-sender",
        sender_name: "Ada",
        kind: "text",
        text: "hello there",
        media: null,
        view_once: false,
        deleted: false,
        remote_id: null,
      } as unknown as BetaMessage,
      { chatId: "group-chat-1", chatTitle: "Friends", senderName: "Ada" },
    );
  }

  it("builds a real reply target message with the snapshot attached", () => {
    const seed = snapshot();
    const target = privateReplyTargetMessage(seed);
    expect(target.id).toBe("group-msg-1");
    expect(target.direction).toBe("incoming");
    expect(target.pending_private_reply).toEqual(seed);
    expect(privateReplySnapshotForTarget(target)).toEqual(seed);
    expect(privateReplySnapshotForTarget(null)).toBeNull();
    expect(
      privateReplySnapshotForTarget({ pending_private_reply: null }),
    ).toBeNull();
    expect(privateReplySendFields(seed)).toEqual({
      private_reply_message_id: "group-msg-1",
      private_reply_snapshot: seed,
    });
    expect(
      privateReplySendFields({ ...seed, source_message_id: null }),
    ).toBeNull();
    expect(privateReplySendFields(null)).toBeNull();
  });

  it("stashes, notifies and consumes a seed once across navigation", () => {
    clearAllPendingPrivateReplies();
    const seed = snapshot();
    const seen: string[] = [];
    const unsubscribe = subscribePendingPrivateReply((chatId) => {
      seen.push(chatId);
    });
    stashPendingPrivateReply("dm-1", seed);
    expect(seen).toEqual(["dm-1"]);
    expect(peekPendingPrivateReply("dm-1")).toEqual(seed);
    expect(takePendingPrivateReply("dm-1")).toEqual(seed);
    expect(takePendingPrivateReply("dm-1")).toBeNull();
    expect(peekPendingPrivateReply("dm-1")).toBeNull();
    unsubscribe();
    stashPendingPrivateReply("dm-2", seed);
    expect(seen).toEqual(["dm-1"]);
    clearPendingPrivateReply("dm-2");
    expect(peekPendingPrivateReply("dm-2")).toBeNull();
    clearAllPendingPrivateReplies();
  });

  it("plans in-chat, cross-chat and unavailable quote jumps", () => {
    expect(
      planPrivateReplyJump(
        { sourceChatId: "group-1", sourceMessageId: "m1" },
        "dm-1",
      ),
    ).toEqual({ kind: "open_chat", chatId: "group-1", messageId: "m1" });
    expect(
      planPrivateReplyJump(
        { sourceChatId: "dm-1", sourceMessageId: "m1" },
        "dm-1",
      ),
    ).toEqual({ kind: "same_chat", messageId: "m1" });
    expect(
      planPrivateReplyJump(
        { sourceChatId: null, sourceMessageId: "m1" },
        "dm-1",
      ),
    ).toEqual({ kind: "unavailable" });
    expect(
      planPrivateReplyJump(
        { sourceChatId: "group-1", sourceMessageId: "" },
        "dm-1",
      ),
    ).toEqual({ kind: "unavailable" });
  });
});

describe("private reply fallback body", () => {
  function snapshot(): PrivateReplySnapshot {
    return createPrivateReplySnapshot(
      {
        id: "group-msg-1",
        chat_id: "group-chat-1",
        sender_id: "u-sender",
        sender_name: "Ada",
        kind: "text",
        text: "hello there",
        media: null,
        view_once: false,
        deleted: false,
        remote_id: null,
      } as unknown as BetaMessage,
      { chatId: "group-chat-1", chatTitle: "Friends", senderName: "Ada" },
    );
  }

  it("prefixes the clean quote once and keeps the user's draft", () => {
    const seed = snapshot();
    expect(privateReplyFallbackBodyText(seed, "my reply")).toBe(
      "↪︎ Ada (Friends): hello there\n\nmy reply",
    );
    expect(privateReplyFallbackBodyText(seed, "")).toBe(
      "↪︎ Ada (Friends): hello there",
    );
    const once = privateReplyFallbackBodyText(seed, "my reply");
    expect(privateReplyFallbackBodyText(seed, once)).toBe(once);
  });

  it("rewrites a queued private-reply body and strips local/native fields", () => {
    const seed = snapshot();
    const original = {
      client_id: "cid-1",
      text: "my reply",
      media_ids: ["media-1"],
      private_reply_message_id: "group-msg-1",
      private_reply_snapshot: seed,
      mentions: ["p1"],
    };
    const fallback = privateReplyFallbackEntryBody(original);
    expect(fallback).toEqual({
      client_id: "cid-1",
      text: "↪︎ Ada (Friends): hello there\n\nmy reply",
      media_ids: ["media-1"],
      mentions: ["p1"],
    });
    expect(fallback).not.toHaveProperty("private_reply_message_id");
    expect(fallback).not.toHaveProperty("private_reply_snapshot");
    expect(privateReplyFallbackEntryBody(fallback!)).toBeNull();
  });

  it("produces a non-empty caption fallback for a media-only send", () => {
    const seed = snapshot();
    const fallback = privateReplyFallbackEntryBody({
      client_id: "cid-media",
      media_ids: ["media-1"],
      private_reply_message_id: "group-msg-1",
      private_reply_snapshot: seed,
    });
    expect(fallback).toMatchObject({
      text: "↪︎ Ada (Friends): hello there",
      media_ids: ["media-1"],
    });
  });

  it("classifies 409/validation refusals as fallback and leaves 5xx retryable", () => {
    expect(
      isPrivateReplyFallbackError(
        new ApiError(409, "private_reply_unsupported", "nope"),
      ),
    ).toBe(true);
    expect(
      isPrivateReplyFallbackError({
        status: 409,
        code: "private_reply_unsupported",
      }),
    ).toBe(true);
    expect(isPrivateReplyFallbackError({ status: 400, code: "bad_request" })).toBe(
      true,
    );
    expect(isPrivateReplyFallbackError({ status: 422, code: "validation_error" })).toBe(
      true,
    );
    expect(isPrivateReplyFallbackError({ status: 500, code: "internal_error" })).toBe(
      false,
    );
    expect(isPrivateReplyFallbackError({ status: 0, code: "network_error" })).toBe(
      false,
    );
    expect(isPrivateReplyFallbackError(new Error("x"))).toBe(false);
  });
});

describe("splitLegacyQuotedText", () => {
  it("splits the old `> Sender: text` prefix into a blockquote and body", () => {
    expect(
      splitLegacyQuotedText(
        "> Matyas Forejtek: stastny novy rok lidi\n> druhy radek\n\nahoj",
      ),
    ).toEqual({
      quote: "Matyas Forejtek: stastny novy rok lidi\ndruhy radek",
      body: "ahoj",
    });
  });

  it("handles CRLF, quote-only text and leaves normal messages alone", () => {
    expect(splitLegacyQuotedText("> Ada: hi\r\n\r\nhello")).toEqual({
      quote: "Ada: hi",
      body: "hello",
    });
    expect(splitLegacyQuotedText("> Ada: hi")).toEqual({
      quote: "Ada: hi",
      body: "",
    });
    expect(splitLegacyQuotedText("normal message")).toBeNull();
    expect(splitLegacyQuotedText(null)).toBeNull();
  });
});
