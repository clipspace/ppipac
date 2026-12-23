/**
 * Source adapters for the experimental multi-platform feed.
 *
 * Instagram reuses the existing read-only feed/reels endpoints and the pure
 * normalizer in `experimental-feed.ts`. TikTok resolves the device-local list
 * of curated video links through the server's oEmbed proxy (bounded
 * concurrency, per-link timeout/error swallowed with a partial error count).
 * The first page goes through the JSON cache (15 min fresh,
 * stale-while-revalidate), keyed by platform/account/source scope; TikTok's
 * scope includes the curated URL set so changing links invalidates it.
 */

import {
  feedCacheKey,
  getFeedCacheGeneration,
  readFeedCacheEntry,
  writeFeedCacheEntry,
  type FeedCacheStore,
} from "./feed-cache";
import {
  feedPostKey,
  feedPostsFromInstagramPage,
  feedPostsFromInstagramReelsPage,
  type FeedPage,
  type FeedPlatform,
  type FeedPost,
} from "./experimental-feed";
import type { TranslationKey } from "./i18n/locales";
import {
  feedPostFromTikTokOEmbed,
  normalizeTikTokUrlList,
  tiktokFeedCacheScope,
} from "./tiktok-feed";
import type {
  InstagramFeedPage,
  InstagramReelsPage,
  TikTokOEmbedResponse,
} from "./types";

export type InstagramFeedKind = "feed" | "reels";

/** At most this many oEmbed lookups run at once (keeps the server polite). */
export const TIKTOK_OEMBED_CONCURRENCY = 2;
/** Per-link timeout; a slow link fails alone instead of blocking the page. */
export const TIKTOK_OEMBED_TIMEOUT_MS = 8_000;

export interface FeedSource {
  platform: FeedPlatform;
  /** False when this source cannot currently load (for example no account). */
  available: boolean;
  /** Localized key for the unavailable state; preferred by the UI. */
  unavailableMessageKey?: TranslationKey;
  /** Honest sentence for the unavailable state, when any. */
  unavailableMessage?: string;
  /** Localized hint when the source is available but has nothing configured. */
  emptyMessageKey?: TranslationKey;
  emptyMessage?: string;
  /**
   * Extra cache scope (for example the curated TikTok URL set). Combined into
   * the feed cache key so changing the list invalidates cached posts.
   */
  cacheScope?: string;
  kind: InstagramFeedKind;
  fetchPage(cursor: string | null, signal?: AbortSignal): Promise<FeedPage>;
}

export type InstagramFeedFetcher = (
  accountId: string,
  cursor?: string | null,
  signal?: AbortSignal,
) => Promise<InstagramFeedPage>;

export type InstagramReelsFetcher = (
  accountId: string,
  cursor?: string | null,
  signal?: AbortSignal,
) => Promise<InstagramReelsPage>;

async function defaultInstagramFeed(
  accountId: string,
  cursor?: string | null,
  signal?: AbortSignal,
): Promise<InstagramFeedPage> {
  const { api } = await import("./api");
  return api.instagramFeed(accountId, cursor, signal);
}

async function defaultInstagramReels(
  accountId: string,
  cursor?: string | null,
  signal?: AbortSignal,
): Promise<InstagramReelsPage> {
  const { api } = await import("./api");
  return api.instagramReels(accountId, cursor, signal);
}

export function createInstagramFeedSource(options: {
  accountId: string;
  kind?: InstagramFeedKind;
  fetchFeed?: InstagramFeedFetcher;
  fetchReels?: InstagramReelsFetcher;
}): FeedSource {
  const kind: InstagramFeedKind = options.kind ?? "feed";
  const fetchFeed = options.fetchFeed ?? defaultInstagramFeed;
  const fetchReels = options.fetchReels ?? defaultInstagramReels;
  return {
    platform: "instagram",
    available: Boolean(options.accountId),
    unavailableMessageKey: options.accountId
      ? undefined
      : "settings.experimental.feedNoAccountCopy",
    unavailableMessage: options.accountId
      ? undefined
      : "Instagram account is not linked.",
    kind,
    async fetchPage(cursor, signal) {
      if (!options.accountId) return { items: [], nextCursor: null };
      if (kind === "reels") {
        const page = await fetchReels(options.accountId, cursor, signal);
        return {
          items: feedPostsFromInstagramReelsPage(page),
          nextCursor: page.next_cursor,
        };
      }
      const page = await fetchFeed(options.accountId, cursor, signal);
      return {
        items: feedPostsFromInstagramPage(page),
        nextCursor: page.next_cursor,
      };
    },
  };
}

