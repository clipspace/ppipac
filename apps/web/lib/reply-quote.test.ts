import { describe, expect, it } from "vitest";
import type { Message, MessageReplyPreview } from "@ppipac/contracts";

import {
  collectMissingReplyTargets,
  normalizeReplyPreview,
  REPLY_TEXT_MAX,
  replyPreviewForMessage,
  replyPreviewFromMessage,
  replyPreviewFromQuotedSnapshot,
  replyPreviewFromSnapshot,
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

function mediaRef(overrides: Partial<NonNullable<Message["media"]>> = {}) {
  return {
    id: "media-1",
    kind: "image" as const,
    mime_type: "image/jpeg",
    file_name: "photo.jpg",
    size_bytes: 10,
    width: 1,
    height: 1,
    duration_ms: null,
    thumbnail_available: false,
    ...overrides,
  };
}

describe("normalizeReplyPreview", () => {
  it("keeps a complete hydrated preview and trims strings", () => {
    expect(
      normalizeReplyPreview({
        id: "target-1",
        direction: "incoming",
        sender_id: "u2",
        sender_name: "  Ada  ",
        kind: "image",
        text: "  hello  ",
        media: {
          kind: "image",
          mime_type: "image/jpeg",
          width: 640,
          height: 480,
        },
        deleted: false,
        created_at: "2026-12-30T09:00:00.000Z",
      }),
    ).toEqual({
      id: "target-1",
      direction: "incoming",
      sender_id: "u2",
      sender_name: "Ada",
      kind: "image",
      text: "hello",
      media: {
        kind: "image",
        mime_type: "image/jpeg",
        width: 640,
        height: 480,
      },
      deleted: false,
      created_at: "2026-12-30T09:00:00.000Z",
    });
  });

  it("strips deleted content and malformed unknown fields", () => {
    expect(
      normalizeReplyPreview({
        id: "target-1",
        direction: "incoming",
        sender_id: "u2",
        sender_name: "Ada",
        kind: "image",
        text: "secret",
        media: { kind: "image" },
        deleted: true,
        created_at: "2026-12-30T09:00:00.000Z",
      }),
    ).toEqual({
      id: "target-1",
      deleted: true,
      created_at: "2026-12-30T09:00:00.000Z",
    });
    expect(normalizeReplyPreview(null)).toBeNull();
    expect(normalizeReplyPreview("bad")).toBeNull();
    expect(normalizeReplyPreview([])).toBeNull();
    expect(normalizeReplyPreview({ unknown: true })).toBeNull();
    expect(
      normalizeReplyPreview({
        id: "target-1",
        direction: "sideways",
        kind: "future-kind",
        media: { kind: "future-media" },
        deleted: false,
      }),
    ).toMatchObject({
      id: "target-1",
      direction: null,
      kind: null,
      media: null,
    });
  });

  it("drops invalid media dimensions but keeps finite ones", () => {
    expect(
      normalizeReplyPreview({
        id: "target-1",
        media: {
          kind: "video",
          mime_type: "video/mp4",
          width: Number.NaN,
          height: 720,
        },
        deleted: false,
      })?.media,
    ).toEqual({ kind: "video", mime_type: "video/mp4", height: 720 });
  });
});

describe("quoted snapshot fallback", () => {
  it("builds a preview from raw_metadata.quoted_snapshot", () => {
    const built = replyPreviewFromQuotedSnapshot({
      quoted_snapshot: {
        remote_id: "wa-1",
        sender_remote_id: "u2",
        sender_name: "Ada",
        kind: "image",
        text_snippet: "look",
        media_kind: "image",
        media_mime_type: "image/jpeg",
      },
    });
    expect(built).toEqual({
      id: null,
      direction: null,
      sender_id: "u2",
      sender_name: "Ada",
      kind: "image",
      text: "look",
      media: { kind: "image", mime_type: "image/jpeg" },
      deleted: false,
    });
  });

  it("redacts view-once and deleted snapshots", () => {
    const viewOnce = replyPreviewFromSnapshot({
      sender_name: "Ada",
      kind: "video",
      text_snippet: "secret caption",
      media_kind: "video",
      view_once: true,
    });
    expect(viewOnce?.text).toBe("View-once video");
    expect(viewOnce?.media).toBeNull();
    expect(viewOnce?.text).not.toContain("secret");

    const deleted = replyPreviewFromSnapshot({
      sender_name: "Ada",
      text_snippet: "secret",
      deleted: true,
    });
    expect(deleted).toEqual({ id: null, deleted: true });
    expect(replyPreviewFromSnapshot({})).toBeNull();
    expect(replyPreviewFromSnapshot(null)).toBeNull();
    expect(replyPreviewFromSnapshot([])).toBeNull();
    expect(replyPreviewFromQuotedSnapshot({ quoted_snapshot: "bad" })).toBeNull();
    expect(replyPreviewFromQuotedSnapshot({})).toBeNull();
  });

  it("prefers the hydrated reply preview over the raw snapshot", () => {
    const best = replyPreviewForMessage({
      reply: {
        id: "target-1",
        sender_name: "Hydrated",
        text: "from server",
        deleted: false,
      },
      raw_metadata: {
        quoted_snapshot: { sender_name: "Snapshot", text_snippet: "old" },
      },
    });
    expect(best?.sender_name).toBe("Hydrated");
    expect(best?.text).toBe("from server");
  });

  it("falls back to a malformed hydrated reply's snapshot", () => {
    const best = replyPreviewForMessage({
      reply: { unknown: true } as unknown as MessageReplyPreview,
      raw_metadata: {
        quoted_snapshot: { sender_name: "Snapshot", text_snippet: "old" },
      },
    });
    expect(best?.sender_name).toBe("Snapshot");
    expect(best?.text).toBe("old");
  });
});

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
      state: "ready",
      quotedHasMedia: false,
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

  it("resolves a quote from raw_metadata.quoted_snapshot without a loaded target", () => {
    const quote = resolveReplyQuote(
      message({
        reply_to: "remote-1",
        reply: null,
        raw_metadata: {
          quoted_snapshot: {
            sender_remote_id: "u2",
            sender_name: "Ada",
            kind: "text",
            text_snippet: "  hello   there  ",
          },
        },
      }),
      { chatTitle: "Alice", currentUserId: "me" },
    );
    expect(quote).toMatchObject({
      author: "Ada",
      snippet: "hello there",
      targetId: "remote-1",
      deleted: false,
      state: "ready",
      pending: false,
    });
  });

  it("infers You for snapshots from the current user and local: reply ids stay unusable", () => {
    const own = resolveReplyQuote(
      message({
        reply_to: "target-1",
        reply: null,
        raw_metadata: {
          quoted_snapshot: {
            sender_remote_id: "me-remote",
            text_snippet: "mine",
          },
        },
      }),
      { chatTitle: "Alice", currentUserId: "me-local", selfIds: ["me-remote"] },
    );
    expect(own?.author).toBe("You");

    const local = resolveReplyQuote(
      message({
        reply_to: "local:1:2",
        reply: null,
        raw_metadata: {
          quoted_snapshot: { sender_name: "Ada", text_snippet: "pending" },
        },
      }),
      { chatTitle: "Alice" },
    );
    expect(local?.targetId).toBeNull();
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

    const mapped = resolveReplyQuote(
      message({
        reply: preview({
          direction: "incoming",
          sender_id: "u2",
          sender_name: "Push name",
        }),
      }),
      {
        chatTitle: "Group",
        senderNames: new Map([["u2", "Ada"]]),
      },
    );
    expect(mapped?.author).toBe("Ada");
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
      author: "Earlier message",
      snippet: "Message deleted",
      deleted: true,
      state: "ready",
    });
    expect(quote?.snippet).not.toContain("secret");
  });

  it("drops identity from deleted previews so nothing leaks", () => {
    const quote = resolveReplyQuote(
      message({
        reply: preview({
          sender_name: "Ada",
          text: "secret",
          deleted: true,
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(quote).toMatchObject({
      author: "Earlier message",
      snippet: "Message deleted",
      deleted: true,
    });
    expect(quote?.author).not.toBe("Ada");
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

    const video = resolveReplyQuote(
      message({
        reply: preview({
          kind: "video",
          text: "View-once video",
          media: null,
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(video?.snippet).toBe("View-once video");
    expect(video?.quotedHasMedia).toBe(false);
  });

  it("falls back to a media label when the preview has no text", () => {
    const quote = resolveReplyQuote(
      message({
        reply: preview({
          text: null,
          kind: "image",
          media: { kind: "image", mime_type: "image/jpeg", width: 800, height: 600 },
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(quote?.snippet).toBe("Photo");
    expect(quote?.quotedHasMedia).toBe(true);
  });

  it("labels voice, poll, document and empty-kind snippets", () => {
    const voice = resolveReplyQuote(
      message({
        reply: preview({
          text: null,
          kind: "voice",
          media: { kind: "audio" },
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(voice?.snippet).toBe("Voice note");

    const poll = resolveReplyQuote(
      message({
        reply: preview({ text: null, kind: "poll", media: null }),
      }),
      { chatTitle: "Alice" },
    );
    expect(poll?.snippet).toBe("Poll");

    const empty = resolveReplyQuote(
      message({
        reply: preview({ text: null, kind: null, media: null }),
      }),
      { chatTitle: "Alice" },
    );
    expect(empty?.snippet).toBe("Message");
  });

  it("falls back to a loaded target when reply is absent", () => {
    const loaded = message({
      id: "30000000-0000-4000-8000-000000000001",
      text: null,
      kind: "image",
      media: mediaRef(),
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
      quotedHasMedia: true,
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

  it("redacts a loaded deleted target and a loaded view-once target", () => {
    const deleted = resolveReplyQuote(message(), {
      chatTitle: "Alice",
      loadedMessage: message({
        id: "30000000-0000-4000-8000-000000000001",
        deleted: true,
        text: "secret",
      }),
    });
    expect(deleted).toMatchObject({
      snippet: "Message deleted",
      deleted: true,
    });
    expect(deleted?.snippet).not.toContain("secret");

    const once = resolveReplyQuote(message(), {
      chatTitle: "Alice",
      loadedMessage: message({
        id: "30000000-0000-4000-8000-000000000001",
        view_once: true,
        kind: "image",
        text: "secret caption",
        media: mediaRef(),
      }),
    });
    expect(once?.snippet).toBe("View-once photo");
    expect(once?.snippet).not.toContain("secret");
  });

  it("resolves persisted mentions and keeps links intact when bounding text", () => {
    const longUrl = `https://example.com/${"a".repeat(180)}`;
    const quote = resolveReplyQuote(message(), {
      chatTitle: "Group",
      loadedMessage: message({
        id: "30000000-0000-4000-8000-000000000001",
        text: `Hello @125413296730353 look at ${longUrl}`,
        mentions: [{ token: "125413296730353", name: "Ada" }],
        sender_id: "u2",
        sender_name: "Push",
      }),
    });
    expect(quote?.author).toBe("Push");
    expect(quote?.snippet.startsWith("Hello @Ada look at https://example.com/")).toBe(true);
    expect(quote?.snippet.length).toBeLessThanOrEqual(REPLY_TEXT_MAX);

    const linkOnly = resolveReplyQuote(message(), {
      chatTitle: "Group",
      loadedMessage: message({
        id: "30000000-0000-4000-8000-000000000001",
        text: "  https://example.com/story  ",
      }),
    });
    expect(linkOnly?.snippet).toBe("https://example.com/story");
  });

  it("translates the WhatsApp not-arrived placeholder honestly", () => {
    const quote = resolveReplyQuote(
      message({
        reply: preview({
          text: "Waiting for this message. This may take a while. Learn more.",
        }),
      }),
      { chatTitle: "Alice" },
    );
    expect(quote?.snippet).toBe("Message hasn't arrived");
  });

  it("shows a loading state and only then an unavailable placeholder", () => {
    const loading = resolveReplyQuote(message({ reply: null }), {
      chatTitle: "Alice",
      loading: true,
    });
    expect(loading).toMatchObject({
      author: "Earlier message",
      snippet: "…",
      state: "loading",
      pending: true,
      deleted: false,
    });

    const mobileDefault = resolveReplyQuote(message({ reply: null }), {
      chatTitle: "Alice",
      targetUnavailable: false,
    });
    expect(mobileDefault?.state).toBe("loading");

    const unavailable = resolveReplyQuote(message({ reply: null }), {
      chatTitle: "Alice",
      targetUnavailable: true,
    });
    expect(unavailable).toMatchObject({
      author: "Earlier message",
      snippet: "This reply points to a message outside the loaded history.",
      state: "unavailable",
      pending: true,
    });

    const defaultPlaceholder = resolveReplyQuote(message({ reply: null }), {
      chatTitle: "Alice",
    });
    expect(defaultPlaceholder).toMatchObject({
      author: "Earlier message",
      pending: true,
      targetId: null,
      state: "unavailable",
    });
    expect(defaultPlaceholder?.snippet).toContain("outside the loaded history");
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
        media: mediaRef(),
      }),
    );
    expect(once.text).toBe("View-once photo");
    expect(once.media).toBeNull();
  });

  it("uses the stored metadata sender name when sender_name is absent", () => {
    const built = replyPreviewFromMessage(
      message({
        sender_name: null,
        raw_metadata: { sender_name: "Meta Ada" },
      }),
    );
    expect(built.sender_name).toBe("Meta Ada");
  });

  it("bounds and trims text and keeps media metadata", () => {
    const built = replyPreviewFromMessage(
      message({
        text: `  ${"a".repeat(200)}  `,
        media: mediaRef({ width: 800, height: 600 }),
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
  it("skips previews, snapshots, loaded targets, requested ids, local ids, and duplicates", () => {
    const messages = [
      message({ id: "m1", reply_to: "a", reply: null }),
      message({ id: "m2", reply_to: "a", reply: null }),
      message({ id: "m3", reply_to: "b", reply: preview() }),
      message({
        id: "m3b",
        reply_to: "b2",
        reply: null,
        raw_metadata: {
          quoted_snapshot: { sender_name: "Ada", text_snippet: "old" },
        },
      }),
      message({ id: "m4", reply_to: "loaded", reply: null }),
      message({ id: "m5", reply_to: "requested", reply: null }),
      message({ id: "m6", reply_to: "local:temp", reply: null }),
      message({ id: "m7", reply_to: "c", reply: null }),
      message({ id: "m8", reply_to: "d", reply: null }),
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
