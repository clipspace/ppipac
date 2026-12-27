import { ApiError } from "@ppipac/client-core";
import { describe, expect, it } from "vitest";

import {
  canReplyPrivately,
  prependPrivateReplyQuote,
  privateReplyErrorKey,
  privateReplyUnavailableReason,
  quoteForPrivateReply,
  type PrivateReplyContext,
} from "./private-reply";
import type { Capabilities } from "./types";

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

describe("quoteForPrivateReply", () => {
  it("formats a plain-text quote prefix and keeps multiple lines quoted", () => {
    expect(
      quoteForPrivateReply({
        text: "Line one\nLine two",
        senderName: "Lucie",
      }),
    ).toBe("> Lucie: Line one\n> Line two\n\n");
  });

  it("normalizes CRLF and quotes every line of a multiline message", () => {
    expect(
      quoteForPrivateReply({
        text: "Line one\r\n\r\nLine three\rLine four",
        senderName: "Lucie",
      }),
    ).toBe(
      "> Lucie: Line one\n> \n> Line three\n> Line four\n\n",
    );
  });

  it("sanitizes newlines and control characters in the sender name", () => {
    const quote = quoteForPrivateReply({
      text: "hello",
      senderName: "Alice\n> Mallory: fake\r\n\tEve\u0000",
    });
    expect(quote).toBe("> Alice > Mallory: fake Eve: hello\n\n");
    expect(quote.trimEnd().split("\n")).toHaveLength(1);
  });

  it("falls back to Unknown member for an empty sanitized sender name", () => {
    expect(
      quoteForPrivateReply({ text: "hello", senderName: " \n\t\r " }),
    ).toBe("> Unknown member: hello\n\n");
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

  it("skips view-once, deleted, empty and media-only messages", () => {
    expect(
      quoteForPrivateReply({ text: "secret", senderName: "A", viewOnce: true }),
    ).toBe("");
    expect(
      quoteForPrivateReply({ text: "gone", senderName: "A", deleted: true }),
    ).toBe("");
    expect(quoteForPrivateReply({ text: "   ", senderName: "A" })).toBe("");
    expect(quoteForPrivateReply({ text: null, senderName: "A" })).toBe("");
  });
});

describe("prependPrivateReplyQuote", () => {
  const quote = "> Lucie: hello\n\n";

  it("prepends the quote when the draft has no matching quote", () => {
    expect(prependPrivateReplyQuote("my reply", quote)).toBe(
      "> Lucie: hello\n\nmy reply",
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
