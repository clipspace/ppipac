/**
 * Pure helpers for the experimental feed's Instagram Stories tray and viewer.
 *
 * The bridge contract is `{ status: "ok", tray: StoriesTrayItem[], fetched_at }`
 * and the client is read-only: stories are never marked seen on Instagram.
 * Everything that can be decided without a renderer — payload normalization,
 * tray filtering, local seen history, viewer navigation, item timing, tap
 * zones and cache selection — lives here so it can be unit tested in Node.
 */

import {
  instagramRelativeTime,
  normalizeInstagramAuthor,
} from "./experimental-instagram";
import type {
  InstagramStoriesPage,
  InstagramStoriesTrayItem,
  InstagramStoryItem,
  InstagramStoryMediaType,
} from "./types";

/** Images stay on screen for five seconds, like Instagram's default. */
export const STORY_IMAGE_DURATION_MS = 5_000;
/** Progress fallback when a video did not carry `duration_ms`. */
export const STORY_VIDEO_FALLBACK_DURATION_MS = 15_000;

/** Left/right thirds of the viewer navigate; the middle toggles pause. */
export const STORY_TAP_LEFT_RATIO = 1 / 3;
export const STORY_TAP_RIGHT_RATIO = 2 / 3;

/** Downward drag distance / velocity that dismisses the viewer. */
export const STORY_SWIPE_CLOSE_DISTANCE = 90;
export const STORY_SWIPE_CLOSE_VELOCITY = 0.9;

/** Horizontal story swipe: distance (dp) or flick velocity (dp/s). */
export const STORY_SWIPE_NAV_DISTANCE = 60;
export const STORY_SWIPE_NAV_VELOCITY = 500;
/** Vertical travel must stay below this share of the horizontal travel. */
export const STORY_SWIPE_VERTICAL_RATIO = 1.25;
/** Drag resistance when there is no previous story in that direction. */
export const STORY_SWIPE_EDGE_RESISTANCE = 0.3;

/** Local seen history: 24 hours, capped so the JSON stays small. */
export const STORIES_SEEN_STORAGE_KEY = "feed.storiesSeen.v1";
export const STORIES_SEEN_TTL_MS = 24 * 60 * 60 * 1000;
export const STORIES_SEEN_LIMIT = 3_000;

/** Stories tray cache: stale-while-revalidate with a 10 minute TTL. */
export const STORIES_CACHE_STORAGE_KEY = "ppipac.feedStoriesCache.v1";
export const FEED_STORIES_CACHE_TTL_MS = 10 * 60 * 1000;
export const FEED_STORIES_CACHE_MAX_ENTRIES = 12;

export type StoriesSeenMap = Record<string, number>;

export interface StoriesCacheEntry {
  accountId: string;
  tray: InstagramStoriesTrayItem[];
  /** Epoch milliseconds when the tray was fetched. */
  fetchedAt: number;
}

export type StoriesCacheMap = Record<string, StoriesCacheEntry>;

export interface StoriesCacheLookup {
  status: "fresh" | "stale" | "miss";
  entry: StoriesCacheEntry | null;
}

export interface StoryPosition {
  userIndex: number;
  itemIndex: number;
}

export type StoryNextStep =
  | { done: true }
  | { done: false; position: StoryPosition };

export type StoryTapAction = "previous" | "next" | "toggle";
export type StorySwipeDirection = "previous" | "next" | "none";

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

/**
 * Story profile pictures are shown over the media, so only absolute https URLs
 * are accepted; legacy http CDN links are upgraded in place and malformed,
 * credential-bearing or non-http URLs are dropped.
 */
