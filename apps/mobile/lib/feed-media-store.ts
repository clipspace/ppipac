/**
 * Runtime storage for experimental feed media (poster images and videos).
 *
 * Files live in `cache/ppipac-feed/` with deterministic names derived from the
 * remote URL, media kind and response MIME. An index under `feed.mediaIndex.v2`
 * tracks sizes and last access for LRU eviction; downloads are capped at two
 * concurrent transfers and never block scrolling. The cache is cleared
 * together with the feed JSON cache and on logout (via `purgeMediaCache` when
 * wired by the caller).
 */

import { useEffect, useState } from "react";
import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

import { registerFeedCacheClearHook } from "./feed-cache";
import {
  FEED_MEDIA_CACHE_CONCURRENCY,
  FEED_MEDIA_CACHE_MAX_AGE_MS,
  FEED_MEDIA_DIR,
  FEED_MEDIA_INDEX_KEY,
  FEED_MEDIA_INDEX_KEY_LEGACY,
  FEED_SAVE_MAX_ITEMS,
  feedDownloadAllowed,
  feedMediaCacheFileName,
  feedMediaCacheKey,
  normalizeFeedMediaMimeType,
  parseFeedMediaIndex,
  selectFeedMediaEvictions,
  selectFeedSaveTargets,
  serializeFeedMediaIndex,
  shouldCacheFeedMedia,
  summarizeFeedSaveOutcomes,
  type FeedMediaCacheEntry,
  type FeedMediaCacheIndex,
  type FeedMediaCacheKind,
  type FeedSaveItemOutcome,
  type FeedSaveSummary,
} from "./feed-media-cache";
import type { FeedDownloadPolicy } from "./device-prefs";
import type { FeedPost } from "./experimental-feed";
import { translateCurrent } from "./i18n/locales";
import {
  mediaRequestHeaders,
  resolveMediaPlaybackSource,
} from "./media-playback";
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
type FeedMediaDownloadPriority = "high" | "normal";
interface QueuedDownload {
  key: string | null;
  priority: FeedMediaDownloadPriority;
  run: () => void;
}
const queue: QueuedDownload[] = [];
const queuedByKey = new Map<string, QueuedDownload>();
let activeDownloads = 0;
let downloadCounter = 0;
const activeTempPaths = new Set<string>();
let autoDownloadContext: {
  policy: FeedDownloadPolicy;
  network: UpdateNetwork;
} | null = null;
let autoPolicyGeneration = 0;
let pruneRequested = false;

/**
 * Record the current automatic-download policy/network. Any change bumps a
 * generation so queued or in-flight automatic downloads are re-checked and
 * discarded if the new state no longer allows them.
 */
export function setFeedMediaDownloadContext(
  policy: FeedDownloadPolicy,
  network: UpdateNetwork,
): void {
  if (
    autoDownloadContext &&
    autoDownloadContext.policy === policy &&
    autoDownloadContext.network === network
  ) {
    return;
  }
  autoDownloadContext = { policy, network };
  autoPolicyGeneration += 1;
}

function autoDownloadAllowedNow(): boolean {
  if (!autoDownloadContext) return true;
  return feedDownloadAllowed(
    autoDownloadContext.policy,
    autoDownloadContext.network,
  );
}

/** Pin a media URL/kind so LRU eviction keeps it while a card/viewer shows it. */
export function pinFeedMedia(
  uri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
): () => void {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean) return () => {};
  const key = feedMediaCacheKey(clean, kind);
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

function queuePositionFor(priority: FeedMediaDownloadPriority): number {
  if (priority !== "high") return queue.length;
  const firstNormal = queue.findIndex((entry) => entry.priority !== "high");
  return firstNormal === -1 ? queue.length : firstNormal;
}

function promoteQueuedDownload(
  key: string,
  priority: FeedMediaDownloadPriority,
): void {
  if (priority !== "high") return;
  const entry = queuedByKey.get(key);
  if (!entry || entry.priority === "high") return;
  entry.priority = "high";
  const index = queue.indexOf(entry);
  if (index >= 0) queue.splice(index, 1);
  queue.splice(queuePositionFor("high"), 0, entry);
}

