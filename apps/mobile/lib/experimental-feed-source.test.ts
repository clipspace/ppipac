import { describe, expect, it } from "vitest";

import {
  TIKTOK_OEMBED_CONCURRENCY,
  createInstagramFeedSource,
  createTikTokFeedSource,
  loadFeedPageWithCache,
} from "./experimental-feed-source";
import {
  FEED_CACHE_TTL_MS,
  clearFeedCache,
  feedCacheKey,
  readFeedCacheEntry,
  type FeedCacheStore,
} from "./feed-cache";
import type { InstagramFeedPage, TikTokOEmbedResponse } from "./types";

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

  it("keeps an empty curated TikTok list as an honest empty state", async () => {
    let calls = 0;
    const source = createTikTokFeedSource({
      urls: [],
      fetchOEmbed: async () => {
        calls += 1;
        throw new Error("must not fetch");
      },
    });
    expect(source.platform).toBe("tiktok");
    expect(source.available).toBe(true);
    expect(source.emptyMessageKey).toBe("experimental.mixed.tiktokEmptyBody");
    expect(source.unavailableMessageKey).toBeUndefined();
    expect(await source.fetchPage(null)).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(calls).toBe(0);
  });

  it("resolves curated TikTok URLs with bounded concurrency and dedupes", async () => {
    const urls = [
      "https://www.tiktok.com/@alice/video/1000000000001/",
      "https://www.tiktok.com/@alice/video/1000000000001",
      "not a url",
      "https://evil.example/@alice/video/1",
      "https://vm.tiktok.com/ZM8abc123/",
      "https://www.tiktok.com/@bob/video/1000000000002?is_from=1",
    ];
    let active = 0;
    let maxActive = 0;
    const calls: string[] = [];
    const source = createTikTokFeedSource({
      urls,
      concurrency: TIKTOK_OEMBED_CONCURRENCY,
      fetchOEmbed: async (url) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        calls.push(url);
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
        active -= 1;
        const id = url.includes("ZM8abc123")
          ? "1000000000001"
          : url.includes("bob")
            ? "1000000000002"
            : "1000000000001";
        const author = url.includes("bob") ? "bob" : "alice";
        const canonicalUrl = url.includes("ZM8abc123")
          ? "https://www.tiktok.com/@alice/video/1000000000001"
          : url;
        const response: TikTokOEmbedResponse = {
          status: "ok",
          url: canonicalUrl,
          title: `title ${id}`,
          author_name: author === "bob" ? "Bob" : "Alice",
          author_url: `https://www.tiktok.com/@${author}`,
          thumbnail_url: `https://p16.tiktokcdn.example/${id}.jpg`,
          width: 720,
          height: 1280,
        };
        return response;
      },
    });
    expect(source.available).toBe(true);
    expect(source.cacheScope).toContain("curated");
    const page = await source.fetchPage(null);
    expect(page.nextCursor).toBeNull();
    expect(page.errors).toBeUndefined();
    expect(calls).toHaveLength(3);
    expect(maxActive).toBeLessThanOrEqual(TIKTOK_OEMBED_CONCURRENCY);
    expect(maxActive).toBeGreaterThan(1);
    expect(page.items.map((post) => post.id)).toEqual([
      "tiktok:1000000000001",
      "tiktok:1000000000002",
    ]);
    const first = page.items[0]!;
    expect(first.platform).toBe("tiktok");
    expect(first.author).toEqual({
      id: "alice",
      username: "alice",
      displayName: "Alice",
      avatarUrl: null,
      url: "https://www.tiktok.com/@alice",
    });
    expect(first.caption).toBe("title 1000000000001");
    expect(first.media).toEqual([
      {
        id: "1000000000001-poster",
        kind: "photo",
        url: "https://p16.tiktokcdn.example/1000000000001.jpg",
        videoUrl: null,
        width: 720,
        height: 1280,
        durationMs: null,
      },
    ]);
    expect(first.permalink).toBe(
      "https://www.tiktok.com/@alice/video/1000000000001",
    );
    expect(first.sourceRef).toBe("1000000000001");
    expect(first.likeCount).toBeUndefined();
  });

  it("swallows individual TikTok failures and reports a partial error count", async () => {
    const urls = [
      "https://www.tiktok.com/@a/video/1001",
      "https://www.tiktok.com/@b/video/1002",
      "https://www.tiktok.com/@c/video/1003",
    ];
    const source = createTikTokFeedSource({
      urls,
      fetchOEmbed: async (url, options) => {
        if (url.includes("/1002")) throw new Error("bridge_unavailable");
        if (url.includes("/1003")) {
          // Missing/insecure poster still yields a text/link post.
          return {
            status: "ok",
            url,
            title: "no poster",
            author_name: "Carol",
            thumbnail_url: "http://insecure.example/p.jpg",
          };
        }
        return {
          status: "ok",
          url,
          title: "ok",
          author_name: "Ada",
          thumbnail_url: "https://cdn.example/a.jpg",
        };
      },
    });
    const page = await source.fetchPage(null);
    expect(page.errors).toBe(1);
    expect(page.items.map((post) => post.id)).toEqual([
      "tiktok:1001",
      "tiktok:1003",
    ]);
    expect(page.items[1]?.media).toEqual([]);
    expect(page.items[1]?.author.username).toBe("c");
    expect(page.items[1]?.author.displayName).toBe("Carol");
  });

  it("times out one slow TikTok link without failing the page", async () => {
    const source = createTikTokFeedSource({
      urls: [
        "https://www.tiktok.com/@a/video/2001",
        "https://www.tiktok.com/@b/video/2002",
      ],
      timeoutMs: 15,
      fetchOEmbed: (url, options) => {
        if (url.includes("/2002")) {
          return new Promise<TikTokOEmbedResponse>((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          });
        }
        return Promise.resolve({
          status: "ok",
          url,
          title: "fast",
          thumbnail_url: "https://cdn.example/2001.jpg",
        });
      },
    });
    const page = await source.fetchPage(null);
    expect(page.errors).toBe(1);
    expect(page.items.map((post) => post.id)).toEqual(["tiktok:2001"]);
  });

  it("caches curated TikTok posts and invalidates when the URL list changes", async () => {
    const store = memoryStore();
    const now = 20_000_000;
    let calls = 0;
    const fetchOEmbed = async (url: string): Promise<TikTokOEmbedResponse> => {
      calls += 1;
      return {
        status: "ok",
        url,
        title: `post ${calls}`,
        thumbnail_url: "https://cdn.example/p.jpg",
      };
    };
    const urlA = "https://www.tiktok.com/@a/video/3001";
    const urlB = "https://www.tiktok.com/@b/video/3002";
    const sourceA = createTikTokFeedSource({ urls: [urlA], fetchOEmbed });
    const first = await loadFeedPageWithCache({
      source: sourceA,
      accountId: "acc-1",
      nowMs: now,
      store,
    });
    expect(first.origin).toBe("network");
    expect(calls).toBe(1);
    expect(first.page.items[0]?.id).toBe("tiktok:3001");

    const second = await loadFeedPageWithCache({
      source: createTikTokFeedSource({ urls: [urlA], fetchOEmbed }),
      accountId: "acc-1",
      nowMs: now + 1000,
      store,
    });
    expect(second.origin).toBe("cache-fresh");
    expect(calls).toBe(1);
    const scopeA = createTikTokFeedSource({ urls: [urlA] }).cacheScope ?? "";
    expect(
      (
        await readFeedCacheEntry(
          feedCacheKey("tiktok", `acc-1:${scopeA}`, "feed"),
          {
            store,
            nowMs: now + 1000,
          },
        )
      ).entry?.items[0]?.id,
    ).toBe("tiktok:3001");

    const sourceB = createTikTokFeedSource({ urls: [urlB], fetchOEmbed });
    const changed = await loadFeedPageWithCache({
      source: sourceB,
      accountId: "acc-1",
      nowMs: now + 2000,
      store,
    });
    expect(changed.origin).toBe("network");
    expect(calls).toBe(2);
    expect(changed.page.items[0]?.id).toBe("tiktok:3002");

    await clearFeedCache(store);
    const afterClear = await loadFeedPageWithCache({
      source: createTikTokFeedSource({ urls: [urlB], fetchOEmbed }),
      accountId: "acc-1",
      nowMs: now + 3000,
      store,
    });
    expect(afterClear.origin).toBe("network");
    expect(calls).toBe(3);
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
