/**
 * Source adapters for the experimental multi-platform feed.
 *
 * Instagram reuses the existing read-only feed/reels endpoints and the pure
 * normalizer in `experimental-feed.ts`. TikTok is a deliberate stub until its
 * source phase: it reports unavailable and yields an empty page. The first
 * page goes through the JSON cache (15 min fresh, stale-while-revalidate).
 */

import {
  feedCacheKey,
  getFeedCacheGeneration,
  readFeedCacheEntry,
  writeFeedCacheEntry,
  type FeedCacheStore,
} from "./feed-cache";
import {
  feedPostsFromInstagramPage,
  feedPostsFromInstagramReelsPage,
  type FeedPage,
  type FeedPlatform,
} from "./experimental-feed";
import type { TranslationKey } from "./i18n/locales";
import type { InstagramFeedPage, InstagramReelsPage } from "./types";

export type InstagramFeedKind = "feed" | "reels";

export const TIKTOK_COMING_SOON =
  "TikTok feed is coming soon — Instagram works today.";
export const TIKTOK_COMING_SOON_KEY =
  "experimental.mixed.tiktokSoon" as const;

export interface FeedSource {
  platform: FeedPlatform;
  /** False when this source is not implemented yet. */
  available: boolean;
  /** Localized key for the unavailable state; preferred by the UI. */
  unavailableMessageKey?: TranslationKey;
  /** Honest sentence for the unavailable state, when any. */
  unavailableMessage?: string;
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

/** P3 will fill this in; until then selecting it is an honest no-op. */
export function createTikTokFeedSource(): FeedSource {
  return {
    platform: "tiktok",
    available: false,
    unavailableMessageKey: TIKTOK_COMING_SOON_KEY,
    unavailableMessage: TIKTOK_COMING_SOON,
    kind: "feed",
    async fetchPage() {
      return { items: [], nextCursor: null };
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
  },
): FeedSource {
  if (platform === "tiktok") return createTikTokFeedSource();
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
  const key = feedCacheKey(source.platform, accountId ?? "none", kind);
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
