/**
 * Runtime storage for experimental feed media (poster images and videos).
 *
 * Files live in `cache/ppipac-feed/` with deterministic names derived from the
 * remote URL. An index under `feed.mediaIndex.v1` tracks sizes and last access
 * for LRU eviction; downloads are capped at two concurrent transfers and
 * never block scrolling. The cache is cleared together with the feed JSON
 * cache and on logout (via `purgeMediaCache` when wired by the caller).
 */

import { useEffect, useState } from "react";
import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

import { registerFeedCacheClearHook } from "./feed-cache";
import {
  FEED_MEDIA_CACHE_CONCURRENCY,
  FEED_MEDIA_DIR,
  FEED_MEDIA_INDEX_KEY,
  FEED_SAVE_MAX_ITEMS,
  feedMediaCacheFileName,
  feedMediaCacheKey,
  parseFeedMediaIndex,
  selectFeedMediaEvictions,
  selectFeedSaveTargets,
  serializeFeedMediaIndex,
  shouldCacheFeedMedia,
  summarizeFeedSaveOutcomes,
  type FeedMediaCacheIndex,
  type FeedMediaCacheKind,
  type FeedSaveItemOutcome,
  type FeedSaveSummary,
} from "./feed-media-cache";
import type { FeedDownloadPolicy } from "./device-prefs";
import type { FeedPost } from "./experimental-feed";
import { translateCurrent } from "./i18n/locales";
import { kv } from "./kv";
import { registerMediaPurgeHook, savePhotoFile } from "./media";
import type { UpdateNetwork } from "./update-network";

let mediaGeneration = 0;
let index: FeedMediaCacheIndex | null = null;
let loadingIndex: Promise<FeedMediaCacheIndex> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistChain: Promise<void> = Promise.resolve();
const inFlightDownloads = new Map<string, Promise<string | null>>();
const clearListeners = new Set<() => void>();
const pinnedKeys = new Map<string, number>();
const queue: Array<() => void> = [];
let activeDownloads = 0;

/** Pin a media URL so LRU eviction keeps it while a card/viewer shows it. */
export function pinFeedMedia(uri: string | null | undefined): () => void {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean) return () => {};
  const key = feedMediaCacheKey(clean);
  pinnedKeys.set(key, (pinnedKeys.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (pinnedKeys.get(key) ?? 0) - 1;
    if (next > 0) pinnedKeys.set(key, next);
    else pinnedKeys.delete(key);
  };
}

function feedDir(): string | null {
  if (Platform.OS === "web") return null;
  const root = FileSystem.cacheDirectory;
  return root ? `${root}${FEED_MEDIA_DIR}` : null;
}

async function ensureFeedDir(dir: string): Promise<void> {
  try {
    const info = await FileSystem.getInfoAsync(dir);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    }
  } catch {
    // Let the download attempt report the real failure.
  }
}

async function loadIndex(): Promise<FeedMediaCacheIndex> {
  if (index) return index;
  if (!loadingIndex) {
    const generation = mediaGeneration;
    const pending = (async () => {
      try {
        const raw = await kv.getItem(FEED_MEDIA_INDEX_KEY);
        if (generation === mediaGeneration) {
          index = parseFeedMediaIndex(raw);
        }
      } catch {
        if (generation === mediaGeneration) index = {};
      }
      return index ?? {};
    })().finally(() => {
      if (loadingIndex === pending) loadingIndex = null;
    });
    loadingIndex = pending;
  }
  return loadingIndex;
}

function schedulePersist(): void {
  if (Platform.OS === "web" || persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const snapshot = index;
    if (!snapshot) return;
    const generation = mediaGeneration;
    persistChain = persistChain.then(async () => {
      if (generation !== mediaGeneration) return;
      try {
        await kv.setItem(
          FEED_MEDIA_INDEX_KEY,
          serializeFeedMediaIndex(snapshot),
        );
      } catch {
        // The index is an optimisation; files remain addressable by name.
      }
    });
  }, 300);
}

function enqueueDownload<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = async () => {
      activeDownloads += 1;
      try {
        resolve(await task());
      } catch (error) {
        reject(error);
      } finally {
        activeDownloads -= 1;
        pumpQueue();
      }
    };
    queue.push(() => {
      void run();
    });
    pumpQueue();
  });
}

function pumpQueue(): void {
  while (activeDownloads < FEED_MEDIA_CACHE_CONCURRENCY && queue.length > 0) {
    const next = queue.shift();
    if (next) next();
  }
}