function enqueueDownload<T>(
  task: () => Promise<T>,
  options: { key?: string; priority?: FeedMediaDownloadPriority } = {},
): Promise<T> {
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
    const entry: QueuedDownload = {
      key: options.key ?? null,
      priority: options.priority === "high" ? "high" : "normal",
      run: () => {
        void run();
      },
    };
    queue.splice(queuePositionFor(entry.priority), 0, entry);
    if (entry.key) queuedByKey.set(entry.key, entry);
    pumpQueue();
  });
}

function pumpQueue(): void {
  while (activeDownloads < FEED_MEDIA_CACHE_CONCURRENCY && queue.length > 0) {
    const next = queue.shift();
    if (!next) continue;
    if (next.key && queuedByKey.get(next.key) === next) {
      queuedByKey.delete(next.key);
    }
    next.run();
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

async function deleteFile(uri: string): Promise<void> {
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Best effort; the index entry is already gone.
  }
}

/**
 * Return the cached local file for a remote URL/kind, if present and fresh.
 * Touches the LRU timestamp so recently shown cards survive eviction; stale or
 * mismatched entries are evicted and treated as a miss.
 */
export async function getCachedFeedMedia(
  uri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
): Promise<string | null> {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean || Platform.OS === "web") return null;
  const current = await loadIndex();
  const key = feedMediaCacheKey(clean, kind);
  const entry = current[key];
  if (!entry) return null;
  if (entry.url !== clean || entry.kind !== kind) {
    delete current[key];
    schedulePersist();
    await deleteFile(entry.fileUri);
    return null;
  }
  const now = Date.now();
  if (
    entry.lastAccessMs > 0 &&
    now - entry.lastAccessMs > FEED_MEDIA_CACHE_MAX_AGE_MS
  ) {
    delete current[key];
    schedulePersist();
    await deleteFile(entry.fileUri);
    return null;
  }
  if (!(await fileExists(entry.fileUri))) {
    delete current[key];
    schedulePersist();
    return null;
  }
  if (now - entry.lastAccessMs > 30_000) {
    current[key] = { ...entry, lastAccessMs: now };
    schedulePersist();
  }
  return entry.fileUri;
}

/**
 * Drop one cached remote URL and its local file (used when playback failed on
 * a corrupt/stale cached copy so Retry downloads a fresh one).
 */
export async function invalidateCachedFeedMedia(
  uri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
): Promise<void> {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean || Platform.OS === "web") return;
  const current = await loadIndex();
  const key = feedMediaCacheKey(clean, kind);
  const entry = current[key];
  if (!entry) return;
  delete current[key];
  schedulePersist();
  await deleteFile(entry.fileUri);
}

/**
 * Re-key a cached file when the server refreshes a signed/proxy URL for the
 * same media. The downloaded bytes stay valid; only the lookup key moves.
 * Returns the local file URI when a copy existed under the old URL.
 */
export async function refreshCachedFeedMediaUrl(
  oldUri: string | null | undefined,
  newUri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
): Promise<string | null> {
  const cleanNew = typeof newUri === "string" ? newUri.trim() : "";
  if (!cleanNew || Platform.OS === "web") return null;
  const existingNew = await getCachedFeedMedia(cleanNew, kind);
  if (existingNew) return existingNew;
  const cleanOld = typeof oldUri === "string" ? oldUri.trim() : "";
  if (!cleanOld || cleanOld === cleanNew) return null;
  const current = await loadIndex();
  const oldKey = feedMediaCacheKey(cleanOld, kind);
  const entry = current[oldKey];
  if (!entry || entry.kind !== kind || entry.url !== cleanOld) return null;
  if (!(await fileExists(entry.fileUri))) {
    delete current[oldKey];
    schedulePersist();
    return null;
  }
  const newKey = feedMediaCacheKey(cleanNew, kind);
  delete current[oldKey];
  const next: FeedMediaCacheEntry = {
    ...entry,
    key: newKey,
    url: cleanNew,
    lastAccessMs: Date.now(),
  };
  current[newKey] = next;
  schedulePersist();
  return next.fileUri;
}

