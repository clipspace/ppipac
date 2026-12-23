import { describe, expect, it } from "vitest";

import type { FeedPost } from "./experimental-feed";
import {
  FEED_CACHE_STORAGE_KEY,
  FEED_IMPRESSIONS_KEY,
  FEED_SEEN_KEY,
  FEED_CACHE_TTL_MS,
  clearFeedCache,
  feedCacheKey,
  isFeedCacheFresh,
  mergeFeedKeys,
  parseFeedCacheMap,
  putFeedCacheEntry,
  readFeedCacheEntry,
  readFeedFeedbackState,
  selectFeedCacheEntry,
  writeFeedCacheEntry,
  writeFeedFeedbackState,
  type FeedCacheEntry,
  type FeedCacheStore,
} from "./feed-cache";

function memoryStore(): FeedCacheStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
}

function post(id: string): FeedPost {
  return {
    id,
    platform: "instagram",
    author: { id: "1", username: "ada", displayName: "Ada", avatarUrl: null },
    caption: id,
    media: [
      {
        id: `${id}-m`,
        kind: "photo",
        url: "https://cdn.example/a.jpg",
        videoUrl: null,
        width: 100,
        height: 100,
        durationMs: null,
      },
    ],
    sourceRef: id,
  };
}

function entry(overrides: Partial<FeedCacheEntry> = {}): FeedCacheEntry {
  const key = feedCacheKey("instagram", "acc-1", "feed");
  return {
    key,
    platform: "instagram",
    accountId: "acc-1",
    kind: "feed",
    items: [post("p1")],
    nextCursor: "c1",
    fetchedAt: 1_000_000,
    ...overrides,
  };
}

describe("feed cache TTL and pure helpers", () => {
  it("treats entries younger than the TTL as fresh and older as stale", () => {
    const e = entry();
    expect(FEED_CACHE_TTL_MS).toBe(15 * 60 * 1000);
    expect(isFeedCacheFresh(e, e.fetchedAt)).toBe(true);
    expect(isFeedCacheFresh(e, e.fetchedAt + FEED_CACHE_TTL_MS - 1)).toBe(true);
    expect(isFeedCacheFresh(e, e.fetchedAt + FEED_CACHE_TTL_MS)).toBe(false);
    expect(isFeedCacheFresh(e, e.fetchedAt - 1)).toBe(false);
    expect(isFeedCacheFresh(null, 0)).toBe(false);
  });

  it("selects fresh, stale and miss states", () => {
    const map = { [entry().key]: entry() };
    const fresh = selectFeedCacheEntry(map, entry().key, entry().fetchedAt + 10);
    expect(fresh.status).toBe("fresh");
    const stale = selectFeedCacheEntry(
      map,
      entry().key,
      entry().fetchedAt + FEED_CACHE_TTL_MS + 1,
    );
    expect(stale.status).toBe("stale");
    expect(selectFeedCacheEntry(map, "missing", 0).status).toBe("miss");
  });

  it("parses stored JSON defensively", () => {
    expect(parseFeedCacheMap(null)).toEqual({});
    expect(parseFeedCacheMap("{oops")).toEqual({});
    expect(parseFeedCacheMap("[]")).toEqual({});
    const map = parseFeedCacheMap(
      JSON.stringify({
        [entry().key]: entry(),
        broken: { platform: "instagram", fetchedAt: "now", items: [] },
        empty: { platform: "instagram", fetchedAt: 1, items: [], nextCursor: null },
      }),
    );
    expect(Object.keys(map)).toEqual([entry().key]);
    expect(map[entry().key]?.items[0]?.id).toBe("p1");
  });

  it("caps the map by dropping the oldest entries", () => {
    let map = {};
    for (let index = 0; index < 5; index += 1) {
      const e = entry({
        key: `k${index}`,
        fetchedAt: 100 + index,
      });
      map = putFeedCacheEntry(map, e, 3);
    }
    expect(Object.keys(map).sort()).toEqual(["k2", "k3", "k4"]);
  });

  it("merges seen keys with a cap keeping the newest", () => {
    expect(mergeFeedKeys(["a", "b"], ["b", "c"], 2)).toEqual(["b", "c"]);
    expect(mergeFeedKeys([], [" a ", "", "a"], 10)).toEqual(["a"]);
  });

  it("writes and reads cache entries through an injectable store", async () => {
    const store = memoryStore();
    await writeFeedCacheEntry(entry(), { store });
    expect(store.data.has(FEED_CACHE_STORAGE_KEY)).toBe(true);
    const hit = await readFeedCacheEntry(entry().key, {
      store,
      nowMs: entry().fetchedAt + 1000,
    });
    expect(hit.status).toBe("fresh");
    expect(hit.entry?.items[0]?.id).toBe("p1");
  });

  it("round-trips seen and impression history and clears everything", async () => {
    const store = memoryStore();
    await writeFeedFeedbackState(
      { seen: ["a", "b"], impressions: ["b"] },
      store,
    );
    await writeFeedCacheEntry(entry(), { store });
    expect(await readFeedFeedbackState(store)).toEqual({
      seen: ["a", "b"],
      impressions: ["b"],
    });
    await clearFeedCache(store);
    expect(store.data.has(FEED_CACHE_STORAGE_KEY)).toBe(false);
    expect(store.data.has(FEED_SEEN_KEY)).toBe(false);
    expect(store.data.has(FEED_IMPRESSIONS_KEY)).toBe(false);
    expect(await readFeedFeedbackState(store)).toEqual({
      seen: [],
      impressions: [],
    });
  });
});
