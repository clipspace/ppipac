/**
 * Pure policy and sizing rules for the experimental feed's media cache.
 *
 * Thumbnails and videos are downloaded to the app cache directory when the
 * device download policy allows it (off / Wi-Fi / always) and a card is on
 * screen. Explicit "Save to phone" downloads bypass the policy. This module
 * has no React Native imports so the limits, naming and LRU eviction can be
 * unit tested directly.
 */

import type { FeedDownloadPolicy } from "./device-prefs";
import type { FeedPost, FeedPostMedia } from "./experimental-feed";
import { pickStreamUrl, resolvePlaybackUrl } from "./media-playback";
import type { UpdateNetwork } from "./update-network";

/** Overall caps for the feed media cache folder. */
export const FEED_MEDIA_CACHE_MAX_BYTES = 300 * 1024 * 1024;
export const FEED_MEDIA_CACHE_MAX_FILES = 300;
export const FEED_MEDIA_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Bounded parallel file downloads so prefetching never starves requests. */
export const FEED_MEDIA_CACHE_CONCURRENCY = 2;
/** Carousels save at most this many items in one explicit "Save to phone". */
export const FEED_SAVE_MAX_ITEMS = 10;
export const FEED_MEDIA_INDEX_KEY = "feed.mediaIndex.v2";
export const FEED_MEDIA_INDEX_KEY_LEGACY = "feed.mediaIndex.v1";
export const FEED_MEDIA_DIR = "ppipac-feed/";

export type FeedMediaCacheKind = "photo" | "video";

/**
 * Whether automatic feed media caching may run on this policy/connection.
 * Mirrors the app's data-saver rule: off never downloads, Wi-Fi needs
 * wifi/ethernet, always may use any non-offline connection, and unknown
 * connection types fail safe for the Wi-Fi-only policy.
 */
export function feedDownloadAllowed(
  policy: FeedDownloadPolicy,
  network: UpdateNetwork,
): boolean {
  if (policy === "off") return false;
  if (network === "offline") return false;
  if (policy === "always") return true;
  return network === "wifi" || network === "ethernet";
}

/**
 * Whether one media file should be prefetched. Callers only pass visible
 * cards, and explicit downloads (`manual`) bypass the policy. Videos count
 * as automatic only while a card is visible, never for off-screen posts.
 */
export function shouldCacheFeedMedia(options: {
  policy: FeedDownloadPolicy;
  network: UpdateNetwork;
  kind: FeedMediaCacheKind;
  visible?: boolean;
  manual?: boolean;
}): boolean {
  if (options.manual === true) return true;
  if (options.visible === false) return false;
  return feedDownloadAllowed(options.policy, options.network);
}

function fnv1a32Seeded(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** FNV-1a 32-bit hex; kept for stable helper compatibility. */
export function fnv1a32(input: string): string {
  return fnv1a32Seeded(input, 0x811c9dc5);
}

/**
 * Two independent FNV-1a 32-bit passes combined into 64 bits of hex. Avoids
 * BigInt so it runs identically on Hermes and Node while making accidental
 * feed media cache key collisions negligible.
 */
export function fnv1a64(input: string): string {
  return `${fnv1a32Seeded(input, 0x811c9dc5)}${fnv1a32Seeded(input, 0x9e3779b9)}`;
}

const EXTENSION_PATTERN = /^[a-z0-9]{1,8}$/;
const KNOWN_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "avif",
  "mp4",
  "m4v",
  "mov",
  "webm",
  "mkv",
]);

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
  "video/x-matroska": "mkv",
};

/** Normalize a Content-Type / MIME value; only image/* and video/* pass. */
export function normalizeFeedMediaMimeType(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const base = value.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!base) return null;
  if (base === "image/jpg" || base === "image/pjpeg") return "image/jpeg";
  return /^(image|video)\/[a-z0-9.+-]+$/.test(base) ? base : null;
}

