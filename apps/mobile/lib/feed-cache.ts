/**
 * JSON cache and seen/impression history for the experimental feed.
 *
 * Posts are cached per platform/account/kind in one small JSON map under a
 * device-local key. Reads are stale-while-revalidate with a 15 minute TTL and
 * all storage access is injectable so the pure TTL logic can be tested without
 * SQLite. Media files themselves are not downloaded here (a later phase).
 */

import {
  FEED_LIKES_KEY,
  parseFeedLikeMap,
  serializeFeedLikeMap,
  type FeedLikeMap,
} from "./feed-actions";
import {
  FEED_STORIES_CACHE_MAX_ENTRIES,
  FEED_STORIES_CACHE_TTL_MS,
  STORIES_CACHE_STORAGE_KEY,
  STORIES_SEEN_STORAGE_KEY,
  parseStoriesCacheMap,
  parseStoriesSeen,
  putStoriesCacheEntry,
  selectStoriesCacheEntry,
  serializeStoriesCacheMap,
  serializeStoriesSeen,
  type StoriesCacheLookup,
  type StoriesSeenMap,
} from "./instagram-stories";
import {
  normalizeStoredFeedPage,
  type FeedPage,
  type FeedPlatform,
} from "./experimental-feed";
import type { InstagramStoriesTrayItem } from "./types";

export { STORIES_CACHE_STORAGE_KEY, STORIES_SEEN_STORAGE_KEY };
export { FEED_STORIES_CACHE_TTL_MS, FEED_STORIES_CACHE_MAX_ENTRIES };

/** Fresh for 15 minutes; older entries are served stale and revalidated. */
export const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
export const FEED_CACHE_STORAGE_KEY = "ppipac.feedCache.v1";
export const FEED_SEEN_KEY = "feed.seen.v1";
export const FEED_IMPRESSIONS_KEY = "feed.impressions.v1";
export const FEED_HIDDEN_KEY = "feed.hidden.v1";
export { FEED_LIKES_KEY };
export const FEED_CACHE_MAX_ENTRIES = 24;
/** Months of watching; Reels must not repeat a clip that fell off the end. */
export const FEED_SEEN_LIMIT = 5000;
export const FEED_IMPRESSIONS_LIMIT = 2000;
export const FEED_HIDDEN_LIMIT = 1000;

/** Account- and platform-scoped storage key for a hidden ("not interested") post. */
export function feedHiddenStorageKey(
  accountId: string | null | undefined,
  postKey: string,
): string {
  const cleanPost = typeof postKey === "string" ? postKey.trim() : "";
  if (!cleanPost) return "";
  const scope = typeof accountId === "string" && accountId.trim() !== ""
    ? accountId.trim()
    : "none";
  return `${scope}:${cleanPost}`;
}

export interface FeedCacheEntry {
  key: string;
  platform: FeedPlatform;
  accountId: string;
  kind: string;
  items: FeedPage["items"];
  nextCursor: string | null;
  /** Epoch milliseconds when the page was fetched. */
  fetchedAt: number;
}

export type FeedCacheMap = Record<string, FeedCacheEntry>;

export interface FeedCacheStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Storage writes are read-modify-write on one JSON map, so every mutation is
 * queued behind the previous one. A mount clearing the cache from Settings
 * can therefore never be undone by an in-flight save from the feed screen.
 */
let feedCacheWriteQueue: Promise<void> = Promise.resolve();
let feedCacheGeneration = 0;
const feedCacheClearListeners = new Set<() => void>();
const feedCacheClearHooks = new Set<() => Promise<void> | void>();

/**
 * Register an extra on-disk cleanup (e.g. feed media cache files) that must
 * run whenever the feed cache is cleared. Kept as a hook so this pure module
 * does not import native filesystem modules in unit tests.
 */
export function registerFeedCacheClearHook(
  hook: () => Promise<void> | void,
): () => void {
  feedCacheClearHooks.add(hook);
  return () => {
    feedCacheClearHooks.delete(hook);
  };
}

function enqueueFeedCacheWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = feedCacheWriteQueue.then(task, task);
  feedCacheWriteQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Monotonic counter bumped whenever the cache/history is cleared. */
export function getFeedCacheGeneration(): number {
  return feedCacheGeneration;
}

export function isFeedCacheGenerationCurrent(generation: number): boolean {
  return generation === feedCacheGeneration;
}

export function subscribeFeedCacheCleared(listener: () => void): () => void {
  feedCacheClearListeners.add(listener);
  return () => {
    feedCacheClearListeners.delete(listener);
  };
}