export function storyAvatarUrl(value: unknown): string | null {
  const next = optionalText(value);
  if (next === null) return null;
  const match = /^https?:\/\/([^/?#\s]+)/i.exec(next);
  if (!match) return null;
  const authority = match[1] ?? "";
  if (
    !authority ||
    authority.includes("@") ||
    /[\s<>"']/.test(next)
  ) {
    return null;
  }
  return next.replace(/^http:\/\//i, "https://");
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

function optionalCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return null;
}

/** Story timestamps arrive as epoch seconds; millisecond values are normalized. */
function timestampSeconds(value: unknown): number | null {
  const numeric = positiveNumber(value);
  if (numeric === null) return null;
  if (numeric >= 1_000_000_000_000) return Math.round(numeric / 1000);
  return numeric;
}

function normalizeStoryMediaType(value: unknown): InstagramStoryMediaType | null {
  if (value === "image" || value === "video") return value;
  return null;
}

export function normalizeInstagramStoryItem(
  value: unknown,
  fallbackId = "story",
): InstagramStoryItem | null {
  const record = asRecord(value);
  if (!record) return null;
  const mediaType = normalizeStoryMediaType(record.media_type);
  if (!mediaType) return null;
  const url = httpUrl(record.url);
  if (!url) return null;
  const id =
    cleanString(record.id) ||
    cleanString(record.pk) ||
    `${fallbackId}-${cleanString(record.taken_at) || "item"}`;
  return {
    id,
    pk: optionalText(record.pk),
    media_type: mediaType,
    url,
    thumbnail_url: httpUrl(record.thumbnail_url),
    width: positiveNumber(record.width),
    height: positiveNumber(record.height),
    duration_ms: optionalCount(record.duration_ms),
    taken_at: timestampSeconds(record.taken_at),
    expiring_at: timestampSeconds(record.expiring_at),
    has_audio: record.has_audio === true,
  };
}

/**
 * Normalize one tray entry. Entries whose items are all malformed or empty
 * (the bridge's fallback-unavailable case) are dropped so the tray never shows
 * a dead ring.
 */
export function normalizeInstagramStoriesTrayItem(
  value: unknown,
  index = 0,
): InstagramStoriesTrayItem | null {
  const record = asRecord(value);
  if (!record) return null;
  const rawUser = asRecord(record.user);
  if (!rawUser) return null;
  if (!cleanString(rawUser.username) && !cleanString(rawUser.pk)) return null;
  const author = normalizeInstagramAuthor(rawUser);
  const user = {
    ...author,
    avatar_url: storyAvatarUrl(author.avatar_url),
  };
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items: InstagramStoryItem[] = [];
  const seen = new Set<string>();
  rawItems.forEach((entry, itemIndex) => {
    const item = normalizeInstagramStoryItem(
      entry,
      `story-${user.pk || user.username}-${index}-${itemIndex}`,
    );
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    items.push(item);
  });
  if (items.length === 0) return null;
  const itemTaken = items
    .map((item) => item.taken_at)
    .filter((entry): entry is number => entry !== null);
  const itemExpiring = items
    .map((item) => item.expiring_at)
    .filter((entry): entry is number => entry !== null);
  const latestTaken =
    timestampSeconds(record.latest_taken_at) ??
    (itemTaken.length > 0 ? Math.max(...itemTaken) : null);
  const expiring =
    timestampSeconds(record.expiring_at) ??
    (itemExpiring.length > 0 ? Math.min(...itemExpiring) : null);
  const mediaCount = optionalCount(record.media_count);
  return {
    user,
    latest_taken_at: latestTaken,
    expiring_at: expiring,
    media_count: mediaCount !== null && mediaCount > 0 ? mediaCount : items.length,
    seen_count: optionalCount(record.seen_count) ?? 0,
    items,
  };
}

export function normalizeInstagramStoriesPage(
  raw: unknown,
): InstagramStoriesPage {
  const record = asRecord(raw);
  const rawTray = Array.isArray(raw)
    ? raw
    : Array.isArray(record?.tray)
      ? (record.tray as unknown[])
      : [];
  const tray: InstagramStoriesTrayItem[] = [];
  const seen = new Set<string>();
  rawTray.forEach((entry, index) => {
    const normalized = normalizeInstagramStoriesTrayItem(entry, index);
    if (!normalized) return;
    const key = normalized.user.pk || normalized.user.username;
    if (seen.has(key)) return;
    seen.add(key);
    tray.push(normalized);
  });
  return {
    tray,
    fetched_at: optionalText(record?.fetched_at),
  };
}

/* ------------------------------------------------------------ local seen state */

export function storySeenKey(accountId: string, itemId: string): string {
  const id = cleanString(itemId);
  if (!id) return "";
  const scope = cleanString(accountId) || "none";
  return `${scope}:${id}`;
}

function validSeenTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Drop expired/old entries and cap the map, keeping the newest timestamps. */
export function pruneStoriesSeen(
  map: StoriesSeenMap,
  nowMs: number = Date.now(),
  options: { ttlMs?: number; limit?: number } = {},
): StoriesSeenMap {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const ttl =
    typeof options.ttlMs === "number" &&
    Number.isFinite(options.ttlMs) &&
    options.ttlMs > 0
      ? options.ttlMs
      : STORIES_SEEN_TTL_MS;
  const limit =
    typeof options.limit === "number" &&
    Number.isFinite(options.limit) &&
    options.limit > 0
      ? Math.floor(options.limit)
      : STORIES_SEEN_LIMIT;
  const entries = Object.entries(map ?? {})
    .map(([key, seenAt]) => [key.trim(), seenAt] as const)
    .filter(([key, seenAt]) => {
      if (!key || !validSeenTimestamp(seenAt)) return false;
      const age = now - seenAt;
      return age >= 0 && age < ttl;
    });
  entries.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  const kept = entries.length > limit ? entries.slice(entries.length - limit) : entries;
  const next: StoriesSeenMap = {};
  for (const [key, seenAt] of kept) next[key] = seenAt;
  return next;
}

export function parseStoriesSeen(
  raw: string | null | undefined,
  nowMs: number = Date.now(),
): StoriesSeenMap {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const map: StoriesSeenMap = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      map[key] = value;
    }
  }
  return pruneStoriesSeen(map, nowMs);
}

export function serializeStoriesSeen(map: StoriesSeenMap): string {
  return JSON.stringify(map ?? {});
}

export function markStoriesSeen(
  map: StoriesSeenMap,
  accountId: string,
  itemIds: readonly string[],
  nowMs: number = Date.now(),
): StoriesSeenMap {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const next: StoriesSeenMap = { ...(map ?? {}) };
  for (const itemId of itemIds) {
    const key = storySeenKey(accountId, itemId);
    if (!key) continue;
    next[key] = now;
  }
  return pruneStoriesSeen(next, now);
}

export function isStoryItemSeen(
  map: StoriesSeenMap,
  accountId: string,
  itemId: string,
  nowMs: number = Date.now(),
): boolean {
  const key = storySeenKey(accountId, itemId);
  if (!key) return false;
  const seenAt = map?.[key];
  if (!validSeenTimestamp(seenAt)) return false;
  const age = nowMs - seenAt;
  return age >= 0 && age < STORIES_SEEN_TTL_MS;
}

/** A user's ring dims only after every item in their tray is locally seen. */
export function isStoryUserSeen(
  entry: Pick<InstagramStoriesTrayItem, "items">,
  accountId: string,
  map: StoriesSeenMap,
  nowMs: number = Date.now(),
): boolean {
  if (!entry || !Array.isArray(entry.items) || entry.items.length === 0) {
    return false;
  }
  return entry.items.every((item) =>
    isStoryItemSeen(map, accountId, item.id, nowMs),
  );
}

/** First tray user with unseen items; falls back to 0, or -1 for an empty tray. */
export function firstUnseenStoryUserIndex(
  tray: readonly InstagramStoriesTrayItem[],
  accountId: string,
  map: StoriesSeenMap,
  nowMs: number = Date.now(),
): number {
  if (!Array.isArray(tray) || tray.length === 0) return -1;
  const index = tray.findIndex(
    (entry) => !isStoryUserSeen(entry, accountId, map, nowMs),
  );
  return index >= 0 ? index : 0;
}

/* ----------------------------------------------------------- viewer navigation */

function nonEmptyUserIndices(
  tray: readonly InstagramStoriesTrayItem[],
): number[] {
  const indices: number[] = [];
  tray.forEach((entry, index) => {
    if (entry && Array.isArray(entry.items) && entry.items.length > 0) {
      indices.push(index);
    }
  });
  return indices;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const floor = Math.floor(value);
  if (floor < min) return min;
  if (floor > max) return max;
  return floor;
}

/**
 * Opening a tray avatar starts at that user's first locally-unseen item; if
 * all their items are already seen, it starts from the beginning.
 */
export function storyStartPosition(
  tray: readonly InstagramStoriesTrayItem[],
  accountId: string,
  userIndex: number,
  map: StoriesSeenMap,
  nowMs: number = Date.now(),
): StoryPosition {
  if (!Array.isArray(tray) || tray.length === 0) {
    return { userIndex: 0, itemIndex: 0 };
  }
  const safeUser = clampInt(userIndex, 0, tray.length - 1);
  const items: InstagramStoryItem[] = Array.isArray(tray[safeUser]?.items)
    ? tray[safeUser]!.items
    : [];
  if (items.length === 0) return { userIndex: safeUser, itemIndex: 0 };
  const firstUnseen = items.findIndex(
    (item: InstagramStoryItem) =>
      !isStoryItemSeen(map, accountId, item.id, nowMs),
  );
  return {
    userIndex: safeUser,
    itemIndex: firstUnseen >= 0 ? firstUnseen : 0,
  };
}

export function storyNextPosition(
  tray: readonly InstagramStoriesTrayItem[],
  position: StoryPosition,
): StoryNextStep {
  if (!Array.isArray(tray) || tray.length === 0) return { done: true };
  const users = nonEmptyUserIndices(tray);
  if (users.length === 0) return { done: true };
  const currentUser = clampInt(position?.userIndex ?? 0, 0, tray.length - 1);
  const items = Array.isArray(tray[currentUser]?.items)
    ? tray[currentUser]!.items
    : [];
  const currentItem = clampInt(
    position?.itemIndex ?? 0,
    0,
    Math.max(0, items.length - 1),
  );
  if (items.length === 0) {
    const nextUser = users.find((index) => index > currentUser);
    return nextUser === undefined
      ? { done: true }
      : { done: false, position: { userIndex: nextUser, itemIndex: 0 } };
  }
  if (currentItem + 1 < items.length) {
    return {
      done: false,
      position: { userIndex: currentUser, itemIndex: currentItem + 1 },
    };
  }
  const nextUser = users.find((index) => index > currentUser);
  return nextUser === undefined
    ? { done: true }
    : { done: false, position: { userIndex: nextUser, itemIndex: 0 } };
}

/** Previous item, crossing into the previous user's last item. Clamps at start. */
export function storyPreviousPosition(
  tray: readonly InstagramStoriesTrayItem[],
  position: StoryPosition,
): StoryPosition {
  if (!Array.isArray(tray) || tray.length === 0) {
    return { userIndex: 0, itemIndex: 0 };
  }
  const users = nonEmptyUserIndices(tray);
  const currentUser = clampInt(position?.userIndex ?? 0, 0, tray.length - 1);
  const items = Array.isArray(tray[currentUser]?.items)
    ? tray[currentUser]!.items
    : [];
  if (items.length === 0) {
    const previousUser = [...users].reverse().find((index) => index < currentUser);
    if (previousUser === undefined) return { userIndex: 0, itemIndex: 0 };
    const prevItems = tray[previousUser]?.items ?? [];
    return {
      userIndex: previousUser,
      itemIndex: Math.max(0, prevItems.length - 1),
    };
  }
  const currentItem = clampInt(
    position?.itemIndex ?? 0,
    0,
    Math.max(0, items.length - 1),
  );
  if (currentItem > 0) {
    return { userIndex: currentUser, itemIndex: currentItem - 1 };
  }
  const previousUser = [...users].reverse().find((index) => index < currentUser);
  if (previousUser === undefined) {
    return { userIndex: currentUser, itemIndex: 0 };
  }
  const prevItems = tray[previousUser]?.items ?? [];
  return {
    userIndex: previousUser,
    itemIndex: Math.max(0, prevItems.length - 1),
  };
}

/** The neighbouring person with stories, or null at either end of the tray. */
export function storyAdjacentUserIndex(
  tray: readonly InstagramStoriesTrayItem[],
  userIndex: number,
  direction: "next" | "previous",
): number | null {
  const users = nonEmptyUserIndices(tray);
  const target =
    direction === "next"
      ? users.find((index) => index > userIndex)
      : [...users].reverse().find((index) => index < userIndex);
  return target ?? null;
}

/* --------------------------------------------------------------- timing & input */

export function storyItemDurationMs(
  item: Pick<InstagramStoryItem, "media_type" | "duration_ms"> | null | undefined,
): number {
  if (!item) return STORY_IMAGE_DURATION_MS;
  if (item.media_type === "video") {
    if (
      typeof item.duration_ms === "number" &&
      Number.isFinite(item.duration_ms) &&
      item.duration_ms > 0
    ) {
      return Math.round(item.duration_ms);
    }
    return STORY_VIDEO_FALLBACK_DURATION_MS;
  }
  return STORY_IMAGE_DURATION_MS;
}

export function storyProgress(elapsedMs: number, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  return Math.min(1, Math.max(0, elapsedMs / durationMs));
}

export function storyRemainingMs(elapsedMs: number, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  return Math.max(0, durationMs - elapsed);
}

export function storyTapAction(x: number, width: number): StoryTapAction {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(x)) {
    return "toggle";
  }
  if (x < width * STORY_TAP_LEFT_RATIO) return "previous";
  if (x > width * STORY_TAP_RIGHT_RATIO) return "next";
  return "toggle";
}

export function storySwipeShouldClose(
  dy: number,
  vy: number,
  thresholdDistance: number = STORY_SWIPE_CLOSE_DISTANCE,
  thresholdVelocity: number = STORY_SWIPE_CLOSE_VELOCITY,
): boolean {
  if (Number.isFinite(dy) && dy >= thresholdDistance) return true;
  return (
    Number.isFinite(dy) &&
    dy > 0 &&
    Number.isFinite(vy) &&
    vy >= thresholdVelocity
  );
}

/**
 * Resolve a horizontal story swipe from the release gesture. Swipe left is the
 * next story/user, swipe right is the previous one; mostly-vertical gestures
 * stay reserved for swipe-down dismissal. Velocity is in dp/s.
 */
export function storySwipeNavigation(
  dx: number,
  dy: number,
  vx: number = 0,
  vy: number = 0,
  thresholdDistance: number = STORY_SWIPE_NAV_DISTANCE,
  thresholdVelocity: number = STORY_SWIPE_NAV_VELOCITY,
  verticalRatio: number = STORY_SWIPE_VERTICAL_RATIO,
): StorySwipeDirection {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return "none";
  const distance =
    Number.isFinite(thresholdDistance) && thresholdDistance > 0
      ? thresholdDistance
      : STORY_SWIPE_NAV_DISTANCE;
  const velocity =
    Number.isFinite(thresholdVelocity) && thresholdVelocity > 0
      ? thresholdVelocity
      : STORY_SWIPE_NAV_VELOCITY;
  const ratio =
    Number.isFinite(verticalRatio) && verticalRatio > 0
      ? verticalRatio
      : STORY_SWIPE_VERTICAL_RATIO;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDy > 0 && absDy * ratio > absDx) return "none";
  if (absDx >= distance) return dx < 0 ? "next" : "previous";
  const speedX = Number.isFinite(vx) ? vx : 0;
  const speedY = Number.isFinite(vy) ? vy : 0;
  const absSpeedX = Math.abs(speedX);
  if (absSpeedX < velocity) return "none";
  if (Math.abs(speedY) > 0 && Math.abs(speedY) * ratio > absSpeedX) {
    return "none";
  }
  if (absDx >= 10 && Math.sign(dx) !== Math.sign(speedX)) return "none";
  return speedX < 0 ? "next" : "previous";
}