/** Response MIME recorded for a cached file URI, when known. */
export async function getCachedFeedMediaMime(
  fileUri: string | null | undefined,
): Promise<string | null> {
  const clean = typeof fileUri === "string" ? fileUri.trim() : "";
  if (!clean || Platform.OS === "web") return null;
  const current = await loadIndex();
  for (const entry of Object.values(current)) {
    if (entry.fileUri === clean) return entry.mimeType ?? null;
  }
  return null;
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
    deletions.push(deleteFile(entry.fileUri));
  }
  schedulePersist();
  await Promise.all(deletions);
}

function responseMimeType(result: {
  mimeType?: string | null;
  headers?: Record<string, string> | null;
}): string | null {
  const direct = normalizeFeedMediaMimeType(result.mimeType);
  if (direct) return direct;
  const headers = result.headers;
  if (headers && typeof headers === "object") {
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === "content-type") {
        const normalized = normalizeFeedMediaMimeType(value);
        if (normalized) return normalized;
      }
    }
  }
  return null;
}

/**
 * Make sure a remote URL is cached locally and return its local file URI.
 * Duplicate/concurrent requests of the same mode share one download; failures
 * return null so callers can fall back to the remote URL. Automatic downloads
 * are re-checked against the current policy/network before starting and after
 * the transfer completes; explicit saves pass `manual: true` to bypass policy.
 */