async function resolveStore(store?: FeedCacheStore): Promise<FeedCacheStore> {
  if (store) return store;
  const { kv } = await import("./kv");
  return {
    getItem: (key) => kv.getItem(key),
    setItem: (key, value) => kv.setItem(key, value),
    removeItem: (key) => kv.removeItem(key),
  };
}

export function feedCacheKey(
  platform: FeedPlatform,
  accountId: string,
  kind = "feed",
): string {
  return `${platform}:${accountId || "none"}:${kind}`;
}

export function isFeedCacheFresh(
  entry: Pick<FeedCacheEntry, "fetchedAt"> | null | undefined,
  nowMs: number,
  ttlMs: number = FEED_CACHE_TTL_MS,
): boolean {
  if (!entry || !Number.isFinite(entry.fetchedAt)) return false;
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : FEED_CACHE_TTL_MS;
  const age = nowMs - entry.fetchedAt;
  return age >= 0 && age < ttl;
}

function normalizeCacheEntry(
  value: unknown,
  fallbackKey: string,
): FeedCacheEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const platform =
    record.platform === "instagram" || record.platform === "tiktok"
      ? record.platform
      : null;
  if (!platform) return null;
  const fetchedAt =
    typeof record.fetchedAt === "number" && Number.isFinite(record.fetchedAt)
      ? record.fetchedAt
      : NaN;
  if (!Number.isFinite(fetchedAt) || fetchedAt < 0) return null;
  const page = normalizeStoredFeedPage({
    items: record.items,
    nextCursor: record.nextCursor,
  });
  if (page.items.length === 0 && page.nextCursor === null) return null;
  const key =
    typeof record.key === "string" && record.key.trim() !== ""
      ? record.key.trim()
      : fallbackKey;
  return {
    key,
    platform,
    accountId:
      typeof record.accountId === "string" ? record.accountId.trim() : "",
    kind:
      typeof record.kind === "string" && record.kind.trim() !== ""
        ? record.kind.trim()
        : "feed",
    items: page.items,
    nextCursor: page.nextCursor,
    fetchedAt,
  };
}

/** Parse the stored map defensively; corrupt entries disappear per key. */
export function parseFeedCacheMap(raw: string | null | undefined): FeedCacheMap {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const map: FeedCacheMap = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const entry = normalizeCacheEntry(value, key);
    if (entry) map[entry.key] = entry;
  }
  return map;
}

export function serializeFeedCacheMap(map: FeedCacheMap): string {
  return JSON.stringify(map);
}

export interface FeedCacheLookup {
  status: "fresh" | "stale" | "miss";
  entry: FeedCacheEntry | null;
}

export function selectFeedCacheEntry(
  map: FeedCacheMap,
  key: string,
  nowMs: number,
  ttlMs: number = FEED_CACHE_TTL_MS,
): FeedCacheLookup {
  const entry = map[key];
  if (!entry) return { status: "miss", entry: null };
  return {
    status: isFeedCacheFresh(entry, nowMs, ttlMs) ? "fresh" : "stale",
    entry,
  };
}

/** Insert one entry and drop the oldest entries past the cap. */
export function putFeedCacheEntry(
  map: FeedCacheMap,
  entry: FeedCacheEntry,
  maxEntries: number = FEED_CACHE_MAX_ENTRIES,
): FeedCacheMap {
  const next: FeedCacheMap = { ...map, [entry.key]: entry };
  const cap =
    Number.isFinite(maxEntries) && maxEntries > 0
      ? Math.floor(maxEntries)
      : FEED_CACHE_MAX_ENTRIES;
  const keys = Object.keys(next);
  if (keys.length > cap) {
    keys
      .sort((a, b) => (next[a]?.fetchedAt ?? 0) - (next[b]?.fetchedAt ?? 0))
      .slice(0, keys.length - cap)
      .forEach((key) => {
        delete next[key];
      });
  }
  return next;
}

export async function readFeedCacheEntry(
  key: string,
  options: {
    nowMs?: number;
    ttlMs?: number;
    store?: FeedCacheStore;
  } = {},
): Promise<FeedCacheLookup> {
  const store = await resolveStore(options.store);
  const raw = await store.getItem(FEED_CACHE_STORAGE_KEY).catch(() => null);
  const map = parseFeedCacheMap(raw);
  return selectFeedCacheEntry(
    map,
    key,
    options.nowMs ?? Date.now(),
    options.ttlMs,
  );
}

