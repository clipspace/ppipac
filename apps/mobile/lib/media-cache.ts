/**
 * Pure policy for pruning the app's media cache folder.
 *
 * Downloads of videos, documents and audio live in `cache/ppipac-media/`.
 * Nothing on the server has a Range endpoint yet, so an old cache entry is
 * cheap to drop and re-fetch on demand; left alone the folder grows without
 * bound across chats and updates. Entries older than the age window or over
 * the byte/file caps are removed oldest first.
 */

export const MEDIA_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MEDIA_CACHE_MAX_BYTES = 256 * 1024 * 1024;
export const MEDIA_CACHE_MAX_FILES = 400;
/** Abandoned one-shot view-once temp files never need to outlive this. */
export const ONE_SHOT_CACHE_MAX_AGE_MS = 60 * 60 * 1000;

export interface MediaCacheEntry {
  uri: string;
  /** Modification time; expo-file-system legacy reports seconds. */
  modificationTime?: number | null;
  sizeBytes?: number | null;
}

/**
 * Normalize expo-file-system's seconds-since-epoch mtime to milliseconds.
 * Values that are already milliseconds (older/newer platform quirks) pass
 * through; missing/non-finite values become 0 so they sort as oldest but are
 * not age-deleted without a real timestamp.
 */
export function normalizeCacheMtimeMs(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value < 1_000_000_000_000 ? value * 1_000 : value;
}

export interface MediaCacheLimits {
  now?: number;
  maxAgeMs?: number;
  maxBytes?: number;
  maxFiles?: number;
}

/** Return the URIs to delete, oldest first, from a snapshot of cache files. */
export function selectMediaCacheDeletions(
  entries: readonly MediaCacheEntry[],
  limits: MediaCacheLimits = {},
): string[] {
  const now = limits.now ?? Date.now();
  const maxAgeMs = limits.maxAgeMs ?? MEDIA_CACHE_MAX_AGE_MS;
  const maxBytes = limits.maxBytes ?? MEDIA_CACHE_MAX_BYTES;
  const maxFiles = limits.maxFiles ?? MEDIA_CACHE_MAX_FILES;

  const normalized = entries.map((entry) => {
    const mtime = normalizeCacheMtimeMs(entry.modificationTime);
    const size =
      typeof entry.sizeBytes === "number" &&
      Number.isFinite(entry.sizeBytes) &&
      entry.sizeBytes > 0
        ? entry.sizeBytes
        : 0;
    return { uri: entry.uri, mtime, size };
  });

  const deleted = new Set<string>();
  const remaining = [];
  for (const entry of normalized) {
    if (entry.mtime > 0 && now - entry.mtime > maxAgeMs) {
      deleted.add(entry.uri);
    } else {
      remaining.push(entry);
    }
  }

  remaining.sort((left, right) => left.mtime - right.mtime);
  let totalBytes = remaining.reduce((sum, entry) => sum + entry.size, 0);
  let count = remaining.length;
  for (const entry of remaining) {
    if (totalBytes <= maxBytes && count <= maxFiles) break;
    deleted.add(entry.uri);
    totalBytes -= entry.size;
    count -= 1;
  }

  return [...deleted];
}