/** File extension from a response MIME when known, else the URL, else kind. */
export function feedMediaFileExtension(
  uri: string,
  kind: FeedMediaCacheKind = "photo",
  mimeType?: string | null,
): string {
  const normalizedMime = normalizeFeedMediaMimeType(mimeType);
  if (normalizedMime) {
    const byMime = MIME_TO_EXTENSION[normalizedMime];
    if (byMime) return byMime;
  }
  let path = uri;
  try {
    path = new URL(uri).pathname;
  } catch {
    path = uri.split(/[?#]/)[0] ?? uri;
  }
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(path);
  const candidate = match?.[1]?.toLowerCase() ?? "";
  if (EXTENSION_PATTERN.test(candidate) && KNOWN_EXTENSIONS.has(candidate)) {
    if (candidate === "jpeg") return "jpg";
    return candidate;
  }
  return kind === "video" ? "mp4" : "jpg";
}

/** Cache key for a remote media URL and kind. */
export function feedMediaCacheKey(
  uri: string,
  kind: FeedMediaCacheKind = "photo",
): string {
  const trimmed = uri.trim();
  return `${kind}-${fnv1a64(trimmed)}-${trimmed.length}`;
}

/** Deterministic file name inside the feed media cache directory. */
export function feedMediaCacheFileName(
  uri: string,
  kind: FeedMediaCacheKind = "photo",
  mimeType?: string | null,
): string {
  const trimmed = uri.trim();
  return `feed-${feedMediaCacheKey(trimmed, kind)}.${feedMediaFileExtension(trimmed, kind, mimeType)}`;
}

export function feedMediaMimeType(
  kind: FeedMediaCacheKind,
  uri: string,
  mimeType?: string | null,
): string {
  const normalizedMime = normalizeFeedMediaMimeType(mimeType);
  if (normalizedMime) return normalizedMime;
  const extension = feedMediaFileExtension(uri, kind);
  switch (extension) {
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "avif":
      return "image/avif";
    case "mov":
      return "video/quicktime";
    case "webm":
      return "video/webm";
    case "m4v":
      return "video/x-m4v";
    case "mkv":
      return "video/x-matroska";
    case "mp4":
      return "video/mp4";
    default:
      return kind === "video" ? "video/mp4" : "image/jpeg";
  }
}

export interface FeedMediaCacheEntry {
  key: string;
  /** Remote source URL. */
  url: string;
  /** Local cached file URI in the app cache directory. */
  fileUri: string;
  kind: FeedMediaCacheKind;
  /** Normalized Content-Type from the download response, when known. */
  mimeType?: string;
  sizeBytes: number;
  lastAccessMs: number;
}

export type FeedMediaCacheIndex = Record<string, FeedMediaCacheEntry>;

function finiteNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

/** Parse the persisted index defensively; malformed entries are dropped. */
export function parseFeedMediaIndex(
  raw: string | null | undefined,
): FeedMediaCacheIndex {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const index: FeedMediaCacheIndex = {};
  for (const [storedKey, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    const key =
      typeof record.key === "string" && record.key.trim() !== ""
        ? record.key.trim()
        : storedKey.trim();
    const url = typeof record.url === "string" ? record.url.trim() : "";
    const fileUri =
      typeof record.fileUri === "string" ? record.fileUri.trim() : "";
    const kind = record.kind === "video" ? "video" : record.kind === "photo" ? "photo" : null;
    const sizeBytes = finiteNonNegative(record.sizeBytes);
    const lastAccessMs = finiteNonNegative(record.lastAccessMs);
    if (!key || !url || !fileUri || !kind || sizeBytes === null || lastAccessMs === null) {
      continue;
    }
    const entry: FeedMediaCacheEntry = {
      key,
      url,
      fileUri,
      kind,
      sizeBytes,
      lastAccessMs,
    };
    const mimeType = normalizeFeedMediaMimeType(record.mimeType);
    if (mimeType) entry.mimeType = mimeType;
    index[key] = entry;
  }
  return index;
}

export function serializeFeedMediaIndex(index: FeedMediaCacheIndex): string {
  return JSON.stringify(index);
}

export interface FeedMediaEvictionLimits {
  nowMs?: number;
  maxAgeMs?: number;
  maxBytes?: number;
  maxFiles?: number;
  /** Keys currently in use / visible and never evicted. */
  protect?: Iterable<string>;
}

/**
 * Keys to delete, age-expired first and then least-recently-used until both
 * the byte and file caps are satisfied. Protected keys stay in place but
 * still count towards the caps.
 */
export function selectFeedMediaEvictions(
  entries: readonly FeedMediaCacheEntry[],
  limits: FeedMediaEvictionLimits = {},
): string[] {
  const nowMs = limits.nowMs ?? Date.now();
  const maxAgeMs = limits.maxAgeMs ?? FEED_MEDIA_CACHE_MAX_AGE_MS;
  const maxBytes = limits.maxBytes ?? FEED_MEDIA_CACHE_MAX_BYTES;
  const maxFiles = limits.maxFiles ?? FEED_MEDIA_CACHE_MAX_FILES;
  const protect = new Set(limits.protect ?? []);
  const deleted = new Set<string>();
  const remaining: FeedMediaCacheEntry[] = [];

  for (const entry of entries) {
    if (protect.has(entry.key)) {
      remaining.push(entry);
      continue;
    }
    const last = finiteNonNegative(entry.lastAccessMs) ?? 0;
    if (last > 0 && maxAgeMs > 0 && nowMs - last > maxAgeMs) {
      deleted.add(entry.key);
    } else {
      remaining.push(entry);
    }
  }

  remaining.sort(
    (left, right) =>
      left.lastAccessMs - right.lastAccessMs ||
      left.key.localeCompare(right.key),
  );
  let totalBytes = remaining.reduce(
    (sum, entry) => sum + Math.max(0, entry.sizeBytes),
    0,
  );
  let count = remaining.length;
  for (const entry of remaining) {
    if (totalBytes <= maxBytes && count <= maxFiles) break;
    if (protect.has(entry.key)) continue;
    deleted.add(entry.key);
    totalBytes -= Math.max(0, entry.sizeBytes);
    count -= 1;
  }
  return [...deleted];
}

export interface FeedSaveTarget {
  mediaId: string;
  kind: FeedMediaCacheKind;
  url: string;
  mimeType: string;
}

/**
 * Best download URL for a media item: the stable server proxy wins over the
 * expiring Meta CDN URL. Relative proxy paths resolve against the API base.
 */
export function feedMediaDownloadUrl(
  media: Pick<FeedPostMedia, "kind" | "url" | "videoUrl"> & {
    streamUrl?: string | null;
  },
  baseUrl?: string | null,
): string | null {
  const proxy = pickStreamUrl(media);
  const proxyUrl = resolvePlaybackUrl(proxy, baseUrl);
  if (proxyUrl && /^https?:\/\//i.test(proxyUrl)) return proxyUrl;
  if (media.kind === "video") {
    const video = media.videoUrl?.trim() ?? "";
    return /^https?:\/\//i.test(video) ? video : null;
  }
  const image = media.url?.trim() ?? "";
  if (/^https?:\/\//i.test(image)) return image;
  const fallback = media.videoUrl?.trim() ?? "";
  return /^https?:\/\//i.test(fallback) ? fallback : null;
}

/**
 * Media items to save for one post: every slide of a carousel (capped) or
 * the single photo/video. Slides without a downloadable URL are skipped.
 */
export function selectFeedSaveTargets(
  post: Pick<FeedPost, "media">,
  options: { maxItems?: number; baseUrl?: string | null } = {},
): FeedSaveTarget[] {
  const cap =
    Number.isFinite(options.maxItems) && (options.maxItems ?? 0) > 0
      ? Math.floor(options.maxItems as number)
      : FEED_SAVE_MAX_ITEMS;
  const targets: FeedSaveTarget[] = [];
  for (const media of post.media) {
    const url = feedMediaDownloadUrl(media, options.baseUrl);
    if (!url) continue;
    const kind: FeedMediaCacheKind = media.kind === "video" ? "video" : "photo";
    targets.push({
      mediaId: media.id,
      kind,
      url,
      mimeType: feedMediaMimeType(kind, url),
    });
    if (targets.length >= cap) break;
  }
  return targets;
}

export type FeedSaveItemOutcome =
  | "gallery"
  | "sheet"
  | "opened"
  | "failed"
  | "denied";

export interface FeedSaveSummary {
  status: "saved" | "partial" | "shared" | "denied" | "failed";
  savedCount: number;
  sharedCount: number;
  sheetCount: number;
  openedCount: number;
  deniedCount: number;
  failedCount: number;
  total: number;
}

export function summarizeFeedSaveOutcomes(
  outcomes: readonly FeedSaveItemOutcome[],
): FeedSaveSummary {
  const savedCount = outcomes.filter((entry) => entry === "gallery").length;
  const sheetCount = outcomes.filter((entry) => entry === "sheet").length;
  const openedCount = outcomes.filter((entry) => entry === "opened").length;
  const sharedCount = sheetCount + openedCount;
  const deniedCount = outcomes.filter((entry) => entry === "denied").length;
  const failedCount = outcomes.filter((entry) => entry === "failed").length;
  const total = outcomes.length;
  // Failures and permission denials are never masked by a partial save or a
  // share-sheet fallback.
  let status: FeedSaveSummary["status"];
  if (total === 0 || failedCount > 0) status = "failed";
  else if (deniedCount > 0) status = "denied";
  else if (savedCount > 0 && savedCount < total) status = "partial";
  else if (sharedCount > 0) status = "shared";
  else if (savedCount === total) status = "saved";
  else status = "failed";
  return {
    status,
    savedCount,
    sharedCount,
    sheetCount,
    openedCount,
    deniedCount,
    failedCount,
    total,
  };
}