export async function writeFeedCacheEntry(
  entry: FeedCacheEntry,
  options: {
    store?: FeedCacheStore;
    maxEntries?: number;
    /** Skip when the cache was cleared after this generation was captured. */
    generation?: number;
    /**
     * Only write if the current entry still has this `fetchedAt` (or no entry
     * when null). Stale revalidation uses it so a newer pull-to-refresh wins.
     */
    expectedFetchedAt?: number | null;
  } = {},
): Promise<boolean> {
  if (
    options.generation !== undefined &&
    !isFeedCacheGenerationCurrent(options.generation)
  ) {
    return false;
  }
  const store = await resolveStore(options.store);
  return enqueueFeedCacheWrite(async () => {
    if (
      options.generation !== undefined &&
      !isFeedCacheGenerationCurrent(options.generation)
    ) {
      return false;
    }
    const raw = await store.getItem(FEED_CACHE_STORAGE_KEY).catch(() => null);
    const map = parseFeedCacheMap(raw);
    const existing = map[entry.key];
    if (
      options.expectedFetchedAt !== undefined &&
      (existing ? existing.fetchedAt : null) !== options.expectedFetchedAt
    ) {
      return false;
    }
    if (existing && existing.fetchedAt > entry.fetchedAt) return false;
    const next = putFeedCacheEntry(map, entry, options.maxEntries);
    await store
      .setItem(FEED_CACHE_STORAGE_KEY, serializeFeedCacheMap(next))
      .catch(() => {});
    return true;
  });
}

export interface FeedFeedbackState {
  seen: string[];
  impressions: string[];
}

/** Keep the newest unique keys, oldest dropped past the cap. */
export function mergeFeedKeys(
  existing: readonly string[],
  added: readonly string[],
  limit: number = FEED_SEEN_LIMIT,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const key of [...existing, ...added]) {
    const trimmed = typeof key === "string" ? key.trim() : "";
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  const cap =
    Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : FEED_SEEN_LIMIT;
  return result.length > cap ? result.slice(result.length - cap) : result;
}

function parseKeyList(
  raw: string | null | undefined,
  limit: number = FEED_SEEN_LIMIT,
): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return mergeFeedKeys(
    [],
    parsed.filter((entry): entry is string => typeof entry === "string"),
    limit,
  );
}

export async function readFeedFeedbackState(
  store?: FeedCacheStore,
): Promise<FeedFeedbackState> {
  const resolved = await resolveStore(store);
  const [seenRaw, impressionsRaw] = await Promise.all([
    resolved.getItem(FEED_SEEN_KEY).catch(() => null),
    resolved.getItem(FEED_IMPRESSIONS_KEY).catch(() => null),
  ]);
  return {
    seen: parseKeyList(seenRaw),
    impressions: parseKeyList(impressionsRaw),
  };
}

export async function writeFeedFeedbackState(
  state: FeedFeedbackState,
  store?: FeedCacheStore,
  options: { generation?: number } = {},
): Promise<boolean> {
  if (
    options.generation !== undefined &&
    !isFeedCacheGenerationCurrent(options.generation)
  ) {
    return false;
  }
  const resolved = await resolveStore(store);
  return enqueueFeedCacheWrite(async () => {
    if (
      options.generation !== undefined &&
      !isFeedCacheGenerationCurrent(options.generation)
    ) {
      return false;
    }
    await resolved
      .setItem(
        FEED_SEEN_KEY,
        JSON.stringify(mergeFeedKeys([], state.seen, FEED_SEEN_LIMIT)),
      )
      .catch(() => {});
    await resolved
      .setItem(
        FEED_IMPRESSIONS_KEY,
        JSON.stringify(
          mergeFeedKeys([], state.impressions, FEED_IMPRESSIONS_LIMIT),
        ),
      )
      .catch(() => {});
    return true;
  });
}

export async function readFeedHidden(
  store?: FeedCacheStore,
): Promise<string[]> {
  const resolved = await resolveStore(store);
  const raw = await resolved.getItem(FEED_HIDDEN_KEY).catch(() => null);
  return parseKeyList(raw, FEED_HIDDEN_LIMIT);
}

export async function writeFeedHidden(
  keys: readonly string[],
  store?: FeedCacheStore,
  options: { generation?: number } = {},
): Promise<boolean> {
  if (
    options.generation !== undefined &&
    !isFeedCacheGenerationCurrent(options.generation)
  ) {
    return false;
  }
  const resolved = await resolveStore(store);
  return enqueueFeedCacheWrite(async () => {
    if (
      options.generation !== undefined &&
      !isFeedCacheGenerationCurrent(options.generation)
    ) {
      return false;
    }
    try {
      await resolved.setItem(
        FEED_HIDDEN_KEY,
        JSON.stringify(mergeFeedKeys([], keys, FEED_HIDDEN_LIMIT)),
      );
      return true;
    } catch {
      return false;
    }
  });
}

