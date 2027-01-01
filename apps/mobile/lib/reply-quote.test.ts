import { ApiError } from "@ppipac/client-core";
import { describe, expect, it } from "vitest";

import { normalizeMessage } from "./beta";
import {
  collectMissingReplyTargets,
  isReplyContextRetryableError,
  normalizeReplyPreview,
  replyPreviewForMessage,
  replyPreviewFromQuotedSnapshot,
  replyPreviewFromSnapshot,
  ReplyContextResolver,
  resolveReplyQuote,
  type ReplyQuoteInput,
} from "./reply-quote";
import type { BetaMessage } from "./types";

function message(
  id: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id,
    chat_id: "c1",
    sender_id: "u1",
    sender_name: null,
    timestamp: "2026-12-30T10:00:00.000Z",
    direction: "incoming",
    kind: "text",
    status: "delivered",
    text: id,
    media: null,
    poll: null,
    reactions: [],
    deleted: false,
    reply_to: null,
    raw_metadata: null,
    ...overrides,
  } as unknown as BetaMessage;
}

const baseInput: Omit<ReplyQuoteInput, "message"> = {
  senderContext: {
    chatTitle: "Group",
    direct: false,
    names: new Map([["u2", "Ada"]]),
    phones: new Map([["u3", "+420777123456"]]),
  },
  selfIds: ["me-remote"],
  userId: "me-local",
};

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("normalizeReplyPreview", () => {
  it("keeps a complete hydrated preview", () => {
    expect(
      normalizeReplyPreview({
        id: "target-1",
        direction: "incoming",
        sender_id: "u2",
        sender_name: "Ada",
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
});

describe("quoted snapshot fallback", () => {
  it("builds a preview from raw_metadata.quoted_snapshot", () => {
    const preview = replyPreviewFromQuotedSnapshot({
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
    expect(preview).toEqual({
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
    expect(replyPreviewFromQuotedSnapshot({ quoted_snapshot: "bad" })).toBeNull();
  });

  it("prefers the hydrated reply preview over the raw snapshot", () => {
    const preview = replyPreviewForMessage({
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
    expect(preview?.sender_name).toBe("Hydrated");
    expect(preview?.text).toBe("from server");
  });

  it("normalizes reply previews and snapshot fallback in normalizeMessage", () => {
    const hydrated = normalizeMessage({
      id: "m1",
      chat_id: "c1",
      reply_to: "target-1",
      reply: {
        id: "target-1",
        sender_name: "Ada",
        text: "hello",
        deleted: false,
      },
    });
    expect(hydrated?.reply?.sender_name).toBe("Ada");

    const legacy = normalizeMessage({
      id: "m2",
      chat_id: "c1",
      reply_to: null,
      raw_metadata: {
        quoted_snapshot: {
          sender_name: "Ada",
          text_snippet: "snapshot text",
          kind: "text",
        },
      },
    });
    expect(legacy?.reply).toMatchObject({
      id: null,
      sender_name: "Ada",
      text: "snapshot text",
      deleted: false,
    });
  });
});

describe("native private reply source previews", () => {
  const sourceSnapshot = {
    private_reply: true,
    source_chat_id: "group-1",
    source_chat_title: "Friends",
    source_sender_name: "Ada",
    source_sender_id: "u2",
    source_message_id: "src-1",
    source_remote_id: "wa-1",
    source_kind: "text",
    source_text_snapshot: "hello there",
    source_media_kind: null,
    source_view_once: false,
    source_deleted: false,
  };

  it("parses raw_metadata private-reply fields into a hydrated preview", () => {
    const normalized = normalizeMessage({
      id: "dm-1",
      chat_id: "dm-chat",
      direction: "outgoing",
      kind: "text",
      text: "my reply",
      reply_to: "src-1",
      reply: null,
      raw_metadata: sourceSnapshot,
    });
    expect(normalized?.reply).toMatchObject({
      private_reply: true,
      source_chat_id: "group-1",
      source_chat_title: "Friends",
      source_sender_name: "Ada",
      source_message_id: "src-1",
      source_kind: "text",
      text: "hello there",
    });

    const view = resolveReplyQuote({
      message: normalized!,
      senderContext: baseInput.senderContext,
      selfIds: baseInput.selfIds,
      userId: baseInput.userId,
    });
    expect(view).toMatchObject({
      author: "Ada · Friends",
      snippet: "hello there",
      state: "ready",
      privateReply: true,
      sourceChatId: "group-1",
      sourceChatTitle: "Friends",
      sourceSenderName: "Ada",
      sourceMessageId: "src-1",
    });
  });

  it("accepts the snapshot nested under private_reply and merges hydrated replies", () => {
    const nested = normalizeMessage({
      id: "dm-2",
      chat_id: "dm-chat",
      reply_to: "src-1",
      reply: {
        id: "src-1",
        sender_name: "Ada preview",
        text: "hydrated text",
        deleted: false,
      },
      raw_metadata: {
        private_reply: {
          source_chat_id: "group-1",
          source_chat_title: "Friends",
          source_sender_name: "Ada",
          source_message_id: "src-1",
          source_kind: "text",
        },
      },
    });
    expect(nested?.reply).toMatchObject({
      private_reply: true,
      sender_name: "Ada preview",
      text: "hydrated text",
      source_chat_title: "Friends",
    });
    const view = resolveReplyQuote({
      message: nested!,
      senderContext: baseInput.senderContext,
    });
    expect(view?.author).toBe("Ada · Friends");
    expect(view?.snippet).toBe("hydrated text");
  });

  it("renders media-only, voice and view-once placeholders safely", () => {
    const photo = resolveReplyQuote({
      message: message("dm-photo", {
        reply_to: "src-photo",
        raw_metadata: {
          ...sourceSnapshot,
          source_message_id: "src-photo",
          source_kind: "image",
          source_media_kind: "image",
          source_text_snapshot: null,
        },
      }),
      senderContext: baseInput.senderContext,
    });
    expect(photo?.snippet).toBe("Photo");
    expect(photo?.privateReply).toBe(true);

    const voice = resolveReplyQuote({
      message: message("dm-voice", {
        reply_to: "src-voice",
        raw_metadata: {
          ...sourceSnapshot,
          source_message_id: "src-voice",
          source_kind: "voice",
          source_media_kind: "audio",
          source_text_snapshot: null,
        },
      }),
      senderContext: baseInput.senderContext,
    });
    expect(voice?.snippet).toBe("Voice note");

    const viewOnce = resolveReplyQuote({
      message: message("dm-view-once", {
        reply_to: "src-view-once",
        raw_metadata: {
          ...sourceSnapshot,
          source_message_id: "src-view-once",
          source_kind: "video",
          source_media_kind: "video",
          source_text_snapshot: "secret caption",
          source_view_once: true,
        },
      }),
      senderContext: baseInput.senderContext,
    });
    expect(viewOnce?.snippet).toBe("View-once video");
    expect(viewOnce?.snippet).not.toContain("secret");
    expect(viewOnce?.sourceViewOnce).toBe(true);
  });

  it("redacts deleted source snapshots while keeping source context", () => {
    const deleted = normalizeMessage({
      id: "dm-deleted",
      chat_id: "dm-chat",
      reply_to: "src-gone",
      raw_metadata: {
        ...sourceSnapshot,
        source_message_id: "src-gone",
        source_text_snapshot: "gone secret",
        source_deleted: true,
      },
    });
    expect(deleted?.reply).toMatchObject({
      deleted: true,
      private_reply: true,
      source_message_id: "src-gone",
      source_deleted: true,
    });
    expect(deleted?.reply?.text).toBeUndefined();
    const view = resolveReplyQuote({
      message: deleted!,
      senderContext: baseInput.senderContext,
    });
    expect(view?.snippet).toBe("Deleted message");
    expect(view?.snippet).not.toContain("gone secret");
    expect(view?.author).toBe("Ada · Friends");
  });

  it("does not request a local DM context lookup for cross-chat quotes", () => {
    const loaded = new Map<string, BetaMessage>();
    const missing = collectMissingReplyTargets(
      [
        message("dm-local", {
          reply_to: "src-group-only",
          raw_metadata: { ...sourceSnapshot, source_message_id: "src-group-only" },
        }),
      ],
      loaded,
    );
    expect(missing).toEqual([]);
  });
});

describe("collectMissingReplyTargets", () => {
  it("collects deduplicated targets without a preview, snapshot or loaded row", () => {
    const loaded = new Map<string, BetaMessage>([
      ["loaded", message("loaded")],
    ]);
    const missing = collectMissingReplyTargets(
      [
        message("m1", { reply_to: "older-1" }),
        message("m2", { reply_to: "older-1" }),
        message("m3", { reply_to: "older-2" }),
        message("m4", {
          reply_to: "older-3",
          reply: {
            id: "older-3",
            sender_name: "Ada",
            text: "preview",
            deleted: false,
          },
        }),
        message("m5", {
          reply_to: "older-4",
          raw_metadata: {
            quoted_snapshot: { sender_name: "Ada", text_snippet: "snap" },
          },
        }),
        message("m6", { reply_to: "loaded" }),
        message("m7", { reply_to: "local:1:2" }),
        message("m8"),
      ],
      loaded,
    );
    expect(missing).toEqual(["older-1", "older-2"]);
  });
});

describe("resolveReplyQuote", () => {
  it("renders a hydrated preview author and snippet without a loaded target", () => {
    const view = resolveReplyQuote({
      ...baseInput,
      message: message("m1", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          direction: "incoming",
          sender_id: "u2",
          kind: "text",
          text: "hello there",
          deleted: false,
        },
      }),
    });
    expect(view).toMatchObject({
      author: "Ada",
      snippet: "hello there",
      state: "ready",
      deleted: false,
      quotedHasMedia: false,
    });
  });

  it("uses You, contact maps, fallbacks and redacts deleted previews", () => {
    const outgoing = resolveReplyQuote({
      ...baseInput,
      message: message("m1", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          direction: "outgoing",
          sender_id: "me-local",
          text: "mine",
          deleted: false,
        },
      }),
    });
    expect(outgoing?.author).toBe("You");

    const snapshotAuthor = resolveReplyQuote({
      ...baseInput,
      message: message("m2", {
        reply_to: null,
        raw_metadata: {
          quoted_snapshot: {
            sender_remote_id: "u2",
            text_snippet: "hello",
            kind: "text",
          },
        },
      }),
    });
    expect(snapshotAuthor?.author).toBe("Ada");
    expect(snapshotAuthor?.snippet).toBe("hello");

    const unknown = resolveReplyQuote({
      ...baseInput,
      message: message("m3", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          direction: "incoming",
          sender_id: "u-unknown",
          text: "hello",
          deleted: false,
        },
      }),
    });
    expect(unknown?.author).toBe("Unknown member");

    const deleted = resolveReplyQuote({
      ...baseInput,
      message: message("m4", {
        reply_to: "target-1",
        reply: { id: "target-1", deleted: true },
      }),
    });
    expect(deleted).toMatchObject({
      author: "Earlier message",
      snippet: "Deleted message",
      deleted: true,
      state: "ready",
    });
    expect(deleted?.snippet).not.toContain("outside");
  });

  it("labels media and voice previews and localizes view-once labels", () => {
    const photo = resolveReplyQuote({
      ...baseInput,
      message: message("m1", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          sender_name: "Ada",
          media: { kind: "image" },
          kind: "image",
          deleted: false,
        },
      }),
    });
    expect(photo?.snippet).toBe("Photo");
    expect(photo?.quotedHasMedia).toBe(true);

    const video = resolveReplyQuote({
      ...baseInput,
      message: message("m2", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          sender_name: "Ada",
          media: { kind: "video" },
          kind: "video",
          deleted: false,
        },
      }),
    });
    expect(video?.snippet).toBe("Video");

    const voice = resolveReplyQuote({
      ...baseInput,
      message: message("m3", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          sender_name: "Ada",
          media: { kind: "audio" },
          kind: "voice",
          deleted: false,
        },
      }),
    });
    expect(voice?.snippet).toBe("Voice note");

    const viewOnce = resolveReplyQuote({
      ...baseInput,
      message: message("m4", {
        reply_to: null,
        raw_metadata: {
          quoted_snapshot: {
            sender_name: "Ada",
            kind: "image",
            text_snippet: "secret caption",
            media_kind: "image",
            view_once: true,
          },
        },
      }),
    });
    expect(viewOnce?.snippet).toBe("View-once photo");
    expect(viewOnce?.snippet).not.toContain("secret");
  });

  it("prefers the preview over a loaded target but falls back to the target", () => {
    const target = message("target-1", {
      text: "target text",
      sender_id: "u2",
      sender_name: "Ada",
    });
    const hydrated = resolveReplyQuote({
      ...baseInput,
      target,
      message: message("m1", {
        reply_to: "target-1",
        reply: {
          id: "target-1",
          sender_name: "Preview name",
          text: "preview text",
          deleted: false,
        },
      }),
    });
    expect(hydrated?.author).toBe("Preview name");
    expect(hydrated?.snippet).toBe("preview text");

    const legacy = resolveReplyQuote({
      ...baseInput,
      target,
      message: message("m2", {
        reply_to: "target-1",
        reply: null,
      }),
    });
    expect(legacy?.author).toBe("Ada");
    expect(legacy?.snippet).toBe("target text");

    const targetDeleted = resolveReplyQuote({
      ...baseInput,
      target: message("target-1", {
        deleted: true,
        text: null,
        media: null,
      }),
      message: message("m3", { reply_to: "target-1", reply: null }),
    });
    expect(targetDeleted?.snippet).toBe("Deleted message");
    expect(targetDeleted?.deleted).toBe(true);

    const targetViewOnce = resolveReplyQuote({
      ...baseInput,
      target: message("target-1", {
        view_once: true,
        kind: "image",
        text: "secret caption",
        media: { kind: "image" } as BetaMessage["media"],
      }),
      message: message("m4", { reply_to: "target-1", reply: null }),
    });
    expect(targetViewOnce?.snippet).toBe("View-once photo");
    expect(targetViewOnce?.snippet).not.toContain("secret");
  });

  it("shows a subtle loading state and only then an unavailable placeholder", () => {
    const loading = resolveReplyQuote({
      ...baseInput,
      message: message("m1", { reply_to: "target-old", reply: null }),
    });
    expect(loading).toMatchObject({
      author: "Earlier message",
      snippet: "…",
      state: "loading",
      deleted: false,
    });
    expect(loading?.snippet).not.toContain("outside");

    const unavailable = resolveReplyQuote({
      ...baseInput,
      targetUnavailable: true,
      message: message("m1", { reply_to: "target-old", reply: null }),
    });
    expect(unavailable).toMatchObject({
      author: "Earlier message",
      snippet: "This reply points to a message outside the loaded history.",
      state: "unavailable",
    });

    expect(
      resolveReplyQuote({
        ...baseInput,
        message: message("plain"),
      }),
    ).toBeNull();
  });
});

