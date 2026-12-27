/**
 * Runtime wrapper that prunes old files from the app's media cache folders.
 * Runs at most once per app session from the bootstrap path; every failure is
 * ignored because the cache is only an optimisation.
 */

import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

import {
  ONE_SHOT_CACHE_MAX_AGE_MS,
  selectMediaCacheDeletions,
  type MediaCacheEntry,
} from "./media-cache";
import { pruneFeedMediaCache } from "./feed-media-store";

const MEDIA_CACHE_DIR = "ppipac-media/";
const ONE_SHOT_CACHE_DIR = "ppipac-once/";

let started = false;

async function pruneDirectory(
  dir: string,
  options: { maxAgeMs?: number; maxBytes?: number; maxFiles?: number } = {},
): Promise<number> {
  const fs = FileSystem as typeof FileSystem & {
    readDirectoryAsync?: (uri: string) => Promise<string[]>;
  };
  if (typeof fs.readDirectoryAsync !== "function") return 0;
  let names: string[];
  try {
    names = await fs.readDirectoryAsync(dir);
  } catch {
    return 0;
  }
  const entries: MediaCacheEntry[] = [];
  for (const name of names) {
    const uri = `${dir}${name}`;
    try {
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists || info.isDirectory) continue;
      entries.push({
        uri,
        modificationTime: (info as { modificationTime?: number }).modificationTime ?? null,
        sizeBytes: typeof info.size === "number" ? info.size : null,
      });
    } catch {
      // A file that vanished between listing and stat needs no action.
    }
  }
  const deletions = selectMediaCacheDeletions(entries, options);
  let removed = 0;
  for (const uri of deletions) {
    try {
      await FileSystem.deleteAsync(uri, { idempotent: true });
      removed += 1;
    } catch {
      // Best effort; the next launch retries.
    }
  }
  return removed;
}

/** Prune old cached media and leftover one-shot temp files once per session. */
export async function pruneMediaCacheOnce(): Promise<number> {
  if (started || Platform.OS === "web") return 0;
  started = true;
  const root = FileSystem.cacheDirectory;
  if (!root) return 0;
  const media = await pruneDirectory(`${root}${MEDIA_CACHE_DIR}`);
  const once = await pruneDirectory(`${root}${ONE_SHOT_CACHE_DIR}`, {
    maxAgeMs: ONE_SHOT_CACHE_MAX_AGE_MS,
    maxBytes: 32 * 1024 * 1024,
    maxFiles: 20,
  });
  // Feed media has its own LRU index, pinned-key protection and temp/orphan
  // cleanup; run it alongside the generic folders on boot.
  const feed = await pruneFeedMediaCache().catch(() => 0);
  return media + once + feed;
}