export async function ensureCachedFeedMedia(
  uri: string | null | undefined,
  kind: FeedMediaCacheKind = "photo",
  options: {
    manual?: boolean;
    priority?: FeedMediaDownloadPriority;
    headers?: Record<string, string>;
  } = {},
): Promise<string | null> {
  const clean = typeof uri === "string" ? uri.trim() : "";
  if (!clean || !/^https?:\/\//i.test(clean) || Platform.OS === "web") {
    return null;
  }
  const isManual = options.manual === true;
  const priority: FeedMediaDownloadPriority =
    options.priority === "high" ? "high" : "normal";
  const headers =
    options.headers && Object.keys(options.headers).length > 0
      ? options.headers
      : undefined;
  const key = feedMediaCacheKey(clean, kind);
  const existingPending = inFlightDownloads.get(key);
  if (existingPending) {
    if (!isManual) {
      promoteQueuedDownload(key, priority);
      return existingPending;
    }
    const pendingHit = await existingPending;
    if (pendingHit) return pendingHit;
  }
  const hit = await getCachedFeedMedia(clean, kind);
  if (hit) return hit;
  // A concurrent request may have started while the cache index was loading.
  const queuedPending = inFlightDownloads.get(key);
  if (queuedPending) {
    if (!isManual) {
      promoteQueuedDownload(key, priority);
      return queuedPending;
    }
    const pendingHit = await queuedPending;
    if (pendingHit) return pendingHit;
  }
  if (!isManual && !autoDownloadAllowedNow()) return null;

  const requestGeneration = mediaGeneration;
  const requestPolicyGeneration = autoPolicyGeneration;
  const isRequestAllowed = (): boolean =>
    isManual ||
    (requestPolicyGeneration === autoPolicyGeneration &&
      autoDownloadAllowedNow());

  const task = enqueueDownload(
    async (): Promise<string | null> => {
      if (requestGeneration !== mediaGeneration) return null;
    if (!isRequestAllowed()) return null;
    const existing = await getCachedFeedMedia(clean, kind);
    if (existing) return existing;
    const dir = feedDir();
    if (!dir) return null;
    await ensureFeedDir(dir);
    const baseName = feedMediaCacheFileName(clean, kind);
    const token = (downloadCounter += 1);
    // Download to a generation-scoped unique temp name so a cache clear or a
    // concurrent manual save can never delete the newer request's final file.
    const tempTarget = `${dir}.tmp-${requestGeneration}-${token}-${baseName}`;
    let finalTarget: string | null = null;
    activeTempPaths.add(tempTarget);
    const discardTemp = () => deleteFile(tempTarget);
    try {
      await discardTemp();
      const result = headers
        ? await FileSystem.downloadAsync(clean, tempTarget, { headers })
        : await FileSystem.downloadAsync(clean, tempTarget);
      if (requestGeneration !== mediaGeneration || !isRequestAllowed()) {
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
      const mimeType = responseMimeType(result);
      const fileName = feedMediaCacheFileName(clean, kind, mimeType);
      const target = `${dir}${fileName}`;
      finalTarget = target;
      activeTempPaths.add(target);
      const current = await loadIndex();
      if (requestGeneration !== mediaGeneration || !isRequestAllowed()) {
        await discardTemp();
        return null;
      }
      await deleteFile(target);
      try {
        await FileSystem.moveAsync({ from: tempTarget, to: target });
      } catch {
        await discardTemp();
        return null;
      }
      if (requestGeneration !== mediaGeneration || !isRequestAllowed()) {
        await deleteFile(target);
        return null;
      }
      const entry: FeedMediaCacheEntry = {
        key,
        url: clean,
        fileUri: target,
        kind,
        sizeBytes: size,
        lastAccessMs: Date.now(),
      };
      if (mimeType) entry.mimeType = mimeType;
      current[key] = entry;
      schedulePersist();
      await evictIndex(current, [...pinnedKeys.keys(), key]);
      return current[key]?.fileUri ?? target;
    } catch {
      await discardTemp();
      return null;
    } finally {
      activeTempPaths.delete(tempTarget);
      if (finalTarget) activeTempPaths.delete(finalTarget);
    }
  },
    { key, priority },
  ).catch(() => null);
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

/**
 * Enforce age/byte/file caps on the index (respecting pinned/current keys) and
 * remove orphaned or leftover temp files from `cache/ppipac-feed/`. Runs on
 * boot/GC and can be called without any new download.
 */
export async function pruneFeedMediaCache(): Promise<number> {
  if (Platform.OS === "web") return 0;
  const dir = feedDir();
  if (!dir) return 0;
  const current = await loadIndex();
  let removed = 0;
  let changed = false;

  const expiredKeys = selectFeedMediaEvictions(Object.values(current), {
    nowMs: Date.now(),
    protect: [...pinnedKeys.keys()],
  });
  for (const key of expiredKeys) {
    const entry = current[key];
    if (!entry) continue;
    delete current[key];
    changed = true;
    removed += 1;
    await deleteFile(entry.fileUri);
  }

  for (const [key, entry] of Object.entries(current)) {
    if (await fileExists(entry.fileUri)) continue;
    delete current[key];
    changed = true;
  }

  const referenced = new Set(
    Object.values(current).map((entry) => entry.fileUri),
  );
  const fs = FileSystem as typeof FileSystem & {
    readDirectoryAsync?: (uri: string) => Promise<string[]>;
  };
  if (typeof fs.readDirectoryAsync === "function") {
    try {
      const names = await fs.readDirectoryAsync(dir);
      for (const name of names) {
        const uri = `${dir}${name}`;
        if (activeTempPaths.has(uri)) continue;
        if (name.startsWith(".tmp-") || !referenced.has(uri)) {
          await deleteFile(uri);
          removed += 1;
        }
      }
    } catch {
      // Missing/unreadable directory: there is nothing to prune.
    }
  }

  try {
    await kv.removeItem(FEED_MEDIA_INDEX_KEY_LEGACY);
  } catch {
    // Legacy index cleanup is best effort.
  }
  if (changed) schedulePersist();
  return removed;
}

function requestPruneOnce(): void {
  if (pruneRequested || Platform.OS === "web") return;
  pruneRequested = true;
  void pruneFeedMediaCache().catch(() => {});
}

/** Delete every cached feed media file and the LRU index. */
export async function clearFeedMediaCache(): Promise<boolean> {
  mediaGeneration += 1;
  autoPolicyGeneration += 1;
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
  index = null;
  loadingIndex = null;
  pruneRequested = false;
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
    await kv.removeItem(FEED_MEDIA_INDEX_KEY_LEGACY);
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
 * Prefetch the poster and video of mounted/visible cards when the download
 * policy and current connection allow it. Downloads run behind the bounded
 * queue, so scrolling and video playback are never blocked. With
 * `priority: "active-first"` the first post's media is queued as high priority
 * so the active reel never waits behind the prepared reels ahead of it.
 */
export function prefetchFeedPostsMedia(
  posts: readonly Pick<FeedPost, "media">[],
  options: {
    policy: FeedDownloadPolicy;
    network: UpdateNetwork;
    visible?: boolean;
    priority?: "active-first" | "normal";
    baseUrl?: string | null;
    token?: string | null;
  },
): void {
  setFeedMediaDownloadContext(options.policy, options.network);
  requestPruneOnce();
  const visible = options.visible !== false;
  const activeFirst = options.priority === "active-first";
  for (let postIndex = 0; postIndex < posts.length; postIndex += 1) {
    const post = posts[postIndex];
    if (!post) continue;
    const priority = activeFirst && postIndex === 0 ? "high" : "normal";
    for (const media of post.media) {
      if (
        shouldCacheFeedMedia({
          policy: options.policy,
          network: options.network,
          kind: "photo",
          visible,
        })
      ) {
        if (media.kind !== "video" && (media.url || media.streamUrl)) {
          const photoSource = resolveMediaPlaybackSource(media, {
            baseUrl: options.baseUrl,
            token: options.token,
            kind: "photo",
          });
          if (photoSource) {
            void ensureCachedFeedMedia(photoSource.uri, "photo", {
              priority,
              headers: photoSource.headers,
            });
          }
        } else if (media.kind === "video" && media.url) {
          // The poster is always served from the direct poster URL.
          void ensureCachedFeedMedia(media.url, "photo", { priority });
        }
      }
      if (media.kind === "video") {
        const videoSource = resolveMediaPlaybackSource(media, {
          baseUrl: options.baseUrl,
          token: options.token,
          kind: "video",
        });
        if (videoSource) {
          if (
            shouldCacheFeedMedia({
              policy: options.policy,
              network: options.network,
              kind: "video",
              visible,
            })
          ) {
            void ensureCachedFeedMedia(videoSource.uri, "video", {
              priority,
              headers: videoSource.headers,
            });
          }
        }
      }
    }
  }
}

/** Single-post shorthand for {@link prefetchFeedPostsMedia}. */
export function prefetchFeedPostMedia(
  post: Pick<FeedPost, "media">,
  options: {
    policy: FeedDownloadPolicy;
    network: UpdateNetwork;
    visible?: boolean;
    priority?: "active-first" | "normal";
    baseUrl?: string | null;
    token?: string | null;
  },
): void {
  prefetchFeedPostsMedia([post], options);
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
    return pinFeedMedia(clean, kind);
  }, [clean, kind]);

  useEffect(() => {
    let cancelled = false;
    setLocalUri(null);
    if (!clean || Platform.OS === "web") return;
    void getCachedFeedMedia(clean, kind).then((hit) => {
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
 * reported honestly instead of being counted as saved; share-sheet fallback
 * stops after the first sheet so a missing native module never opens ten
 * sheets in a row.
 */
export async function saveFeedPostMedia(
  post: Pick<FeedPost, "media">,
  options: {
    baseUrl?: string | null;
    token?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<FeedSaveSummary> {
  const targets = selectFeedSaveTargets(post, {
    maxItems: Platform.OS === "web" ? 1 : FEED_SAVE_MAX_ITEMS,
    baseUrl: options.baseUrl,
  });
  const outcomes: FeedSaveItemOutcome[] = [];
  for (const target of targets) {
    try {
      let localUri: string | null = null;
      if (Platform.OS === "web") {
        localUri = target.url;
      } else {
        const headers =
          options.headers ??
          mediaRequestHeaders(target.url, options.baseUrl, options.token);
        localUri = await ensureCachedFeedMedia(target.url, target.kind, {
          manual: true,
          headers,
        });
      }
      if (!localUri) {
        outcomes.push("failed");
        continue;
      }
      const cachedMime =
        Platform.OS === "web"
          ? null
          : await getCachedFeedMediaMime(localUri);
      const outcome = await savePhotoFile(localUri, {
        dialogTitle: translateCurrent("experimental.actions.save"),
        mimeType: cachedMime ?? target.mimeType,
      });
      if (outcome === "gallery") {
        outcomes.push("gallery");
        continue;
      }
      if (outcome === "denied") {
        outcomes.push("denied");
        break;
      }
      if (outcome === "sheet") {
        outcomes.push("sheet");
        break;
      }
      outcomes.push("opened");
      break;
    } catch {
      outcomes.push("failed");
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
