import { describe, expect, it } from "vitest";
import type { Message, MessageReplyPreview } from "@ppipac/contracts";

import {
  collectMissingReplyTargets,
  replyPreviewFromMessage,
  resolveReplyQuote,
} from "@/lib/reply-quote";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    chat_id: "10000000-0000-4000-8000-000000000001",
    sender_id: "20000000-0000-4000-8000-000000000001",
    direction: "incoming",
    kind: "text",
    text: "Hello",
    media: null,
    timestamp: "2026-12-02T12:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: "30000000-0000-4000-8000-000000000001",
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

function preview(
  overrides: Partial<MessageReplyPreview> = {},
): MessageReplyPreview {
  return {
    id: "30000000-0000-4000-8000-000000000001",
    direction: "incoming",
    sender_id: "20000000-0000-4000-8000-000000000001",
    sender_name: "Alice",
    kind: "text",
    text: "Original text",
    media: null,
    deleted: false,
    created_at: "2026-12-02T11:00:00.000Z",
    ...overrides,
  };
}

describe("reply quote resolution", () => {
  it("uses the hydrated reply preview without the target being loaded", () => {
    const quote = resolveReplyQuote(
      message({ reply: preview({ direction: "outgoing", sender_name: null }) }),
      { chatTitle: "Alice", currentUserId: "me" },
    );
    expect(quote).toMatchObject({
      author: "You",
      snippet: "Original text",
      timestamp: "2026-12-02T11:00:00.000Z",
      targetId: "30000000-0000-4000-8000-000000000001",
      pending: false,
    });
  });

  it("prefers the hydrated preview over a loaded target", () => {
    const loaded = message({
      id: "30000000-0000-4000-8000-000000000001",
      text: "Loaded target",
    });
    const quote = resolveReplyQuote(
      message({ reply: preview({ sender_name: "Bob", text: "Preview text" }) }),
      { chatTitle: "Group", loadedMessage: loaded },
    );
    expect(quote?.author).toBe("Bob");
    expect(quote?.snippet).toBe("Preview text");
  });

  it("names the contact for incoming previews and recognizes the current user", () => {
    const incoming = resolveReplyQuote(
      message({ reply: preview({ direction: "incoming", sender_name: null }) }),
      { chatTitle: "Alice", currentUserId: "me" },
    );
    expect(incoming?.author).toBe("Alice");

    const fromMe = resolveReplyQuote(
      message({
        reply: preview({
          direction: null,
          sender_id: "me",
          sender_name: null,
        }),
      }),
      { chatTitle: "Alice", currentUserId: "me" },
    );
    expect(fromMe?.author).toBe("You");
  });

  it("renders redacted deleted previews as a neutral label", () => {
    const quote = resolveReplyQuote(
      message({
        reply: preview({
          direction: null,
          sender_id: null,
          sender_name: null,
          kind: null,
          text: "secret",
          deleted: true,
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(quote).toMatchObject({
      author: "",
      snippet: "Message deleted",
      deleted: true,
    });
    expect(quote?.snippet).not.toContain("secret");
  });

  it("keeps view-once previews neutral and never leaks media", () => {
    const quote = resolveReplyQuote(
      message({
        reply: preview({
          kind: "image",
          text: "View-once photo",
          media: null,
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(quote?.snippet).toBe("View-once photo");
  });

  it("falls back to a media label when the preview has no text", () => {
    const quote = resolveReplyQuote(
      message({
        reply: preview({
          text: null,
          media: { kind: "image", mime_type: "image/jpeg", width: 800, height: 600 },
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(quote?.snippet).toBe("Photo");
  });

  it("falls back to a loaded target when reply is absent", () => {
    const loaded = message({
      id: "30000000-0000-4000-8000-000000000001",
      text: null,
      kind: "image",
      media: {
        id: "media-1",
        kind: "image",
        mime_type: "image/jpeg",
        file_name: "photo.jpg",
        size_bytes: 10,
        width: 1,
        height: 1,
        duration_ms: null,
        thumbnail_available: false,
      },
    });
    const quote = resolveReplyQuote(message(), {
      chatTitle: "Alice",
      loadedMessage: loaded,
    });
    expect(quote).toMatchObject({
      author: "Alice",
      snippet: "Photo",
      targetId: loaded.id,
      pending: false,
    });
  });

  it("uses a context-loaded target before showing the placeholder", () => {
    const context = message({
      id: "30000000-0000-4000-8000-000000000001",
      text: "Fetched context",
      direction: "outgoing",
    });
    const quote = resolveReplyQuote(message(), {
      chatTitle: "Alice",
      contextMessage: context,
    });
    expect(quote?.snippet).toBe("Fetched context");
    expect(quote?.author).toBe("You");
    expect(quote?.pending).toBe(false);
  });

  it("shows an honest placeholder only when no source is available", () => {
    const quote = resolveReplyQuote(message(), { chatTitle: "Alice" });
    expect(quote).toMatchObject({
      author: "Earlier message",
      pending: true,
      targetId: null,
    });
    expect(quote?.snippet).toContain("outside the loaded history");
  });

  it("returns null for non-reply messages", () => {
    expect(
      resolveReplyQuote(message({ reply_to: null, reply: null }), {
        chatTitle: "Alice",
      }),
    ).toBeNull();
  });
});

describe("client reply preview builder", () => {
  it("redacts deleted targets and view-once targets", () => {
    expect(
      replyPreviewFromMessage(message({ deleted: true, text: "secret" })),
    ).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      deleted: true,
      created_at: "2026-12-02T12:00:00.000Z",
    });

    const once = replyPreviewFromMessage(
      message({
        view_once: true,
        kind: "image",
        text: "caption that must not leak",
        media: {
          id: "media-1",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          size_bytes: 10,
          width: 1,
          height: 1,
          duration_ms: null,
          thumbnail_available: false,
        },
      }),
    );
    expect(once.text).toBe("View-once photo");
    expect(once.media).toBeNull();
  });

  it("bounds and trims text and keeps media metadata", () => {
    const built = replyPreviewFromMessage(
      message({
        text: `  ${"a".repeat(200)}  `,
        media: {
          id: "media-1",
          kind: "image",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
          size_bytes: 10,
          width: 800,
          height: 600,
          duration_ms: null,
          thumbnail_available: false,
        },
      }),
    );
    expect(built.text?.length).toBeLessThanOrEqual(140);
    expect(built.media).toEqual({
      kind: "image",
      mime_type: "image/jpeg",
      width: 800,
      height: 600,
    });
  });
});

describe("missing reply target collection", () => {
  it("skips previews, loaded targets, requested ids, local ids, and duplicates", () => {
    const messages = [
      message({ id: "m1", reply_to: "a" }),
      message({ id: "m2", reply_to: "a" }),
      message({ id: "m3", reply_to: "b", reply: preview() }),
      message({ id: "m4", reply_to: "loaded" }),
      message({ id: "m5", reply_to: "requested" }),
      message({ id: "m6", reply_to: "local:temp" }),
      message({ id: "m7", reply_to: "c" }),
      message({ id: "m8", reply_to: "d" }),
    ];
    const result = collectMissingReplyTargets(
      messages,
      new Set(["loaded"]),
      new Set(["requested"]),
      2,
    );
    expect(result).toEqual(["a", "c"]);
  });

  it("returns an empty list for zero limit", () => {
    expect(
      collectMissingReplyTargets([message()], new Set(), new Set(), 0),
    ).toEqual([]);
  });
});