async function fileExists(uri: string): Promise<boolean> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    return Boolean(info.exists);
  } catch {
    return false;
  }
}

/**
 * Return the cached local file for a remote URL, if present. Touches the LRU
 * timestamp so recently shown cards survive eviction.
 */
export async function getCachedFeedMedia(
  uri: string | null | undefined,
): Promise<string | null> {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean || Platform.OS === "web") return null;
  const current = await loadIndex();
  const key = feedMediaCacheKey(clean);
  const entry = current[key];
  if (!entry) return null;
  if (!(await fileExists(entry.fileUri))) {
    delete current[key];
    schedulePersist();
    return null;
  }
  const now = Date.now();
  if (now - entry.lastAccessMs > 30_000) {
    current[key] = { ...entry, lastAccessMs: now };
    schedulePersist();
  }
  return entry.fileUri;
}

async function evictIndex(
  current: FeedMediaCacheIndex,
  protect: Iterable<string>,
): Promise<void> {
  const keys = selectFeedMediaEvictions(Object.values(current), {
    nowMs: Date.now(),
    protect,
  });
  if (keys.length === 0) return;
  const deletions: Promise<void>[] = [];
  for (const key of keys) {
    const entry = current[key];
    if (!entry) continue;
    delete current[key];
    deletions.push(
      FileSystem.deleteAsync(entry.fileUri, { idempotent: true }).catch(
        () => {},
      ),
    );
  }
  schedulePersist();
  await Promise.all(deletions);
}

/**
 * Make sure a remote URL is cached locally and return its local file URI.
 * Duplicate/concurrent requests share one download; failures return null so
 * callers can fall back to the remote URL.
 */
export async function ensureCachedFeedMedia(
  uri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
): Promise<string | null> {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean || !/^https?:\/\//i.test(clean) || Platform.OS === "web") {
    return null;
  }
  const hit = await getCachedFeedMedia(clean);
  if (hit) return hit;
  const key = feedMediaCacheKey(clean);
  const pending = inFlightDownloads.get(key);
  if (pending) return pending;

  const requestGeneration = mediaGeneration;
  const task = enqueueDownload(async (): Promise<string | null> => {
    if (requestGeneration !== mediaGeneration) return null;
    const existing = await getCachedFeedMedia(clean);
    if (existing) return existing;
    const dir = feedDir();
    if (!dir) return null;
    await ensureFeedDir(dir);
    const fileName = feedMediaCacheFileName(clean, kind);
    const target = `${dir}${fileName}`;
    const generation = requestGeneration;
    // Download to a generation-scoped temp name so a cache clear racing an
    // in-flight request can never delete the newer request's final file.
    const tempTarget = `${dir}.tmp-${generation}-${fileName}`;
    const discardTemp = () =>
      FileSystem.deleteAsync(tempTarget, { idempotent: true }).catch(() => {});
    try {
      await discardTemp();
      const result = await FileSystem.downloadAsync(clean, tempTarget);
      if (generation !== mediaGeneration) {
        await discardTemp();
        return null;
      }
      if (!result || result.status !== 200) {
        await discardTemp();
        return null;
      }
      const info = await FileSystem.getInfoAsync(tempTarget).catch(() => null);
      const size =
        info && info.exists && typeof info.size === "number"
          ? info.size
          : 0;
      if (!info || !info.exists || size <= 0) {
        await discardTemp();
        return null;
      }
      const current = await loadIndex();
      if (generation !== mediaGeneration) {
        await discardTemp();
        return null;
      }
      await FileSystem.deleteAsync(target, { idempotent: true }).catch(
        () => {},
      );
      try {
        await FileSystem.moveAsync({ from: tempTarget, to: target });
      } catch {
        await discardTemp();
        return null;
      }
      current[key] = {
        key,
        url: clean,
        fileUri: target,
        kind,
        sizeBytes: size,
        lastAccessMs: Date.now(),
      };
      schedulePersist();
      await evictIndex(current, [...pinnedKeys.keys(), key]);
      return current[key]?.fileUri ?? target;
    } catch {
      await discardTemp();
      return null;
    }
  }).catch(() => null);
  inFlightDownloads.set(key, task);
  void task
    .finally(() => {
      if (inFlightDownloads.get(key) === task) {
        inFlightDownloads.delete(key);
      }
    })
    .catch(() => {});
  return task;
}