export async function readFeedLikes(
  store?: FeedCacheStore,
): Promise<FeedLikeMap> {
  const resolved = await resolveStore(store);
  const raw = await resolved.getItem(FEED_LIKES_KEY).catch(() => null);
  return parseFeedLikeMap(raw);
}

export async function writeFeedLikes(
  map: FeedLikeMap,
  store?: FeedCacheStore,
  options: { generation?: number } = {},
): Promise<boolean> {
  if (
    options.generation !== undefined &&
    !isFeedCacheGenerationCurrent(options.generation)
  ) {
    return false;
  }
  const resolved = await resolveStore(store);
  return enqueueFeedCacheWrite(async () => {
    if (
      options.generation !== undefined &&
      !isFeedCacheGenerationCurrent(options.generation)
    ) {
      return false;
    }
    try {
      await resolved.setItem(FEED_LIKES_KEY, serializeFeedLikeMap(map));
      return true;
    } catch {
      return false;
    }
  });
}

export async function readStoriesSeen(
  store?: FeedCacheStore,
  nowMs: number = Date.now(),
): Promise<StoriesSeenMap> {
  const resolved = await resolveStore(store);
  const raw = await resolved.getItem(STORIES_SEEN_STORAGE_KEY).catch(() => null);
  return parseStoriesSeen(raw, nowMs);
}

export async function writeStoriesSeen(
  map: StoriesSeenMap,
  store?: FeedCacheStore,
  options: { generation?: number } = {},
): Promise<boolean> {
  if (
    options.generation !== undefined &&
    !isFeedCacheGenerationCurrent(options.generation)
  ) {
    return false;
  }
  const resolved = await resolveStore(store);
  return enqueueFeedCacheWrite(async () => {
    if (
      options.generation !== undefined &&
      !isFeedCacheGenerationCurrent(options.generation)
    ) {
      return false;
    }
    try {
      await resolved.setItem(
        STORIES_SEEN_STORAGE_KEY,
        serializeStoriesSeen(map),
      );
      return true;
    } catch {
      return false;
    }
  });
}

export async function readFeedStoriesCache(
  accountId: string,
  nowMs: number = Date.now(),
  store?: FeedCacheStore,
): Promise<StoriesCacheLookup> {
  const resolved = await resolveStore(store);
  const raw = await resolved
    .getItem(STORIES_CACHE_STORAGE_KEY)
    .catch(() => null);
  return selectStoriesCacheEntry(
    parseStoriesCacheMap(raw),
    accountId,
    nowMs,
  );
}

export async function writeFeedStoriesCache(
  accountId: string,
  tray: readonly InstagramStoriesTrayItem[],
  store?: FeedCacheStore,
  options: { generation?: number; nowMs?: number } = {},
): Promise<boolean> {
  if (
    options.generation !== undefined &&
    !isFeedCacheGenerationCurrent(options.generation)
  ) {
    return false;
  }
  const resolved = await resolveStore(store);
  return enqueueFeedCacheWrite(async () => {
    if (
      options.generation !== undefined &&
      !isFeedCacheGenerationCurrent(options.generation)
    ) {
      return false;
    }
    try {
      const raw = await resolved
        .getItem(STORIES_CACHE_STORAGE_KEY)
        .catch(() => null);
      const map = parseStoriesCacheMap(raw);
      const next = putStoriesCacheEntry(
        map,
        accountId,
        tray,
        options.nowMs ?? Date.now(),
      );
      await resolved.setItem(
        STORIES_CACHE_STORAGE_KEY,
        serializeStoriesCacheMap(next),
      );
      return true;
    } catch {
      return false;
    }
  });
}

/** Clear cached posts plus seen, impression, hidden and like history from this device. */
export async function clearFeedCache(store?: FeedCacheStore): Promise<boolean> {
  feedCacheGeneration += 1;
  for (const listener of [...feedCacheClearListeners]) {
    try {
      listener();
    } catch {
      // A broken listener must not stop the cache from being cleared.
    }
  }
  const resolved = await resolveStore(store);
  const ok = await enqueueFeedCacheWrite(async () => {
    let result = true;
    for (const key of [
      FEED_CACHE_STORAGE_KEY,
      FEED_SEEN_KEY,
      FEED_IMPRESSIONS_KEY,
      FEED_HIDDEN_KEY,
      FEED_LIKES_KEY,
      STORIES_CACHE_STORAGE_KEY,
      STORIES_SEEN_STORAGE_KEY,
    ]) {
      try {
        await resolved.removeItem(key);
      } catch {
        result = false;
      }
    }
    return result;
  });
  let hooksOk = true;
  for (const hook of [...feedCacheClearHooks]) {
    try {
      await hook();
    } catch {
      hooksOk = false;
    }
  }
  return ok && hooksOk;
}
