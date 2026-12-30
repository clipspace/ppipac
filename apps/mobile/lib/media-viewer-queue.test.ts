import { describe, expect, it } from "vitest";

import type { BetaMessage } from "./types";
import {
  adjacentViewerIndex,
  buildViewerQueue,
  viewerIndexOf,
  viewerMediaKey,
  viewerSwipeDirection,
  viewerSwipeOffset,
  viewerSwipeTarget,
  VIEWER_SWIPE_COMMIT_DISTANCE,
  VIEWER_SWIPE_COMMIT_VELOCITY,
  VIEWER_SWIPE_FLICK_MIN_DISTANCE,
  VIEWER_SWIPE_RUBBER_LIMIT,
} from "./media-viewer-queue";

function message(
  id: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  const base = {
    id,
    chat_id: "chat-1",
    sender_id: "sender-1",
    direction: "incoming" as const,
    kind: "image" as const,
    text: null,
    timestamp: `2026-01-01T00:00:0${id.length}.000Z`,
    media: {
      id: `media-${id}`,
      kind: "image" as const,
      mime_type: "image/jpeg",
      file_name: `${id}.jpg`,
      size_bytes: 100,
      width: 800,
      height: 600,
      duration_ms: null,
      thumbnail_available: true,
    },
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent" as const,
    raw_metadata: null,
  };
  return { ...base, ...overrides };
}

function withMedia(
  id: string,
  kind: "image" | "video" | "audio" | "document" | "sticker",
  timestamp: string,
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  const base = message(id, { timestamp });
  return {
    ...base,
    kind: kind === "sticker" ? "sticker" : kind === "audio" ? "audio" : kind === "document" ? "document" : kind === "video" ? "video" : "image",
    media: base.media
      ? { ...base.media, id: `media-${id}`, kind }
      : null,
    ...overrides,
  };
}

describe("viewerMediaKey", () => {
  it("is stable by message and media id", () => {
    const first = message("m1");
    expect(viewerMediaKey(first)).toBe("m1:media-m1");
    expect(viewerMediaKey({ ...first, media: null })).toBeNull();
  });

  it("skips notification placeholder media with no real server id", () => {
    const first = message("m1");
    expect(
      viewerMediaKey({
        ...first,
        media: { ...first.media!, id: "" },
      }),
    ).toBeNull();
    expect(
      viewerMediaKey({
        ...first,
        media: { ...first.media!, id: "notification-media:abc" },
      }),
    ).toBeNull();
    const queue = buildViewerQueue(
      [
        {
          ...first,
          media: { ...first.media!, id: "" },
        },
      ],
      (item) => item.id,
    );
    expect(queue).toEqual([]);
  });
});

describe("buildViewerQueue", () => {
  it("orders media chronologically oldest first and includes album items individually", () => {
    const newest = withMedia("new", "image", "2026-01-01T00:00:03.000Z");
    const albumNewer = withMedia("a2", "image", "2026-01-01T00:00:02.500Z");
    const albumOlder = withMedia("a1", "image", "2026-01-01T00:00:02.500Z");
    const oldest = withMedia("old", "video", "2026-01-01T00:00:01.000Z");
    // Input is newest-first, exactly like the chat store.
    const queue = buildViewerQueue(
      [newest, albumNewer, albumOlder, oldest],
      (item) => `sender-${item.id}`,
    );
    expect(queue.map((item) => item.messageId)).toEqual([
      "old",
      "a1",
      "a2",
      "new",
    ]);
    expect(queue.map((item) => item.kind)).toEqual([
      "video",
      "image",
      "image",
      "image",
    ]);
    expect(queue.map((item) => item.senderLabel)).toEqual([
      "sender-old",
      "sender-a1",
      "sender-a2",
      "sender-new",
    ]);
    expect(queue.map((item) => item.key)).toEqual([
      "old:media-old",
      "a1:media-a1",
      "a2:media-a2",
      "new:media-new",
    ]);
  });

  it("skips audio, documents, stickers and messages without media", () => {
    const queue = buildViewerQueue(
      [
        message("text", { media: null, timestamp: "2026-01-01T00:00:05.000Z" }),
        withMedia("doc", "document", "2026-01-01T00:00:04.000Z"),
        withMedia("voice", "audio", "2026-01-01T00:00:03.000Z"),
        withMedia("sticker", "sticker", "2026-01-01T00:00:02.000Z"),
        withMedia("photo", "image", "2026-01-01T00:00:01.000Z"),
      ],
      () => "someone",
    );
    expect(queue.map((item) => item.messageId)).toEqual(["photo"]);
  });

  it("excludes shared Instagram post previews owned by the post viewer", () => {
    const shared = withMedia(
      "ig",
      "image",
      "2026-01-01T00:00:05.000Z",
      {
        raw_metadata: {
          instagram_post_url: "https://www.instagram.com/reel/DhDxPLFNzUY/",
          instagram_shortcode: "DhDxPLFNzUY",
        },
      },
    );
    const photo = withMedia("photo", "image", "2026-01-01T00:00:01.000Z");
    const queue = buildViewerQueue([shared, photo], () => "someone");
    expect(queue.map((item) => item.messageId)).toEqual(["photo"]);
  });

  it("excludes unopened view-once media but keeps viewed or revealed ones", () => {
    const unopened = withMedia(
      "once",
      "image",
      "2026-01-01T00:00:01.000Z",
      { view_once: true },
    );
    const unopenedMediaFlag = withMedia(
      "once-media",
      "image",
      "2026-01-01T00:00:02.000Z",
    );
    unopenedMediaFlag.media = { ...unopenedMediaFlag.media!, view_once: true };
    const opened = withMedia("opened", "image", "2026-01-01T00:00:03.000Z", {
      view_once: true,
      viewed_at: "2026-01-01T00:00:10.000Z",
    });
    const revealed = withMedia(
      "revealed",
      "image",
      "2026-01-01T00:00:04.000Z",
      { view_once: true, revealed_at: "2026-01-01T00:00:10.000Z" },
    );
    const queue = buildViewerQueue(
      [revealed, opened, unopenedMediaFlag, unopened],
      () => "someone",
    );
    expect(queue.map((item) => item.messageId)).toEqual(["opened", "revealed"]);
  });

  it("keeps the queue in timestamp order even if pages arrive out of order", () => {
    const late = withMedia("late", "image", "2026-01-01T00:00:03.000Z");
    const early = withMedia("early", "image", "2026-01-01T00:00:01.000Z");
    const middle = withMedia("middle", "image", "2026-01-01T00:00:02.000Z");
    const queue = buildViewerQueue([late, early, middle], () => "someone");
    expect(queue.map((item) => item.messageId)).toEqual([
      "early",
      "middle",
      "late",
    ]);
  });
});