describe("ReplyContextResolver", () => {
  it("dedupes requests, bounds concurrency and caches per chat", async () => {
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    const pending = new Map<string, (value: BetaMessage) => void>();
    const resolver = new ReplyContextResolver(
      async (id) => {
        calls += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        const target = await new Promise<BetaMessage>((resolve) => {
          pending.set(id, resolve);
        });
        active -= 1;
        return target;
      },
      { concurrency: 2 },
    );
    const notifications: string[] = [];
    resolver.subscribe((chatId) => notifications.push(chatId));

    resolver.request("c1", ["a", "b", "c", "a", "b"]);
    resolver.request("c1", ["a", "b", "c"]);
    expect(calls).toBe(2);
    expect(maxActive).toBe(2);
    expect([...pending.keys()].sort()).toEqual(["a", "b"]);
    expect(resolver.getEntry("c1", "a")?.status).toBe("loading");
    expect(resolver.getEntry("c1", "c")?.status).toBe("loading");

    pending.get("a")!(message("a"));
    await flushMicrotasks();
    expect(pending.has("c")).toBe(true);
    expect(maxActive).toBe(2);

    pending.get("b")!(message("b"));
    pending.get("c")!(message("c"));
    await flushMicrotasks();
    await flushMicrotasks();

    expect(calls).toBe(3);
    expect(resolver.getEntry("c1", "a")?.status).toBe("ready");
    expect(resolver.getEntry("c1", "a")?.target?.id).toBe("a");
    expect(resolver.getEntry("c1", "c")?.status).toBe("ready");
    expect(notifications.length).toBeGreaterThan(0);

    resolver.request("c1", ["a", "b", "c"]);
    expect(calls).toBe(3);

    // Same target id in another chat is cached independently.
    resolver.request("c2", ["a"]);
    expect(calls).toBe(4);
    pending.get("a")!(message("a", { chat_id: "c2" }));
    await flushMicrotasks();
    expect(resolver.getEntry("c2", "a")?.target?.chat_id).toBe("c2");
    expect(resolver.getEntry("c1", "a")?.target?.chat_id).toBe("c1");
    resolver.reset();
  });

  it("retries a transient failure once and then resolves", async () => {
    let attempts = 0;
    const resolver = new ReplyContextResolver(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("offline");
        return message("target");
      },
      { retryBaseMs: 0, maxAttempts: 2 },
    );
    resolver.request("c1", ["target"]);
    await flushMicrotasks();
    expect(attempts).toBe(1);
    expect(resolver.getEntry("c1", "target")?.status).toBe("loading");
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flushMicrotasks();
    expect(attempts).toBe(2);
    expect(resolver.getEntry("c1", "target")?.status).toBe("ready");
    resolver.reset();
  });

  it("treats 404 as terminal, unavailable and cached", async () => {
    let calls = 0;
    const resolver = new ReplyContextResolver(
      async () => {
        calls += 1;
        throw new ApiError(404, "not_found", "gone");
      },
      { retryBaseMs: 0 },
    );
    resolver.request("c1", ["missing"]);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(calls).toBe(1);
    expect(resolver.getEntry("c1", "missing")).toMatchObject({
      status: "unavailable",
      target: null,
    });
    resolver.request("c1", ["missing"]);
    await flushMicrotasks();
    expect(calls).toBe(1);
    expect(isReplyContextRetryableError(new ApiError(404, "not_found", "x"))).toBe(
      false,
    );
    expect(isReplyContextRetryableError(new ApiError(503, "down", "x"))).toBe(true);
    expect(isReplyContextRetryableError(new Error("network"))).toBe(true);
    resolver.reset();
  });

  it("marks unavailable on null result and stops after max attempts", async () => {
    let calls = 0;
    const resolver = new ReplyContextResolver(
      async (id) => {
        calls += 1;
        if (id === "empty") return null;
        throw new Error("bad gateway");
      },
      { retryBaseMs: 0, maxAttempts: 2 },
    );
    resolver.request("c1", ["empty", "broken"]);
    await flushMicrotasks();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flushMicrotasks();
    await flushMicrotasks();
    expect(resolver.getEntry("c1", "empty")?.status).toBe("unavailable");
    expect(resolver.getEntry("c1", "broken")?.status).toBe("unavailable");
    expect(calls).toBe(3);
    resolver.reset();
  });
});