/** Finger-following horizontal offset with rubber banding at the start edge. */
export function storySwipeDragOffset(
  dx: number,
  hasTarget: boolean,
  edgeResistance: number = STORY_SWIPE_EDGE_RESISTANCE,
): number {
  if (!Number.isFinite(dx)) return 0;
  if (hasTarget) return dx;
  const resistance =
    Number.isFinite(edgeResistance) && edgeResistance > 0 && edgeResistance <= 1
      ? edgeResistance
      : STORY_SWIPE_EDGE_RESISTANCE;
  return dx * resistance;
}

export function storyOpenUrl(
  user: Pick<{ username: string }, "username"> | null | undefined,
  item: Pick<InstagramStoryItem, "id" | "pk"> | null | undefined,
): string {
  const username =
    (typeof user?.username === "string" ? user.username.trim() : "").replace(
      /^@+/,
      "",
    ) || "instagram";
  const id =
    (typeof item?.pk === "string" && item.pk.trim()) ||
    (typeof item?.id === "string" && item.id.trim()) ||
    "";
  return `https://www.instagram.com/stories/${encodeURIComponent(
    username,
  )}/${encodeURIComponent(id)}/`;
}

export function storyRelativeTime(
  timestampSecondsValue: number | null | undefined,
): string {
  if (
    typeof timestampSecondsValue !== "number" ||
    !Number.isFinite(timestampSecondsValue) ||
    timestampSecondsValue <= 0
  ) {
    return "";
  }
  return instagramRelativeTime(String(timestampSecondsValue));
}

