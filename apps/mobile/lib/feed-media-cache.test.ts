import { describe, expect, it } from "vitest";

import type { FeedPost, FeedPostMedia } from "./experimental-feed";
import {
  FEED_MEDIA_CACHE_MAX_AGE_MS,
  FEED_SAVE_MAX_ITEMS,
  feedDownloadAllowed,
  feedMediaCacheFileName,
  feedMediaCacheKey,
  feedMediaDownloadUrl,
  feedMediaFileExtension,
  feedMediaMimeType,
  parseFeedMediaIndex,
  selectFeedMediaEvictions,
  selectFeedSaveTargets,
  serializeFeedMediaIndex,
  shouldCacheFeedMedia,
  summarizeFeedSaveOutcomes,
  type FeedMediaCacheEntry,
} from "./feed-media-cache";

const feedMediaFileNameWithMime = (
  uri: string,
  kind: "photo" | "video",
  mimeType: string,
) => feedMediaCacheFileName(uri, kind, mimeType);

function media(
  id: string,
  kind: FeedPostMedia["kind"],
  url: string | null,
  videoUrl: string | null = null,
): FeedPostMedia {
  return {
    id,
    kind,
    url,
    videoUrl,
    width: 100,
    height: 100,
    durationMs: null,
  };
}

function entry(
  key: string,
  overrides: Partial<FeedMediaCacheEntry> = {},
): FeedMediaCacheEntry {
  return {
    key,
    url: `https://cdn.example/${key}.jpg`,
    fileUri: `file:///cache/ppipac-feed/${key}.jpg`,
    kind: "photo",
    sizeBytes: 10,
    lastAccessMs: 1000,
    ...overrides,
  };
}

describe("feed download policy", () => {
  it("allows automatic downloads only on the selected connections", () => {
    expect(feedDownloadAllowed("off", "wifi")).toBe(false);
    expect(feedDownloadAllowed("wifi", "wifi")).toBe(true);
    expect(feedDownloadAllowed("wifi", "ethernet")).toBe(true);
    expect(feedDownloadAllowed("wifi", "cellular")).toBe(false);
    expect(feedDownloadAllowed("wifi", "unknown")).toBe(false);
    expect(feedDownloadAllowed("wifi", "offline")).toBe(false);
    expect(feedDownloadAllowed("always", "cellular")).toBe(true);
    expect(feedDownloadAllowed("always", "wifi")).toBe(true);
    expect(feedDownloadAllowed("always", "offline")).toBe(false);
  });

  it("only caches visible cards unless it is an explicit manual download", () => {
    expect(
      shouldCacheFeedMedia({
        policy: "wifi",
        network: "wifi",
        kind: "photo",
        visible: true,
      }),
    ).toBe(true);
    expect(
      shouldCacheFeedMedia({
        policy: "wifi",
        network: "wifi",
        kind: "video",
        visible: false,
      }),
    ).toBe(false);
    expect(
      shouldCacheFeedMedia({
        policy: "off",
        network: "cellular",
        kind: "photo",
        visible: true,
      }),
    ).toBe(false);
    expect(
      shouldCacheFeedMedia({
        policy: "off",
        network: "offline",
        kind: "photo",
        manual: true,
      }),
    ).toBe(true);
  });
});

