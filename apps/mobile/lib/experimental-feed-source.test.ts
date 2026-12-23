import { describe, expect, it } from "vitest";

import {
  TIKTOK_COMING_SOON,
  TIKTOK_COMING_SOON_KEY,
  createInstagramFeedSource,
  createTikTokFeedSource,
  loadFeedPageWithCache,
} from "./experimental-feed-source";
import {
  FEED_CACHE_TTL_MS,
  feedCacheKey,
  readFeedCacheEntry,
  type FeedCacheStore,
} from "./feed-cache";
import type { InstagramFeedPage } from "./types";

function memoryStore(): FeedCacheStore {
  const data = new Map<string, string>();
  return {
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

function feedPage(ids: string[]): InstagramFeedPage {
  return {
    items: ids.map((id) => ({
      id,
      kind: "photo" as const,
      caption: `caption ${id}`,
      author: {
        pk: "1",
        username: "ada",
        full_name: "Ada",
        avatar_url: null,
      },
      taken_at: "1700000000",
      like_count: 3,
      comment_count: 1,
      media: [
        {
          id: `${id}-m`,
          kind: "photo" as const,
          url: `https://cdn.example/${id}.jpg`,
          width: 100,
          height: 100,
          video_url: null,
          duration_ms: null,
        },
      ],
    })),
    next_cursor: ids.length > 0 ? `cursor-${ids[ids.length - 1]}` : null,
  };
}

describe("experimental feed source adapters", () => {
  it("adapts Instagram feed pages and reels pages", async () => {
    const calls: Array<string | null | undefined> = [];
    const feed = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async (_id, cursor) => {
        calls.push(cursor);
        return feedPage(["a", "b"]);
      },
    });
    expect(feed.platform).toBe("instagram");
    expect(feed.available).toBe(true);
    const page = await feed.fetchPage(null);
    expect(page.items.map((post) => post.sourceRef)).toEqual(["a", "b"]);
    expect(page.nextCursor).toBe("cursor-b");
    expect(calls).toEqual([null]);

    const reels = createInstagramFeedSource({
      accountId: "acc-1",
      kind: "reels",
      fetchReels: async () => ({
        items: [
          {
            id: "r1",
            caption: "reel",
            author: { pk: "1", username: "ada", full_name: "Ada", avatar_url: null },
            taken_at: "1700000000",
            play_count: 9,
            like_count: 2,
            video_url: "https://cdn.example/v.mp4",
            thumbnail_url: null,
            width: 100,
            height: 200,
            duration_ms: 1000,
          },
        ],
        next_cursor: null,
      }),
    });
    const reelPage = await reels.fetchPage(null);
    expect(reelPage.items[0]?.media[0]?.kind).toBe("video");
    expect(reelPage.items[0]?.viewCount).toBe(9);
  });

  it("keeps TikTok as an honest empty stub with a localized unavailable key", async () => {
    const source = createTikTokFeedSource();
    expect(source.platform).toBe("tiktok");
    expect(source.available).toBe(false);
    expect(source.unavailableMessageKey).toBe(TIKTOK_COMING_SOON_KEY);
    expect(source.unavailableMessage).toBe(TIKTOK_COMING_SOON);
    expect(await source.fetchPage(null)).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it("serves a fresh cache hit without calling the network", async () => {
    const store = memoryStore();
    const now = 10_000_000;
    let calls = 0;
    const source = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async () => {
        calls += 1;
        return feedPage(["a"]);
      },
    });
    const first = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      nowMs: now,
      store,
    });
    expect(first.origin).toBe("network");
    expect(calls).toBe(1);

    const second = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      nowMs: now + 1000,
      store,
    });
    expect(second.origin).toBe("cache-fresh");
    expect(second.page.items[0]?.id).toBe("a");
    expect(calls).toBe(1);
  });

  it("returns a stale hit immediately and revalidates in the background", async () => {
    const store = memoryStore();
    const now = 10_000_000;
    let calls = 0;
    const gate: { release?: () => void } = {};
    const source = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async () => {
        calls += 1;
        if (calls === 2) {
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
          return feedPage(["fresh"]);
        }
        return feedPage(["stale"]);
      },
    });
    await loadFeedPageWithCache({ source, accountId: "acc-1", nowMs: now, store });
    const stale = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      nowMs: now + FEED_CACHE_TTL_MS + 1,
      store,
    });
    expect(stale.origin).toBe("cache-stale");
    expect(stale.page.items[0]?.id).toBe("stale");
    expect(stale.revalidate).toBeDefined();
    expect(calls).toBe(2);
    gate.release?.();
    const refreshed = await stale.revalidate;
    expect(refreshed?.items[0]?.id).toBe("fresh");
    const cache = await readFeedCacheEntry(
      feedCacheKey("instagram", "acc-1", "feed"),
      { store, nowMs: now + FEED_CACHE_TTL_MS + 1 },
    );
    expect(cache.entry?.items[0]?.id).toBe("fresh");
    expect(cache.entry?.fetchedAt).toBe(now + FEED_CACHE_TTL_MS + 1);
  });

  it("force refresh skips the cache and writes the new page", async () => {
    const store = memoryStore();
    let calls = 0;
    const source = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async () => {
        calls += 1;
        return feedPage([`p${calls}`]);
      },
    });
    await loadFeedPageWithCache({ source, accountId: "acc-1", nowMs: 5000, store });
    const refreshed = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      nowMs: 6000,
      forceRefresh: true,
      store,
    });
    expect(refreshed.origin).toBe("network");
    expect(refreshed.page.items[0]?.id).toBe("p2");
    expect(calls).toBe(2);
  });

  it("does not cache cursor follow-up pages", async () => {
    const store = memoryStore();
    const cursors: Array<string | null> = [];
    const source = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async (_id, cursor) => {
        cursors.push(cursor ?? null);
        return feedPage(["more"]);
      },
    });
    const page = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      cursor: "cursor-a",
      store,
    });
    expect(page.origin).toBe("network");
    expect(cursors).toEqual(["cursor-a"]);
  });

  it("stamps fetchedAt after the network fetch succeeds", async () => {
    const store = memoryStore();
    let now = 1_000;
    const source = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async () => {
        now = 2_500;
        return feedPage(["fresh"]);
      },
    });
    const result = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      clock: () => now,
      store,
    });
    expect(result.origin).toBe("network");
    const hit = await readFeedCacheEntry(
      feedCacheKey("instagram", "acc-1", "feed"),
      { store, nowMs: now },
    );
    expect(hit.entry?.fetchedAt).toBe(2_500);
  });

  it("stale revalidation never overwrites a newer force refresh", async () => {
    const store = memoryStore();
    let now = 1_000_000;
    let calls = 0;
    const gate: { release?: () => void } = {};
    const source = createInstagramFeedSource({
      accountId: "acc-1",
      fetchFeed: async () => {
        calls += 1;
        if (calls === 1) return feedPage(["initial"]);
        if (calls === 2) {
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
          return feedPage(["stale-refresh"]);
        }
        return feedPage(["force-refresh"]);
      },
    });
    await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      clock: () => now,
      store,
    });
    now += FEED_CACHE_TTL_MS + 1;
    const stale = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      clock: () => now,
      store,
    });
    expect(stale.origin).toBe("cache-stale");
    now += 100;
    const forced = await loadFeedPageWithCache({
      source,
      accountId: "acc-1",
      clock: () => now,
      forceRefresh: true,
      store,
    });
    expect(forced.page.items[0]?.id).toBe("force-refresh");
    const forcedAt = now;
    now += 100;
    gate.release?.();
    const refreshed = await stale.revalidate;
    expect(refreshed).toBeNull();
    const hit = await readFeedCacheEntry(
      feedCacheKey("instagram", "acc-1", "feed"),
      { store, nowMs: now },
    );
    expect(hit.entry?.items[0]?.id).toBe("force-refresh");
    expect(hit.entry?.fetchedAt).toBe(forcedAt);
    expect(calls).toBe(3);
  });
});