describe("viewerIndexOf / adjacentViewerIndex", () => {
  const queue = buildViewerQueue(
    [
      withMedia("c", "image", "2026-01-01T00:00:03.000Z"),
      withMedia("b", "image", "2026-01-01T00:00:02.000Z"),
      withMedia("a", "image", "2026-01-01T00:00:01.000Z"),
    ],
    () => "someone",
  );

  it("resolves a media item's position by message+media key", () => {
    expect(viewerIndexOf(queue, "b:media-b")).toBe(1);
    expect(viewerIndexOf(queue, "missing:media")).toBe(-1);
    expect(viewerIndexOf(null, "b:media-b")).toBe(-1);
  });

  it("moves to the adjacent item and stops at both ends (no wrap)", () => {
    expect(adjacentViewerIndex(3, 1, "next")).toBe(2);
    expect(adjacentViewerIndex(3, 1, "previous")).toBe(0);
    expect(adjacentViewerIndex(3, 0, "previous")).toBeNull();
    expect(adjacentViewerIndex(3, 2, "next")).toBeNull();
    expect(adjacentViewerIndex(1, 0, "next")).toBeNull();
    expect(adjacentViewerIndex(3, -1, "next")).toBeNull();
    expect(adjacentViewerIndex(0, 0, "next")).toBeNull();
  });
});

describe("viewer swipe thresholds", () => {
  it("commits past the distance threshold in the drag direction", () => {
    expect(
      viewerSwipeDirection(-VIEWER_SWIPE_COMMIT_DISTANCE, 0),
    ).toBe("next");
    expect(
      viewerSwipeDirection(VIEWER_SWIPE_COMMIT_DISTANCE, 0),
    ).toBe("previous");
    expect(
      viewerSwipeDirection(-(VIEWER_SWIPE_COMMIT_DISTANCE - 1), 0),
    ).toBeNull();
  });

  it("commits a fast same-direction flick once it travelled the slop", () => {
    expect(
      viewerSwipeDirection(
        -VIEWER_SWIPE_FLICK_MIN_DISTANCE,
        -VIEWER_SWIPE_COMMIT_VELOCITY,
      ),
    ).toBe("next");
    expect(
      viewerSwipeDirection(
        VIEWER_SWIPE_FLICK_MIN_DISTANCE - 1,
        -VIEWER_SWIPE_COMMIT_VELOCITY,
      ),
    ).toBeNull();
    // Contradictory velocity is not a flick in either direction.
    expect(
      viewerSwipeDirection(-VIEWER_SWIPE_FLICK_MIN_DISTANCE, 900),
    ).toBeNull();
    expect(
      viewerSwipeDirection(-20, VIEWER_SWIPE_COMMIT_VELOCITY - 1),
    ).toBeNull();
  });

  it("returns no swipe target at the first / last item", () => {
    expect(
      viewerSwipeTarget(3, 0, { translationX: 80, velocityX: 0 }),
    ).toBeNull();
    expect(
      viewerSwipeTarget(3, 2, { translationX: -80, velocityX: 0 }),
    ).toBeNull();
    expect(
      viewerSwipeTarget(3, 0, { translationX: -80, velocityX: 0 }),
    ).toBe("next");
    expect(
      viewerSwipeTarget(3, 2, { translationX: 80, velocityX: 0 }),
    ).toBe("previous");
  });

  it("tracks 1:1 with a neighbour and rubber-bands at the ends", () => {
    expect(viewerSwipeOffset(-120, true, 400)).toBe(-120);
    expect(viewerSwipeOffset(-900, true, 400)).toBe(-400);
    expect(viewerSwipeOffset(120, false, 400)).toBe(
      Math.min(VIEWER_SWIPE_RUBBER_LIMIT, 120 * 0.12),
    );
    expect(viewerSwipeOffset(900, false, 400)).toBe(
      VIEWER_SWIPE_RUBBER_LIMIT,
    );
  });
});