describe("feed media cache naming", () => {
  it("infers safe extensions and defaults by kind", () => {
    expect(
      feedMediaFileExtension("https://cdn.example/a/b.JPEG?x=1", "photo"),
    ).toBe("jpg");
    expect(feedMediaFileExtension("https://cdn.example/clip.mp4?x=1", "video")).toBe(
      "mp4",
    );
    expect(feedMediaFileExtension("https://cdn.example/no-ext", "video")).toBe(
      "mp4",
    );
    expect(feedMediaFileExtension("https://cdn.example/no-ext", "photo")).toBe(
      "jpg",
    );
    expect(feedMediaFileExtension("https://cdn.example/a.exe", "photo")).toBe(
      "jpg",
    );
  });

  it("builds deterministic keys and file names", () => {
    const url = "https://cdn.example/a.jpg";
    expect(feedMediaCacheKey(url)).toBe(feedMediaCacheKey(url));
    expect(feedMediaCacheKey(url)).not.toBe(
      feedMediaCacheKey("https://cdn.example/b.jpg"),
    );
    expect(feedMediaCacheFileName(url, "photo")).toMatch(
      /^feed-photo-[0-9a-f]{16}-\d+\.jpg$/,
    );
    expect(feedMediaCacheFileName("https://cdn.example/v.mp4", "video")).toMatch(
      /^feed-video-[0-9a-f]{16}-\d+\.mp4$/,
    );
    expect(feedMediaCacheKey(url, "photo")).not.toBe(
      feedMediaCacheKey(url, "video"),
    );
    expect(feedMediaMimeType("video", "https://cdn.example/v.mp4")).toBe(
      "video/mp4",
    );
    expect(feedMediaMimeType("photo", "https://cdn.example/p.webp")).toBe(
      "image/webp",
    );
  });

  it("uses response MIME over the URL path for extension and MIME", () => {
    expect(
      feedMediaFileExtension(
        "https://cdn.example/image.jpeg?token=1",
        "photo",
        "image/png; charset=binary",
      ),
    ).toBe("png");
    expect(
      feedMediaFileNameWithMime(
        "https://cdn.example/video",
        "video",
        "video/quicktime",
      ),
    ).toMatch(/\.mov$/);
    expect(
      feedMediaMimeType(
        "photo",
        "https://cdn.example/no-ext",
        "image/webp",
      ),
    ).toBe("image/webp");
    expect(
      feedMediaFileExtension("https://cdn.example/no-ext", "photo", "text/html"),
    ).toBe("jpg");
  });
});

describe("feed media cache index and LRU eviction", () => {
  it("parses and serializes only valid index entries", () => {
    const valid = entry("a", { lastAccessMs: 5000 });
    const parsed = parseFeedMediaIndex(
      JSON.stringify({
        a: valid,
        bad1: { ...valid, key: "bad1", fileUri: "" },
        bad2: { ...valid, key: "bad2", kind: "audio" },
        bad3: { ...valid, key: "bad3", sizeBytes: -4 },
      }),
    );
    expect(parsed).toEqual({ a: valid });
    expect(parseFeedMediaIndex("nope")).toEqual({});
    expect(parseFeedMediaIndex(serializeFeedMediaIndex(parsed))).toEqual(parsed);
  });

  it("evicts expired entries first, then least-recently-used by byte cap", () => {
    const now = 10 * FEED_MEDIA_CACHE_MAX_AGE_MS;
    const entries = [
      entry("expired", { lastAccessMs: now - FEED_MEDIA_CACHE_MAX_AGE_MS - 1 }),
      entry("old", { sizeBytes: 60, lastAccessMs: now - 3000 }),
      entry("mid", { sizeBytes: 60, lastAccessMs: now - 2000 }),
      entry("new", { sizeBytes: 60, lastAccessMs: now - 1000 }),
    ];
    expect(
      selectFeedMediaEvictions(entries, {
        nowMs: now,
        maxBytes: 130,
        maxFiles: 10,
      }),
    ).toEqual(["expired", "old"]);
  });

  it("evicts by file count and never deletes protected keys", () => {
    const now = Date.now();
    const entries = [
      entry("a", { lastAccessMs: now - 4000 }),
      entry("b", { lastAccessMs: now - 3000 }),
      entry("c", { lastAccessMs: now - 2000 }),
      entry("d", { lastAccessMs: now - 1000 }),
    ];
    expect(
      selectFeedMediaEvictions(entries, {
        nowMs: now,
        maxBytes: 1000,
        maxFiles: 2,
        protect: ["a"],
      }),
    ).toEqual(["b", "c"]);
  });

  it("returns nothing when entries fit", () => {
    expect(selectFeedMediaEvictions([])).toEqual([]);
    expect(
      selectFeedMediaEvictions([entry("a", { lastAccessMs: Date.now() })], {
        maxBytes: 1000,
        maxFiles: 10,
      }),
    ).toEqual([]);
  });
});

