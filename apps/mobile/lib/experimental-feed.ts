/**
 * Pure model for the experimental multi-platform feed.
 *
 * Instagram is the first real source; TikTok slots into the same shape in a
 * later phase. Everything here is renderer-free: normalizers from the server
 * payloads, stored-cache validation, dedupe keys and small display helpers.
 */

import { pickStreamUrl } from "./media-playback";
import type {
  InstagramFeedItem,
  InstagramFeedMedia,
  InstagramFeedPage,
  InstagramReelItem,
  InstagramReelsPage,
} from "./types";

export type FeedPlatform = "instagram" | "tiktok";

export const FEED_PLATFORMS: readonly FeedPlatform[] = ["instagram", "tiktok"];

export interface FeedAuthor {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Public profile URL when the source supplies one (TikTok oEmbed). */
  url?: string;
}

export type FeedPostMediaKind = "photo" | "video";

export interface FeedPostMedia {
  id: string;
  kind: FeedPostMediaKind;
  url: string | null;
  videoUrl: string | null;
  /** Server-proxied stable stream URL (optional; older servers omit it). */
  streamUrl?: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export interface FeedPost {
  id: string;
  platform: FeedPlatform;
  author: FeedAuthor;
  caption: string;
  media: FeedPostMedia[];
  likeCount?: number;
  commentCount?: number;
  viewCount?: number;
  /** Original timestamp text (seconds or ISO), kept for relative display. */
  takenAt?: string;
  permalink?: string;
  /** Public URL shortcode when the source supplies it. */
  shortcode?: string;
  /** True for reels, so a missing permalink can use `/reel/<shortcode>/`. */
  isReel?: boolean;
  /** Stable id inside the source platform; part of the dedupe key. */
  sourceRef?: string;
}

export interface FeedPage {
  items: FeedPost[];
  nextCursor: string | null;
  /**
   * Number of source items that failed to resolve on this page (TikTok
   * oEmbed partial failures). Never persisted to the cache.
   */
  errors?: number;
}

/** Dedupe key shared by the mix algorithm, seen history and cache. */
export function feedPostKey(
  post: Pick<FeedPost, "id" | "platform" | "sourceRef">,
): string {
  return `${post.platform}:${post.sourceRef || post.id}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function optionalText(value: unknown): string | null {
  const next = cleanString(value);
  return next === "" ? null : next;
}

function httpUrl(value: unknown): string | null {
  const next = optionalText(value);
  return next !== null && /^https?:\/\//i.test(next) ? next : null;
}

function optionalTimestamp(value: unknown): string | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? String(value) : undefined;
  }
  const text = optionalText(value);
  if (text === null) return undefined;
  if (/^-?\d+$/.test(text)) {
    const numeric = Number(text);
    if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  }
  return text;
}

function nonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return undefined;
}

function positiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function normalizeAuthor(value: unknown): FeedAuthor {
  const record = asRecord(value) ?? {};
  const username =
    cleanString(record.username).replace(/^@+/, "") || "unknown";
  const displayName =
    optionalText(record.displayName) ??
    optionalText(record.full_name) ??
    username;
  const author: FeedAuthor = {
    id:
      cleanString(record.id) ||
      cleanString(record.pk) ||
      username.toLowerCase(),
    username,
    displayName,
    avatarUrl:
      httpUrl(record.avatarUrl) ??
      httpUrl(record.avatar_url) ??
      httpUrl(record.profile_pic_url),
  };
  const url = httpUrl(record.url);
  if (url !== null) author.url = url;
  return author;
}

function normalizeFeedMedia(
  value: unknown,
  postId: string,
  index: number,
): FeedPostMedia | null {
  const record = asRecord(value);
  if (!record) return null;
  const kind: FeedPostMediaKind =
    record.kind === "video" || record.videoUrl || record.video_url
      ? "video"
      : "photo";
  const url = httpUrl(record.url);
  const videoUrl = httpUrl(record.videoUrl) ?? httpUrl(record.video_url);
  if (!url && !videoUrl) return null;
  const normalized: FeedPostMedia = {
    id: cleanString(record.id) || `${postId}-m${index}`,
    kind,
    url,
    videoUrl,
    width: positiveNumber(record.width),
    height: positiveNumber(record.height),
    durationMs:
      nonNegativeInt(record.durationMs) ??
      nonNegativeInt(record.duration_ms) ??
      null,
  };
  const streamUrl = pickStreamUrl(record);
  if (streamUrl) normalized.streamUrl = streamUrl;
  return normalized;
}

function instagramMediaToFeedMedia(
  media: InstagramFeedMedia,
): FeedPostMedia {
  const normalized: FeedPostMedia = {
    id: media.id,
    kind: media.kind,
    url: media.url,
    videoUrl: media.video_url,
    width: media.width,
    height: media.height,
    durationMs: media.duration_ms,
  };
  const streamUrl = pickStreamUrl(media);
  if (streamUrl) normalized.streamUrl = streamUrl;
  return normalized;
}

export function feedPostFromInstagramFeedItem(
  item: InstagramFeedItem,
): FeedPost {
  const post: FeedPost = {
    id: item.id,
    platform: "instagram",
    author: {
      id: item.author.pk || item.author.username.toLowerCase(),
      username: item.author.username,
      displayName: item.author.full_name || item.author.username,
      avatarUrl: item.author.avatar_url,
    },
    caption: item.caption ?? "",
    media: item.media.map(instagramMediaToFeedMedia),
    sourceRef: item.id,
  };
  const itemStream = pickStreamUrl(item);
  if (itemStream && !post.media.some((media) => media.streamUrl)) {
    const target =
      post.media.find((media) => media.kind === "video") ?? post.media[0];
    if (target) target.streamUrl = itemStream;
  }
  if (item.like_count !== undefined && !item.like_count_unknown) {
    post.likeCount = item.like_count;
  }
  if (item.comment_count !== undefined && !item.comment_count_unknown) {
    post.commentCount = item.comment_count;
  }
  if (item.taken_at) post.takenAt = item.taken_at;
  if (item.permalink) post.permalink = item.permalink;
  if (item.shortcode) post.shortcode = item.shortcode;
  return post;
}

export function feedPostFromInstagramReel(item: InstagramReelItem): FeedPost {
  const mediaId =
    typeof item.media_id === "string" ? item.media_id.trim() : "";
  const streamUrl = pickStreamUrl(item);
  const post: FeedPost = {
    id: item.id,
    platform: "instagram",
    author: {
      id: item.author.pk || item.author.username.toLowerCase(),
      username: item.author.username,
      displayName: item.author.full_name || item.author.username,
      avatarUrl: item.author.avatar_url,
    },
    caption: item.caption ?? "",
    media: [
      {
        id: `${item.id}-video`,
        kind: "video",
        url: item.thumbnail_url,
        videoUrl: item.video_url,
        ...(streamUrl ? { streamUrl } : {}),
        width: item.width,
        height: item.height,
        durationMs: item.duration_ms,
      },
    ],
    // Like/save APIs need the real media pk; the normalized item id may be a
    // synthetic `reel-…` placeholder when the bridge omitted the id.
    sourceRef: mediaId || item.id,
    isReel: true,
  };
  if (!item.like_count_unknown) post.likeCount = item.like_count;
  if (item.play_count > 0) post.viewCount = item.play_count;
  if (item.comment_count !== undefined) post.commentCount = item.comment_count;
  if (item.taken_at) post.takenAt = item.taken_at;
  if (item.permalink) post.permalink = item.permalink;
  if (item.shortcode) post.shortcode = item.shortcode;
  return post;
}

export function feedPostsFromInstagramPage(
  page: InstagramFeedPage,
): FeedPost[] {
  return page.items.map(feedPostFromInstagramFeedItem);
}

export function feedPostsFromInstagramReelsPage(
  page: InstagramReelsPage,
): FeedPost[] {
  return page.items.map(feedPostFromInstagramReel);
}

/**
 * Validate a post read back from the JSON cache. Anything malformed is
 * dropped rather than crashing the feed; never trust stored data blindly.
 */
export function normalizeStoredFeedPost(
  value: unknown,
  index = 0,
): FeedPost | null {
  const record = asRecord(value);
  if (!record) return null;
  const platform = record.platform;
  if (platform !== "instagram" && platform !== "tiktok") return null;
  const author = normalizeAuthor(record.author);
  const rawMedia = Array.isArray(record.media) ? record.media : [];
  const media: FeedPostMedia[] = [];
  const seenMedia = new Set<string>();
  rawMedia.forEach((entry, mediaIndex) => {
    const normalized = normalizeFeedMedia(entry, cleanString(record.id), mediaIndex);
    if (!normalized) return;
    const unique = seenMedia.has(normalized.id)
      ? `${normalized.id}-${mediaIndex}`
      : normalized.id;
    if (seenMedia.has(unique)) return;
    seenMedia.add(unique);
    media.push({ ...normalized, id: unique });
  });
  // TikTok oEmbed can lack a poster, so a text/link-only TikTok post is
  // valid; every other platform needs at least one media item.
  if (media.length === 0 && platform !== "tiktok") return null;
  const sourceRef = optionalText(record.sourceRef);
  const id = cleanString(record.id) || sourceRef || `${platform}-${index}`;
  const post: FeedPost = {
    id,
    platform,
    author,
    caption: optionalText(record.caption) ?? "",
    media,
  };
  if (sourceRef !== null) post.sourceRef = sourceRef;
  const likeCount = nonNegativeInt(record.likeCount);
  if (likeCount !== undefined) post.likeCount = likeCount;
  const commentCount = nonNegativeInt(record.commentCount);
  if (commentCount !== undefined) post.commentCount = commentCount;
  const viewCount = nonNegativeInt(record.viewCount);
  if (viewCount !== undefined) post.viewCount = viewCount;
  const takenAt = optionalTimestamp(record.takenAt);
  if (takenAt !== undefined) post.takenAt = takenAt;
  const permalink = httpUrl(record.permalink);
  if (permalink !== null) post.permalink = permalink;
  const shortcode = optionalText(record.shortcode);
  if (shortcode !== null) post.shortcode = shortcode;
  if (record.isReel === true) post.isReel = true;
  return post;
}

export function normalizeStoredFeedPage(raw: unknown): FeedPage {
  const record = asRecord(raw);
  const rawItems = Array.isArray(raw)
    ? raw
    : record && Array.isArray(record.items)
      ? record.items
      : [];
  const items: FeedPost[] = [];
  const seen = new Set<string>();
  rawItems.forEach((entry, index) => {
    const post = normalizeStoredFeedPost(entry, index);
    if (!post) return;
    const key = feedPostKey(post);
    if (seen.has(key)) return;
    seen.add(key);
    items.push(post);
  });
  const cursorRaw = record?.nextCursor ?? record?.next_cursor;
  const nextCursor =
    typeof cursorRaw === "string" && cursorRaw.trim() !== ""
      ? cursorRaw.trim()
      : null;
  return { items, nextCursor };
}

/**
 * Copy the newest avatar URL of each author onto their other posts.
 *
 * Instagram's avatar links are signed and expire. Older scrollback posts keep
 * the link they were loaded with, so without this a refresh would repair only
 * the posts that happen to be on the first page. Returns the same array when
 * nothing changed.
 */
export function withFreshAuthorAvatars(
  posts: readonly FeedPost[],
  fresh: readonly FeedPost[],
): FeedPost[] {
  const urls = new Map<string, string>();
  for (const post of fresh) {
    if (post.author.avatarUrl) {
      urls.set(`${post.platform}:${post.author.id}`, post.author.avatarUrl);
    }
  }
  let changed = false;
  const next = posts.map((post) => {
    const url = urls.get(`${post.platform}:${post.author.id}`);
    if (!url || url === post.author.avatarUrl) return post;
    changed = true;
    return { ...post, author: { ...post.author, avatarUrl: url } };
  });
  return changed ? next : (posts as FeedPost[]);
}

function mediaUrlsChanged(
  previous: readonly FeedPostMedia[],
  fresh: readonly FeedPostMedia[],
): boolean {
  if (previous.length !== fresh.length) return true;
  for (let index = 0; index < previous.length; index += 1) {
    const a = previous[index];
    const b = fresh[index];
    if (!a || !b) return true;
    if (
      a.url !== b.url ||
      a.videoUrl !== b.videoUrl ||
      (a.streamUrl ?? null) !== (b.streamUrl ?? null)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Keep an existing post (and its order) but adopt freshly fetched media URLs
 * and permalinks. Signed CDN URLs expire and older posts loaded before the
 * media proxy must pick up the new stable stream URL when they reappear.
 */
export function withFreshFeedMedia(
  posts: readonly FeedPost[],
  fresh: readonly FeedPost[],
): FeedPost[] {
  if (posts.length === 0 || fresh.length === 0) return posts as FeedPost[];
  const byKey = new Map<string, FeedPost>();
  for (const post of fresh) byKey.set(feedPostKey(post), post);
  let changed = false;
  const next = posts.map((post) => {
    const incoming = byKey.get(feedPostKey(post));
    if (!incoming) return post;
    const mediaChanged = mediaUrlsChanged(post.media, incoming.media);
    const permalinkChanged =
      (incoming.permalink ?? null) !== (post.permalink ?? null) ||
      (incoming.shortcode ?? null) !== (post.shortcode ?? null);
    if (!mediaChanged && !permalinkChanged) return post;
    changed = true;
    const merged: FeedPost = { ...post };
    if (mediaChanged) merged.media = incoming.media;
    if (incoming.permalink) merged.permalink = incoming.permalink;
    if (incoming.shortcode) merged.shortcode = incoming.shortcode;
    return merged;
  });
  return changed ? next : (posts as FeedPost[]);
}

/** Append new posts while keeping the pool order stable and keys unique. */
export function mergeFeedPosts(
  existing: readonly FeedPost[],
  incoming: readonly FeedPost[],
): FeedPost[] {
  const seen = new Set(existing.map(feedPostKey));
  const next = [...existing];
  let changed = false;
  for (const post of incoming) {
    const key = feedPostKey(post);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(post);
    changed = true;
  }
  return changed ? next : (existing as FeedPost[]);
}

/** Aspect ratio for a feed card, clamped so a post never fills a screen. */
export function feedMediaAspect(
  media: FeedPostMedia | null | undefined,
): number {
  if (!media || !media.width || !media.height) return 1;
  const ratio = media.width / media.height;
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  return Math.min(1.91, Math.max(0.6, ratio));
}

/** Platform name shown on cards and in settings; kept in one place. */
export function feedPlatformLabelKey(
  platform: FeedPlatform,
): "experimental.mixed.platformInstagram" | "experimental.mixed.platformTiktok" {
  return platform === "tiktok"
    ? "experimental.mixed.platformTiktok"
    : "experimental.mixed.platformInstagram";
}
