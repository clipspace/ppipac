import { describe, expect, it } from "vitest";

import type { FeedPost } from "./experimental-feed";
import {
  FEED_CACHE_STORAGE_KEY,
  FEED_HIDDEN_KEY,
  FEED_IMPRESSIONS_KEY,
  FEED_LIKES_KEY,
  FEED_SEEN_KEY,
  FEED_CACHE_TTL_MS,
  clearFeedCache,
  feedCacheKey,
  feedHiddenStorageKey,
  getFeedCacheGeneration,
  isFeedCacheFresh,
  mergeFeedKeys,
  parseFeedCacheMap,
  putFeedCacheEntry,
  readFeedCacheEntry,
  readFeedFeedbackState,
  readFeedHidden,
  readFeedLikes,
  registerFeedCacheClearHook,
  selectFeedCacheEntry,
  subscribeFeedCacheCleared,
  writeFeedCacheEntry,
  writeFeedFeedbackState,
  writeFeedHidden,
  writeFeedLikes,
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

  it("serializes concurrent writes so neither platform/kind entry is lost", async () => {
    const data = new Map<string, string>();
    let active = 0;
    let maxActive = 0;
    const store: FeedCacheStore = {
      async getItem(key) {
        await Promise.resolve();
        return data.get(key) ?? null;
      },
      async setItem(key, value) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        data.set(key, value);
        active -= 1;
      },
      async removeItem(key) {
        data.delete(key);
      },
    };
    const feedEntry = entry({
      items: [post("feed-a")],
      fetchedAt: 100,
    });
    const reelsEntry = entry({
      key: feedCacheKey("instagram", "acc-1", "reels"),
      kind: "reels",
      items: [post("reels-b")],
      fetchedAt: 101,
    });
    const tiktokEntry = entry({
      key: feedCacheKey("tiktok", "none", "feed"),
      platform: "tiktok",
      accountId: "none",
      items: [post("tiktok-c")],
      fetchedAt: 102,
    });
    await Promise.all([
      writeFeedCacheEntry(feedEntry, { store }),
      writeFeedCacheEntry(reelsEntry, { store }),
      writeFeedCacheEntry(tiktokEntry, { store }),
    ]);
    expect(maxActive).toBe(1);
    const map = parseFeedCacheMap(data.get(FEED_CACHE_STORAGE_KEY) ?? null);
    expect(Object.keys(map).sort()).toEqual(
      [feedEntry.key, reelsEntry.key, tiktokEntry.key].sort(),
    );
    expect(map[feedEntry.key]?.items[0]?.id).toBe("feed-a");
    expect(map[reelsEntry.key]?.items[0]?.id).toBe("reels-b");
    expect(map[tiktokEntry.key]?.items[0]?.id).toBe("tiktok-c");
  });

  it("does not let an older or stale-CAS write overwrite a newer entry", async () => {
    const store = memoryStore();
    const newer = entry({
      fetchedAt: 2000,
      items: [post("newer")],
    });
    expect(await writeFeedCacheEntry(newer, { store })).toBe(true);
    const older = entry({ fetchedAt: 1000, items: [post("older")] });
    expect(await writeFeedCacheEntry(older, { store })).toBe(false);
    const stale = entry({
      fetchedAt: 3000,
      items: [post("stale-revalidation")],
    });
    expect(
      await writeFeedCacheEntry(stale, {
        store,
        expectedFetchedAt: 1000,
      }),
    ).toBe(false);
    const hit = await readFeedCacheEntry(newer.key, { store, nowMs: 2001 });
    expect(hit.entry?.items[0]?.id).toBe("newer");
    expect(hit.entry?.fetchedAt).toBe(2000);
  });

  it("bumps the clear generation, notifies listeners and rejects old writes", async () => {
    const store = memoryStore();
    await writeFeedCacheEntry(entry(), { store });
    await writeFeedFeedbackState(
      { seen: ["a"], impressions: ["a"] },
      store,
    );
    const generation = getFeedCacheGeneration();
    let notified = 0;
    const unsubscribe = subscribeFeedCacheCleared(() => {
      notified += 1;
    });
    await clearFeedCache(store);
    unsubscribe();
    expect(getFeedCacheGeneration()).toBe(generation + 1);
    expect(notified).toBe(1);
    expect(store.data.size).toBe(0);
    expect(
      await writeFeedCacheEntry(entry({ items: [post("stale")] }), {
        store,
        generation,
      }),
    ).toBe(false);
    expect(
      await writeFeedFeedbackState({ seen: ["old"], impressions: [] }, store, {
        generation,
      }),
    ).toBe(false);
    expect(store.data.size).toBe(0);
  });

  it("persists like overrides and clears them with the cache", async () => {
    const store = memoryStore();
    const map = {
      "instagram:p1": { liked: true, likeCount: 4, updatedAt: 10 },
    };
    expect(await writeFeedLikes(map, store)).toBe(true);
    expect(store.data.has(FEED_LIKES_KEY)).toBe(true);
    expect(await readFeedLikes(store)).toEqual(map);

    const generation = getFeedCacheGeneration();
    await clearFeedCache(store);
    expect(store.data.has(FEED_LIKES_KEY)).toBe(false);
    expect(await readFeedLikes(store)).toEqual({});
    expect(
      await writeFeedLikes(map, store, { generation }),
    ).toBe(false);
  });

  it("persists account/platform-scoped hidden keys, bounds them and clears them", async () => {
    const store = memoryStore();
    const keys = [
      feedHiddenStorageKey("acc-1", "instagram:p1"),
      feedHiddenStorageKey("acc-1", "tiktok:9001"),
      feedHiddenStorageKey("acc-2", "instagram:p2"),
    ];
    expect(keys[0]).toBe("acc-1:instagram:p1");
    expect(feedHiddenStorageKey(null, "instagram:p1")).toBe(
      "none:instagram:p1",
    );
    expect(await writeFeedHidden(keys, store)).toBe(true);
    expect(store.data.has(FEED_HIDDEN_KEY)).toBe(true);
    expect(await readFeedHidden(store)).toEqual(keys);

    const capped = await writeFeedHidden(
      Array.from({ length: 5 }, (_, index) => `acc-1:instagram:p${index}`),
      store,
    );
    expect(capped).toBe(true);
    const readBack = await readFeedHidden(store);
    expect(readBack.length).toBeLessThanOrEqual(1000);
    expect(readBack.at(-1)).toBe("acc-1:instagram:p4");

    // Default scope combines account and platform through the post key.
    expect(feedHiddenStorageKey("acc-1", "tiktok:9001")).toBe(
      "acc-1:tiktok:9001",
    );

    const generation = getFeedCacheGeneration();
    await clearFeedCache(store);
    expect(store.data.has(FEED_HIDDEN_KEY)).toBe(false);
    expect(await readFeedHidden(store)).toEqual([]);
    expect(
      await writeFeedHidden(keys, store, { generation }),
    ).toBe(false);
  });

  it("runs registered clear hooks (e.g. feed media files) when clearing", async () => {
    const store = memoryStore();
    let calls = 0;
    const unregister = registerFeedCacheClearHook(async () => {
      calls += 1;
    });
    try {
      expect(await clearFeedCache(store)).toBe(true);
      expect(calls).toBe(1);
      unregister();
      expect(await clearFeedCache(store)).toBe(true);
      expect(calls).toBe(1);
    } finally {
      unregister();
    }
  });
});
