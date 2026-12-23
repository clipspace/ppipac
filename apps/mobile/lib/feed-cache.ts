/**
 * JSON cache and seen/impression history for the experimental feed.
 *
 * Posts are cached per platform/account/kind in one small JSON map under a
 * device-local key. Reads are stale-while-revalidate with a 15 minute TTL and
 * all storage access is injectable so the pure TTL logic can be tested without
 * SQLite. Media files themselves are not downloaded here (a later phase).
 */

import {
  normalizeStoredFeedPage,
  type FeedPage,
  type FeedPlatform,
} from "./experimental-feed";

/** Fresh for 15 minutes; older entries are served stale and revalidated. */
export const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
export const FEED_CACHE_STORAGE_KEY = "ppipac.feedCache.v1";
export const FEED_SEEN_KEY = "feed.seen.v1";
export const FEED_IMPRESSIONS_KEY = "feed.impressions.v1";
export const FEED_CACHE_MAX_ENTRIES = 24;
export const FEED_SEEN_LIMIT = 2000;
export const FEED_IMPRESSIONS_LIMIT = 2000;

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
  options: { store?: FeedCacheStore; maxEntries?: number } = {},
): Promise<void> {
  const store = await resolveStore(options.store);
  const raw = await store.getItem(FEED_CACHE_STORAGE_KEY).catch(() => null);
  const map = parseFeedCacheMap(raw);
  const next = putFeedCacheEntry(map, entry, options.maxEntries);
  await store
    .setItem(FEED_CACHE_STORAGE_KEY, serializeFeedCacheMap(next))
    .catch(() => {});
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

function parseKeyList(raw: string | null | undefined): string[] {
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
    FEED_SEEN_LIMIT,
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
): Promise<void> {
  const resolved = await resolveStore(store);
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
}

/** Clear cached posts plus seen and impression history from this device. */
export async function clearFeedCache(store?: FeedCacheStore): Promise<boolean> {
  const resolved = await resolveStore(store);
  let ok = true;
  for (const key of [
    FEED_CACHE_STORAGE_KEY,
    FEED_SEEN_KEY,
    FEED_IMPRESSIONS_KEY,
  ]) {
    try {
      await resolved.removeItem(key);
    } catch {
      ok = false;
    }
  }
  return ok;
}