/** Delete every cached feed media file and the LRU index. */
export async function clearFeedMediaCache(): Promise<boolean> {
  mediaGeneration += 1;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  inFlightDownloads.clear();
  try {
    await persistChain;
  } catch {
    // Ignore a failed earlier persist; the index is removed below.
  }
  index = {};
  loadingIndex = null;
  pinnedKeys.clear();
  let ok = true;
  const dir = feedDir();
  if (dir) {
    try {
      await FileSystem.deleteAsync(dir, { idempotent: true });
    } catch {
      ok = false;
    }
  }
  try {
    await kv.removeItem(FEED_MEDIA_INDEX_KEY);
  } catch {
    ok = false;
  }
  for (const listener of [...clearListeners]) {
    try {
      listener();
    } catch {
      // A broken listener must not keep cached files alive.
    }
  }
  return ok;
}

export function subscribeFeedMediaCleared(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

/**
 * Prefetch the poster and video of a mounted/visible card when the download
 * policy and current connection allow it. Downloads run behind the bounded
 * queue, so scrolling and video playback are never blocked.
 */
export function prefetchFeedPostMedia(
  post: Pick<FeedPost, "media">,
  options: {
    policy: FeedDownloadPolicy;
    network: UpdateNetwork;
    visible?: boolean;
  },
): void {
  const visible = options.visible !== false;
  for (const media of post.media) {
    if (media.url) {
      if (
        shouldCacheFeedMedia({
          policy: options.policy,
          network: options.network,
          kind: "photo",
          visible,
        })
      ) {
        void ensureCachedFeedMedia(media.url, "photo");
      }
    }
    if (media.kind === "video" && media.videoUrl) {
      if (
        shouldCacheFeedMedia({
          policy: options.policy,
          network: options.network,
          kind: "video",
          visible,
        })
      ) {
        void ensureCachedFeedMedia(media.videoUrl, "video");
      }
    }
  }
}

/**
 * Resolve a remote media URL to its cached local file when present; optionally
 * download it in the background and switch to the local file when it lands.
 * Works offline because a cached file is always checked first.
 */
export function useFeedMediaUri(
  uri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
  options: { autoCache?: boolean } = {},
): string | null {
  const clean = typeof uri === "string" ? uri.trim() : "";
  const autoCache = options.autoCache === true;
  const [localUri, setLocalUri] = useState<string | null>(null);

  useEffect(() => {
    if (!clean) return;
    return pinFeedMedia(clean);
  }, [clean]);

  useEffect(() => {
    let cancelled = false;
    setLocalUri(null);
    if (!clean || Platform.OS === "web") return;
    void getCachedFeedMedia(clean).then((hit) => {
      if (cancelled) return;
      if (hit) {
        setLocalUri(hit);
        return;
      }
      if (!autoCache) return;
      void ensureCachedFeedMedia(clean, kind).then((local) => {
        if (!cancelled && local) setLocalUri(local);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [autoCache, clean, kind]);

  useEffect(
    () =>
      subscribeFeedMediaCleared(() => {
        setLocalUri(null);
      }),
    [],
  );

  return localUri;
}

/**
 * Explicit "Save to phone": downloads each slide (capped) and writes it to
 * the gallery via the shared `savePhotoFile` helper. Permission denial is
 * reported honestly instead of being counted as saved.
 */
export async function saveFeedPostMedia(
  post: Pick<FeedPost, "media">,
): Promise<FeedSaveSummary> {
  const targets = selectFeedSaveTargets(post, {
    maxItems: Platform.OS === "web" ? 1 : FEED_SAVE_MAX_ITEMS,
  });
  const outcomes: FeedSaveItemOutcome[] = [];
  for (const target of targets) {
    try {
      let localUri: string | null = null;
      if (Platform.OS === "web") {
        localUri = target.url;
      } else {
        localUri = await ensureCachedFeedMedia(target.url, target.kind);
      }
      if (!localUri) {
        outcomes.push("failed");
        continue;
      }
      const outcome = await savePhotoFile(localUri, {
        dialogTitle: translateCurrent("experimental.actions.save"),
        mimeType: target.mimeType,
      });
      if (outcome === "gallery") outcomes.push("gallery");
      else if (outcome === "sheet") outcomes.push("sheet");
      else outcomes.push("opened");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.toLowerCase() : "";
      const denied = /photo access|permission|allow photos|gallery needs/.test(
        message,
      );
      outcomes.push(denied ? "denied" : "failed");
      if (denied) break;
    }
  }
  return summarizeFeedSaveOutcomes(outcomes);
}

registerFeedCacheClearHook(async () => {
  await clearFeedMediaCache();
});
registerMediaPurgeHook(async () => {
  await clearFeedMediaCache();
});