export type TikTokOEmbedFetcher = (
  url: string,
  options?: { signal?: AbortSignal },
) => Promise<TikTokOEmbedResponse>;

async function defaultTikTokOEmbed(
  url: string,
  options?: { signal?: AbortSignal },
): Promise<TikTokOEmbedResponse> {
  const { api } = await import("./api");
  return api.tiktokOembed(url, options);
}

async function fetchTikTokPost(
  url: string,
  fetchOEmbed: TikTokOEmbedFetcher,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<FeedPost | null> {
  if (parentSignal?.aborted) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onAbort = () => controller.abort();
  if (parentSignal) {
    parentSignal.addEventListener("abort", onAbort, { once: true });
  }
  if (timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  try {
    const response = await fetchOEmbed(url, { signal: controller.signal });
    return feedPostFromTikTokOEmbed(response, url);
  } catch {
    // Individual link failures are swallowed and counted by the caller.
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Resolve a curated TikTok URL list with bounded concurrency. Order follows
 * the curated list; individual failures are swallowed and returned as a
 * partial error count. Duplicate resolved posts are collapsed by feed key.
 */
export async function fetchTikTokFeedPosts(options: {
  urls: readonly string[];
  fetchOEmbed: TikTokOEmbedFetcher;
  signal?: AbortSignal;
  concurrency?: number;
  timeoutMs?: number;
}): Promise<{ items: FeedPost[]; errors: number }> {
  const urls = normalizeTikTokUrlList(options.urls);
  const concurrency =
    Number.isFinite(options.concurrency) && (options.concurrency ?? 0) > 0
      ? Math.floor(options.concurrency as number)
      : TIKTOK_OEMBED_CONCURRENCY;
  const timeoutMs =
    options.timeoutMs ?? TIKTOK_OEMBED_TIMEOUT_MS;
  if (options.signal?.aborted || urls.length === 0) {
    return { items: [], errors: 0 };
  }
  const results: Array<FeedPost | null> = new Array(urls.length).fill(null);
  let nextIndex = 0;
  let errors = 0;

  const worker = async () => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= urls.length) return;
      const url = urls[index];
      if (!url) continue;
      const post = await fetchTikTokPost(
        url,
        options.fetchOEmbed,
        options.signal,
        timeoutMs,
      );
      results[index] = post;
      if (!post) errors += 1;
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, urls.length) }, () => worker()),
  );

  const items: FeedPost[] = [];
  const seen = new Set<string>();
  for (const post of results) {
    if (!post) continue;
    const key = feedPostKey(post);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(post);
  }
  return { items, errors };
}

export function createTikTokFeedSource(options: {
  urls?: readonly string[];
  fetchOEmbed?: TikTokOEmbedFetcher;
  concurrency?: number;
  timeoutMs?: number;
} = {}): FeedSource {
  const urls = normalizeTikTokUrlList(options.urls ?? []);
  const fetchOEmbed = options.fetchOEmbed ?? defaultTikTokOEmbed;
  const concurrency = options.concurrency ?? TIKTOK_OEMBED_CONCURRENCY;
  const timeoutMs = options.timeoutMs ?? TIKTOK_OEMBED_TIMEOUT_MS;
  const cacheScope = tiktokFeedCacheScope(urls);
  const empty = urls.length === 0;
  return {
    platform: "tiktok",
    available: true,
    emptyMessageKey: empty ? "experimental.mixed.tiktokEmptyBody" : undefined,
    emptyMessage: empty
      ? "Add curated TikTok video links in Settings → Experimental to see them here."
      : undefined,
    cacheScope,
    kind: "feed",
    async fetchPage(cursor, signal) {
      if (cursor !== null) return { items: [], nextCursor: null };
      if (empty || signal?.aborted) return { items: [], nextCursor: null };
      const result = await fetchTikTokFeedPosts({
        urls,
        fetchOEmbed,
        signal,
        concurrency,
        timeoutMs,
      });
      const page: FeedPage = {
        items: result.items,
        nextCursor: null,
      };
      if (result.errors > 0) page.errors = result.errors;
      return page;
    },
  };
}