describe("feed save target selection", () => {
  it("picks photo URLs and video streams only", () => {
    expect(
      feedMediaDownloadUrl(media("p", "photo", "https://cdn.example/p.jpg")),
    ).toBe("https://cdn.example/p.jpg");
    expect(
      feedMediaDownloadUrl(
        media(
          "v",
          "video",
          "https://cdn.example/poster.jpg",
          "https://cdn.example/v.mp4",
        ),
      ),
    ).toBe("https://cdn.example/v.mp4");
    expect(
      feedMediaDownloadUrl(
        media("v2", "video", "https://cdn.example/poster.jpg"),
      ),
    ).toBeNull();
    expect(feedMediaDownloadUrl(media("x", "photo", null))).toBeNull();
  });

  it("prefers the stable server stream URL for downloads, resolving relative paths", () => {
    const proxy =
      "https://ppipac.test/api/v1/instagram/media/stream?url=cdn&token=abc";
    const video: FeedPostMedia = {
      ...media("v", "video", "https://cdn.example/poster.jpg", "https://cdn.example/v.mp4"),
      streamUrl: proxy,
    };
    expect(feedMediaDownloadUrl(video)).toBe(proxy);
    expect(
      feedMediaDownloadUrl(
        { ...video, streamUrl: "/api/v1/instagram/media/stream?url=cdn" },
        "https://ppipac.test/",
      ),
    ).toBe("https://ppipac.test/api/v1/instagram/media/stream?url=cdn");
    const targets = selectFeedSaveTargets(
      { media: [video] },
      { baseUrl: "https://ppipac.test" },
    );
    expect(targets[0]?.url).toBe(proxy);
    expect(targets[0]?.kind).toBe("video");
  });

  it("selects all carousel slides up to the cap and skips missing ones", () => {
    const post: Pick<FeedPost, "media"> = {
      media: [
        media("p1", "photo", "https://cdn.example/p1.jpg"),
        media("v1", "video", "https://cdn.example/t.jpg", "https://cdn.example/v1.mp4"),
        media("bad", "photo", null),
        media("p2", "photo", "https://cdn.example/p2.png"),
      ],
    };
    const targets = selectFeedSaveTargets(post);
    expect(targets.map((target) => target.mediaId)).toEqual(["p1", "v1", "p2"]);
    expect(targets[1]?.mimeType).toBe("video/mp4");
    expect(targets[2]?.mimeType).toBe("image/png");
    expect(selectFeedSaveTargets(post, { maxItems: 1 })).toHaveLength(1);

    const many: Pick<FeedPost, "media"> = {
      media: Array.from({ length: FEED_SAVE_MAX_ITEMS + 4 }, (_, index) =>
        media(`p${index}`, "photo", `https://cdn.example/${index}.jpg`),
      ),
    };
    expect(selectFeedSaveTargets(many)).toHaveLength(FEED_SAVE_MAX_ITEMS);
  });

  it("summarizes saved, partial, shared, denied and failed outcomes", () => {
    expect(summarizeFeedSaveOutcomes([]).status).toBe("failed");
    expect(summarizeFeedSaveOutcomes(["gallery", "gallery"]).status).toBe(
      "saved",
    );
    const denials = summarizeFeedSaveOutcomes([
      "gallery",
      "denied",
      "sheet",
    ]);
    expect(denials.status).toBe("denied");
    expect(denials.savedCount).toBe(1);
    expect(denials.deniedCount).toBe(1);

    const failures = summarizeFeedSaveOutcomes(["sheet", "failed"]);
    expect(failures.status).toBe("failed");
    expect(failures.sheetCount).toBe(1);
    expect(failures.failedCount).toBe(1);

    const mixed = summarizeFeedSaveOutcomes(["gallery", "sheet"]);
    expect(mixed.status).toBe("partial");
    expect(mixed.savedCount).toBe(1);
    expect(mixed.sharedCount).toBe(1);
    expect(summarizeFeedSaveOutcomes(["gallery", "failed"]).status).toBe(
      "failed",
    );
    expect(summarizeFeedSaveOutcomes(["sheet"]).status).toBe("shared");
    expect(summarizeFeedSaveOutcomes(["sheet"]).sheetCount).toBe(1);
    expect(summarizeFeedSaveOutcomes(["opened"]).openedCount).toBe(1);
    expect(summarizeFeedSaveOutcomes(["denied", "denied"]).status).toBe(
      "denied",
    );
    expect(summarizeFeedSaveOutcomes(["failed"]).status).toBe("failed");
  });
});