/* --------------------------------------------------------------- tray cache */

export function parseStoriesCacheMap(
  raw: string | null | undefined,
): StoriesCacheMap {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const map: StoriesCacheMap = {};
  for (const [fallbackKey, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    const record = asRecord(value);
    if (!record) continue;
    const accountId =
      cleanString(record.accountId) || cleanString(fallbackKey);
    if (!accountId) continue;
    const fetchedAt =
      typeof record.fetchedAt === "number" && Number.isFinite(record.fetchedAt)
        ? record.fetchedAt
        : NaN;
    if (!Number.isFinite(fetchedAt) || fetchedAt < 0) continue;
    if (!Array.isArray(record.tray)) continue;
    const tray = normalizeInstagramStoriesPage({ tray: record.tray }).tray;
    map[accountId] = { accountId, tray, fetchedAt };
  }
  return map;
}

export function serializeStoriesCacheMap(map: StoriesCacheMap): string {
  return JSON.stringify(map ?? {});
}

export function selectStoriesCacheEntry(
  map: StoriesCacheMap,
  accountId: string,
  nowMs: number,
  ttlMs: number = FEED_STORIES_CACHE_TTL_MS,
): StoriesCacheLookup {
  const key = cleanString(accountId);
  if (!key) return { status: "miss", entry: null };
  const entry = map?.[key];
  if (!entry) return { status: "miss", entry: null };
  const ttl =
    typeof ttlMs === "number" && Number.isFinite(ttlMs) && ttlMs > 0
      ? ttlMs
      : FEED_STORIES_CACHE_TTL_MS;
  const age = nowMs - entry.fetchedAt;
  const fresh = Number.isFinite(age) && age >= 0 && age < ttl;
  return { status: fresh ? "fresh" : "stale", entry };
}

export function putStoriesCacheEntry(
  map: StoriesCacheMap,
  accountId: string,
  tray: readonly InstagramStoriesTrayItem[],
  fetchedAt: number,
  maxEntries: number = FEED_STORIES_CACHE_MAX_ENTRIES,
): StoriesCacheMap {
  const key = cleanString(accountId);
  if (!key) return map ?? {};
  const time = Number.isFinite(fetchedAt) ? fetchedAt : Date.now();
  const next: StoriesCacheMap = {
    ...(map ?? {}),
    [key]: {
      accountId: key,
      tray: tray.map((entry) => ({ ...entry })),
      fetchedAt: time,
    },
  };
  const cap =
    typeof maxEntries === "number" &&
    Number.isFinite(maxEntries) &&
    maxEntries > 0
      ? Math.floor(maxEntries)
      : FEED_STORIES_CACHE_MAX_ENTRIES;
  const entries = Object.values(next);
  if (entries.length <= cap) return next;
  entries
    .sort((a, b) => a.fetchedAt - b.fetchedAt)
    .slice(0, entries.length - cap)
    .forEach((entry) => {
      delete next[entry.accountId];
    });
  return next;
}