export function createFeedSourceForPlatform(
  platform: FeedPlatform,
  options: {
    accountId: string | null;
    kind?: InstagramFeedKind;
    fetchFeed?: InstagramFeedFetcher;
    fetchReels?: InstagramReelsFetcher;
    tiktokUrls?: readonly string[];
    fetchTikTokOEmbed?: TikTokOEmbedFetcher;
    tiktokConcurrency?: number;
    tiktokTimeoutMs?: number;
  },
): FeedSource {
  if (platform === "tiktok") {
    return createTikTokFeedSource({
      urls: options.tiktokUrls,
      fetchOEmbed: options.fetchTikTokOEmbed,
      concurrency: options.tiktokConcurrency,
      timeoutMs: options.tiktokTimeoutMs,
    });
  }
  return createInstagramFeedSource({
    accountId: options.accountId ?? "",
    kind: options.kind ?? "feed",
    fetchFeed: options.fetchFeed,
    fetchReels: options.fetchReels,
  });
}

export interface CachedFeedPageResult {
  page: FeedPage;
  origin: "cache-fresh" | "cache-stale" | "network";
  /**
   * Present for a stale cache hit: resolves with the refreshed page (and
   * updates the cache) or null when the background refresh failed.
   */
  revalidate?: Promise<FeedPage | null>;
}

/**
 * Read the first page through the 15-minute cache. Fresh entries return
 * immediately; stale entries return immediately plus a background refresh;
 * a miss (or forced pull-to-refresh) waits for the network.
 */
export async function loadFeedPageWithCache(options: {
  source: FeedSource;
  accountId: string | null;
  cursor?: string | null;
  forceRefresh?: boolean;
  kind?: string;
  nowMs?: number;
  /** Injectable clock; production resolves Date.now() after each network fetch. */
  clock?: () => number;
  ttlMs?: number;
  store?: FeedCacheStore;
  signal?: AbortSignal;
}): Promise<CachedFeedPageResult> {
  const { source, accountId, signal } = options;
  const kind = options.kind ?? source.kind;
  const cursor = options.cursor ?? null;
  if (cursor !== null) {
    const page = await source.fetchPage(cursor, signal);
    return { page, origin: "network" };
  }
  if (!source.available) {
    const page = await source.fetchPage(null, signal);
    return { page, origin: "network" };
  }
  const cacheAccount = source.cacheScope
    ? `${accountId ?? "none"}:${source.cacheScope}`
    : accountId ?? "none";
  const key = feedCacheKey(source.platform, cacheAccount, kind);
  const resolveNow = () =>
    options.clock ? options.clock() : options.nowMs ?? Date.now();
  const nowMs = options.nowMs ?? resolveNow();
  const generation = getFeedCacheGeneration();

  const write = (
    page: FeedPage,
    extra: { expectedFetchedAt?: number | null } = {},
  ) =>
    writeFeedCacheEntry(
      {
        key,
        platform: source.platform,
        accountId: accountId ?? "",
        kind,
        items: page.items,
        nextCursor: page.nextCursor,
        fetchedAt: resolveNow(),
      },
      {
        store: options.store,
        generation,
        expectedFetchedAt: extra.expectedFetchedAt,
      },
    );

  if (!options.forceRefresh) {
    const cached = await readFeedCacheEntry(key, {
      nowMs,
      ttlMs: options.ttlMs,
      store: options.store,
    });
    if (cached.entry) {
      const page: FeedPage = {
        items: cached.entry.items,
        nextCursor: cached.entry.nextCursor,
      };
      if (cached.status === "fresh") {
        return { page, origin: "cache-fresh" };
      }
      const cachedFetchedAt = cached.entry.fetchedAt;
      const revalidate = (async (): Promise<FeedPage | null> => {
        try {
          const fresh = await source.fetchPage(null, signal);
          const wrote = await write(fresh, {
            expectedFetchedAt: cachedFetchedAt,
          });
          // If a newer pull or clear won while we were fetching, do not hand
          // stale data back to the UI either.
          return wrote ? fresh : null;
        } catch {
          return null;
        }
      })();
      return { page, origin: "cache-stale", revalidate };
    }
  }

  const page = await source.fetchPage(null, signal);
  await write(page);
  return { page, origin: "network" };
}
