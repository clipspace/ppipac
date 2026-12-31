/**
 * Pure helpers for the experimental in-app Instagram feed and reels.
 *
 * The server contract is read-only v1: pages arrive as `{ items, next_cursor }`
 * and media URLs point straight at Instagram's CDN. Everything that can be
 * decided without a renderer lives here — payload normalization, cursor
 * handling, feature gating and honest error copy — so the screens stay thin
 * and the edge cases can be tested directly.
 */

import { formatRelativeTime } from "./format";
import { pickStreamUrl } from "./media-playback";
import type {
  BridgeAccount,
  InstagramAuthor,
  InstagramFeedItem,
  InstagramFeedMedia,
  InstagramFeedMediaKind,
  InstagramFeedPage,
  InstagramReelItem,
  InstagramReelsPage,
} from "./types";

export const INSTAGRAM_SESSION_EXPIRED =
  "Instagram session expired — reconnect in Accounts";
export const INSTAGRAM_FEED_UNAVAILABLE =
  "Experimental feed isn't available yet";
export const INSTAGRAM_REELS_UNAVAILABLE =
  "Instagram reels aren't available yet";
export const INSTAGRAM_STORIES_UNAVAILABLE =
  "Instagram stories aren't available yet";
export const INSTAGRAM_PERSONAL_SESSION_REQUIRED =
  "Instagram feed needs a personal Instagram login — sign in to Instagram in Accounts.";
export const INSTAGRAM_RATE_LIMITED =
  "Instagram is rate limiting requests. Try again shortly.";
export const INSTAGRAM_OFFLINE =
  "The server cannot be reached. Check your connection and try again.";
export const INSTAGRAM_GENERIC_ERROR =
  "Couldn't load Instagram right now. Try again.";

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

/** Mirror the bridge's URL rule: only absolute http(s) leaves the app. */
function httpUrl(value: unknown): string | null {
  const next = optionalText(value);
  return next !== null && /^https?:\/\//i.test(next) ? next : null;
}

/** Timestamps are seconds/ISO strings; zero and negative mean "unknown". */
function optionalTimestamp(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? String(value) : null;
  }
  const text = optionalText(value);
  if (text === null) return null;
  if (/^-?\d+$/.test(text)) {
    const numeric = Number(text);
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
  }
  return text;
}

/** Non-negative integer counts; missing, negative and non-numeric become 0. */
export function instagramCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return 0;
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

export function normalizeInstagramAuthor(value: unknown): InstagramAuthor {
  const record = asRecord(value) ?? {};
  const username = cleanString(record.username).replace(/^@+/, "") || "instagram";
  const fullName = optionalText(record.full_name) ?? username;
  return {
    pk: cleanString(record.pk) || cleanString(record.id) || username,
    username,
    full_name: fullName,
    avatar_url:
      httpUrl(record.avatar_url) ?? httpUrl(record.profile_pic_url),
  };
}

function normalizeMedia(
  value: unknown,
  feedId: string,
  index: number,
): InstagramFeedMedia | null {
  const record = asRecord(value);
  if (!record) return null;
  const kind: InstagramFeedMediaKind =
    record.kind === "video" ? "video" : "photo";
  const url = httpUrl(record.url);
  const videoUrl = httpUrl(record.video_url);
  if (!url && !videoUrl) return null;
  const streamUrl = pickStreamUrl(record);
  const media: InstagramFeedMedia = {
    id: cleanString(record.id) || `${feedId}-m${index}`,
    kind,
    url,
    width: positiveNumber(record.width),
    height: positiveNumber(record.height),
    video_url: videoUrl,
    duration_ms: optionalCount(record.duration_ms),
  };
  if (streamUrl) {
    media.stream_url = streamUrl;
    media.media_proxy_url = streamUrl;
  }
  const shortcode = optionalText(record.shortcode);
  if (shortcode) media.shortcode = shortcode;
  const mediaId = optionalText(record.media_id);
  if (mediaId) media.media_id = mediaId;
  return media;
}

function feedKind(
  raw: unknown,
  media: readonly InstagramFeedMedia[],
): InstagramFeedItem["kind"] {
  if (raw === "photo" || raw === "video" || raw === "carousel") return raw;
  if (media.length > 1) return "carousel";
  return media[0]?.kind === "video" ? "video" : "photo";
}

export function normalizeInstagramFeedItem(
  value: unknown,
  index = 0,
): InstagramFeedItem | null {
  const record = asRecord(value);
  if (!record) return null;
  const author = normalizeInstagramAuthor(record.author);
  const takenAt =
    optionalTimestamp(record.taken_at) ?? optionalTimestamp(record.timestamp);
  const id =
    cleanString(record.id) ||
    `feed-${author.username}-${takenAt ?? "unknown"}-${index}`;
  const rawMedia = Array.isArray(record.media) ? record.media : [];
  const media: InstagramFeedMedia[] = [];
  const seenMedia = new Set<string>();
  rawMedia.forEach((entry, mediaIndex) => {
    const normalized = normalizeMedia(entry, id, mediaIndex);
    if (!normalized || seenMedia.has(normalized.id)) return;
    seenMedia.add(normalized.id);
    media.push(normalized);
  });
  if (media.length === 0) return null;
  const item: InstagramFeedItem = {
    id,
    kind: feedKind(record.kind, media),
    caption: optionalText(record.caption) ?? "",
    author,
    taken_at: takenAt,
    like_count: instagramCount(record.like_count),
    comment_count: instagramCount(record.comment_count),
    media,
  };
  if (optionalCount(record.like_count) === null) item.like_count_unknown = true;
  if (optionalCount(record.comment_count) === null) {
    item.comment_count_unknown = true;
  }
  const shortcode = optionalText(record.shortcode);
  if (shortcode) item.shortcode = shortcode;
  const mediaId = optionalText(record.media_id);
  if (mediaId) item.media_id = mediaId;
  const permalink = httpUrl(record.permalink);
  if (permalink) item.permalink = permalink;
  const itemStream = pickStreamUrl(record);
  if (itemStream) {
    item.stream_url = itemStream;
    item.media_proxy_url = itemStream;
    if (!media.some((entry) => entry.stream_url)) {
      const target =
        media.find((entry) => entry.kind === "video") ?? media[0];
      if (target) {
        target.stream_url = itemStream;
        target.media_proxy_url = itemStream;
      }
    }
  }
  return item;
}

export function normalizeInstagramReelItem(
  value: unknown,
  index = 0,
): InstagramReelItem | null {
  const record = asRecord(value);
  if (!record) return null;
  const directVideoUrl = httpUrl(record.video_url);
  const streamUrl = pickStreamUrl(record);
  const videoUrl = directVideoUrl ?? streamUrl;
  if (!videoUrl) return null;
  const author = normalizeInstagramAuthor(record.author);
  const takenAt =
    optionalTimestamp(record.taken_at) ?? optionalTimestamp(record.timestamp);
  const id =
    cleanString(record.id) ||
    `reel-${author.username}-${takenAt ?? "unknown"}-${index}`;
  const item: InstagramReelItem = {
    id,
    caption: optionalText(record.caption) ?? "",
    author,
    taken_at: takenAt,
    play_count: instagramCount(record.play_count),
    like_count: instagramCount(record.like_count),
    video_url: videoUrl,
    thumbnail_url:
      httpUrl(record.thumbnail_url) ?? httpUrl(record.poster_url),
    width: positiveNumber(record.width),
    height: positiveNumber(record.height),
    duration_ms: optionalCount(record.duration_ms),
  };
  if (streamUrl) {
    item.stream_url = streamUrl;
    item.media_proxy_url = streamUrl;
  }
  const shortcode = optionalText(record.shortcode);
  if (shortcode) item.shortcode = shortcode;
  const permalink = httpUrl(record.permalink);
  if (permalink) item.permalink = permalink;
  if (optionalCount(record.like_count) === null) item.like_count_unknown = true;
  const commentCount = optionalCount(record.comment_count);
  if (commentCount !== null) item.comment_count = commentCount;
  const mediaId = optionalText(record.media_id);
  if (mediaId) item.media_id = mediaId;
  return item;
}

/**
 * A cursor is only useful when it is a non-empty string. Some servers encode
 * "no more pages" as `null`, `""` or the literal `"null"`; all mean the end.
 */
export function normalizeCursor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "null" || trimmed === "undefined") return null;
  return trimmed;
}

function rawItems(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const record = asRecord(raw);
  return record && Array.isArray(record.items) ? record.items : [];
}

function rawCursor(raw: unknown): unknown {
  if (Array.isArray(raw)) return null;
  const record = asRecord(raw);
  return record?.next_cursor ?? record?.nextCursor ?? null;
}

export function normalizeInstagramFeedPage(raw: unknown): InstagramFeedPage {
  const items: InstagramFeedItem[] = [];
  const seen = new Set<string>();
  rawItems(raw).forEach((entry, index) => {
    const item = normalizeInstagramFeedItem(entry, index);
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    items.push(item);
  });
  return { items, next_cursor: normalizeCursor(rawCursor(raw)) };
}

export function normalizeInstagramReelsPage(raw: unknown): InstagramReelsPage {
  const items: InstagramReelItem[] = [];
  const seen = new Set<string>();
  rawItems(raw).forEach((entry, index) => {
    const item = normalizeInstagramReelItem(entry, index);
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    items.push(item);
  });
  return { items, next_cursor: normalizeCursor(rawCursor(raw)) };
}

/** Append a page while keeping ids unique and the existing order stable. */
export function appendUniqueById<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * A page merge that cannot run forever on fidgety cursors: when every id in
 * the incoming page is already present, the returned cursor is null so the
 * list stops auto-loading instead of walking the same (or a shifting) cursor
 * indefinitely. A repeated cursor is also treated as the end.
 */
export interface InstagramPageMerge<T extends { id: string }> {
  items: T[];
  /** How many incoming items were not already present. */
  added: number;
  /** Cursor for the next page, or null when auto-loading must stop. */
  nextCursor: string | null;
}

export function mergeInstagramPage<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
  cursor: string | null,
  returnedCursor: string | null,
): InstagramPageMerge<T> {
  const items = appendUniqueById(existing, incoming);
  const added = items.length - existing.length;
  const next = normalizeCursor(returnedCursor);
  const current = normalizeCursor(cursor);
  // An empty page with a fresh cursor is not a duplicate page: leave the
  // cursor so a manual/continued load can walk past the gap. A non-empty page
  // whose ids were all present, a repeated cursor, or a null cursor ends it.
  const progressed = incoming.length === 0 || added > 0;
  const nextCursor =
    progressed && next !== null && next !== current ? next : null;
  return { items, added, nextCursor };
}

/** A disconnected account is no longer linked; error/connecting still are. */
export function isLinkedInstagramAccount(account: BridgeAccount): boolean {
  if (!account || typeof account !== "object") return false;
  return account.source === "instagram" && account.status !== "disconnected";
}

/**
 * Only a personal (user-session) Instagram account can browse feed/reels.
 * The Graph/bot account has no personal session and the bridge answers
 * `unsupported_capability`. Newer servers tag `mode`; when it is absent
 * (older server) fall back to the user-session capability shape: the Graph
 * bot advertises local polls, replies and typing, while the personal bridge
 * does not.
 */
export function isPersonalInstagramAccount(account: BridgeAccount): boolean {
  if (!isLinkedInstagramAccount(account)) return false;
  if (account.mode === "user") return true;
  if (account.mode === "bot") return false;
  const capabilities = account.capabilities as
    | BridgeAccount["capabilities"]
    | null
    | undefined;
  // A cached account from an older app build (or a stale hydration) may not
  // carry a capabilities object at all. Missing/unknown capabilities must not
  // crash the settings screen, and there is no evidence it is a bot account:
  // treat it as a personal session and let the bridge answer 409 honestly.
  if (!capabilities || typeof capabilities !== "object") return true;
  const userShape =
    !capabilities.local_polls &&
    !capabilities.replies &&
    !capabilities.typing;
  if (userShape) return true;
  // Source-default/bot-shaped capabilities are not proof of a Graph account:
  // older servers omit `mode`, and the mobile normalizer fills missing
  // capabilities from SOURCE_META.instagram (which advertises local_polls,
  // replies and typing: true), which used to disable "Open feed" forever for
  // a connected personal account. An explicitly tagged bot was rejected
  // above; a linked non-bot Instagram account passes here, and a real Graph
  // account still gets the honest 409 personal-session error from the bridge.
  // Non-Instagram sources never reach this branch (see isLinked above).
  return true;
}

/**
 * Whether an account can like Instagram media. Likes and saves need the
 * personal user session; a Graph/bot account is rejected with 501. Prefer the
 * server's `mode` tag, then fall back to the bot-shaped capability set so the
 * like affordance is hidden up front instead of after a failed request.
 */
export function instagramAccountSupportsLikes(
  account: BridgeAccount | null | undefined,
): boolean {
  if (!account || !isLinkedInstagramAccount(account)) return false;
  if (account.source !== "instagram") return false;
  if (account.mode === "user") return true;
  if (account.mode === "bot") return false;
  const capabilities = account.capabilities as
    | BridgeAccount["capabilities"]
    | null
    | undefined;
  if (!capabilities || typeof capabilities !== "object") return true;
  // Graph/bot accounts advertise local polls, replies and typing together;
  // user sessions do not advertise local polls and never advertise typing.
  if (capabilities.local_polls && capabilities.typing) return false;
  return true;
}

/** Prefer a connected personal Instagram account, otherwise the first one. */
export function pickInstagramAccount(
  accounts: readonly BridgeAccount[],
): BridgeAccount | null {
  const linked = accounts.filter(isPersonalInstagramAccount);
  return (
    linked.find((account) => account.status === "connected") ?? linked[0] ?? null
  );
}

export type InstagramGateReason =
  | "enabled"
  | "toggle-off"
  | "no-account"
  | "personal-session-required";

export interface InstagramFeatureGate {
  enabled: boolean;
  toggleOn: boolean;
  account: BridgeAccount | null;
  reason: InstagramGateReason;
}

/**
 * "Open feed" is enabled only when the experimental toggle is on and an
 * Instagram account is linked. The reason lets Settings say which one is
 * missing instead of showing a dead row.
 */
export function instagramFeatureGate(
  toggleOn: boolean,
  accounts: readonly BridgeAccount[],
): InstagramFeatureGate {
  const account = pickInstagramAccount(accounts);
  const anyLinked = accounts.some(isLinkedInstagramAccount);
  const enabled = toggleOn && account !== null;
  const reason: InstagramGateReason = !toggleOn
    ? "toggle-off"
    : !account
      ? anyLinked
        ? "personal-session-required"
        : "no-account"
      : "enabled";
  return { enabled, toggleOn, account, reason };
}

/** Parse the Instagram screen's `tab` route param; anything else opens Feed. */
export function parseInstagramTab(value: unknown): "feed" | "reels" {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw.trim().toLowerCase() === "reels"
    ? "reels"
    : "feed";
}

/** Whether the home action stack should show the direct Reels entry. */
export function reelsEntryVisible(
  toggleOn: boolean,
  accounts: readonly BridgeAccount[],
): boolean {
  return instagramFeatureGate(toggleOn, accounts).enabled;
}

export const INSTAGRAM_MAX_EMPTY_PAGE_HOPS = 10;

export interface InstagramPageWalkResult<T extends { id: string }>
  extends InstagramPageMerge<T> {
  /** How many requests this walk made, including empty pages hopped over. */
  hops: number;
}

/**
 * Fetch the next page from `cursor`, hopping over empty pages with a budget.
 *
 * `mergeInstagramPage` keeps a fresh cursor on an empty page so a manual
 * "Load more" can walk past a gap. That is only safe when the walk is bounded:
 * a server that keeps returning empty pages with shifting cursors would
 * otherwise make `onEndReached` request forever (and re-render on every page).
 * This helper stops when a page adds new items, the cursor ends or repeats,
 * the request is cancelled, or `maxEmptyPageHops` pages were fetched. The final
 * cursor is always null when the walk could not make progress, so auto-loading
 * ends instead of spinning.
 */
export async function walkInstagramNextPage<
  T extends { id: string },
  P extends { items: T[]; next_cursor: string | null },
>(
  existing: readonly T[],
  cursor: string | null,
  fetchPage: (cursor: string) => Promise<P>,
  options: {
    maxEmptyPageHops?: number;
    isCancelled?: () => boolean;
  } = {},
): Promise<InstagramPageWalkResult<T>> {
  const maxHops = Math.max(
    1,
    Math.floor(
      options.maxEmptyPageHops ?? INSTAGRAM_MAX_EMPTY_PAGE_HOPS,
    ),
  );
  let current = normalizeCursor(cursor);
  let merged: InstagramPageMerge<T> = {
    items: [...existing],
    added: 0,
    nextCursor: null,
  };
  let hops = 0;
  if (current === null) return { ...merged, hops };
  const seen = new Set<string>([current]);
  for (;;) {
    if (options.isCancelled?.()) {
      return { ...merged, nextCursor: null, hops };
    }
    const page = await fetchPage(current);
    hops += 1;
    if (options.isCancelled?.()) {
      return { ...merged, nextCursor: null, hops };
    }
    const step = mergeInstagramPage(
      merged.items,
      page.items,
      current,
      page.next_cursor,
    );
    merged = {
      items: step.items,
      added: merged.added + step.added,
      nextCursor: step.nextCursor,
    };
    if (step.added > 0) return { ...merged, hops };
    const next = normalizeCursor(page.next_cursor);
    if (
      next === null ||
      seen.has(next) ||
      merged.nextCursor === null ||
      hops >= maxHops
    ) {
      return { ...merged, nextCursor: null, hops };
    }
    seen.add(next);
    current = next;
  }
}

export type InstagramFeedKind = "feed" | "reels" | "stories";

/**
 * Turn any failure from the feed/reels endpoints into one honest sentence.
 * 401 means the stored Instagram session is gone; 404/502 (and 405/501) mean
 * this server or its bridge cannot provide the experimental endpoint yet.
 * `kind` keeps the unavailable copy specific to the tab that failed.
 */
export function instagramFeedError(
  error: unknown,
  kind: InstagramFeedKind = "feed",
): string {
  const record = asRecord(error);
  const status =
    record && typeof record.status === "number" ? record.status : null;
  const code =
    record && typeof record.code === "string" ? record.code.toLowerCase() : "";
  const message =
    record && typeof record.message === "string"
      ? record.message.toLowerCase()
      : "";
  const text = `${code} ${message}`;
  if (
    status === 401 ||
    /session[\s_-]*expired|login[\s_-]*required|checkpoint|signed out|not signed in/.test(
      text,
    )
  ) {
    return INSTAGRAM_SESSION_EXPIRED;
  }
  if (
    code === "unsupported_capability" ||
    (status === 409 &&
      /personal instagram|personal session|requires a personal/.test(text))
  ) {
    return INSTAGRAM_PERSONAL_SESSION_REQUIRED;
  }
  if (
    status === 429 ||
    code === "too_many_requests" ||
    code === "rate_limited"
  ) {
    return INSTAGRAM_RATE_LIMITED;
  }
  if (
    status === 404 ||
    status === 405 ||
    status === 501 ||
    status === 502 ||
    code === "not_found" ||
    code === "not_implemented" ||
    code === "bridge_unavailable" ||
    code === "unsupported_source"
  ) {
    if (kind === "reels") return INSTAGRAM_REELS_UNAVAILABLE;
    if (kind === "stories") return INSTAGRAM_STORIES_UNAVAILABLE;
    return INSTAGRAM_FEED_UNAVAILABLE;
  }
  if (status === 0) return INSTAGRAM_OFFLINE;
  return INSTAGRAM_GENERIC_ERROR;
}

/**
 * Label for a count that may be unknown: null means "leave it out". A reported
 * zero stays a zero, so "0" is only ever shown when Instagram really said so.
 */
export function knownCountLabel(
  value: number | null | undefined,
): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return compactInstagramCount(value);
}

/**
 * Views are only worth showing when positive. Instagram omits the play count
 * for many reels and a zero next to thousands of likes is simply wrong; a clip
 * that is playing right now cannot have zero views either.
 */
export function viewCountLabel(
  value: number | null | undefined,
): string | null {
  return typeof value === "number" && value > 0 ? knownCountLabel(value) : null;
}

/** Compact counts for meta rows: 999 stays 999, 12_400 becomes 12.4K. */
export function compactInstagramCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const rounded = Math.floor(value);
  const format = (amount: number, suffix: string): string => {
    const oneDecimal = Math.round(amount * 10) / 10;
    const text = Number.isInteger(oneDecimal)
      ? String(oneDecimal)
      : oneDecimal.toFixed(1);
    return `${text}${suffix}`;
  };
  if (rounded >= 1_000_000) return format(rounded / 1_000_000, "M");
  if (rounded >= 1_000) {
    // 999_950 would format as "1000K"; promote to the next suffix instead.
    if (Math.round((rounded / 1_000) * 10) >= 10_000) {
      return format(rounded / 1_000_000, "M");
    }
    return format(rounded / 1_000, "K");
  }
  return String(rounded);
}

/**
 * Feed and reel timestamps: seconds, milliseconds or ISO strings. Numeric zero
 * and negative values are treated as absent instead of rendering year 2000.
 */
export function instagramRelativeTime(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric) || numeric <= 0) return "";
    const milliseconds =
      numeric >= 1_000_000_000_000 ? numeric : numeric * 1000;
    return formatRelativeTime(milliseconds);
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return "";
  return formatRelativeTime(date);
}

/** Aspect ratio for a feed media card, clamped so a post never fills a screen. */
export function feedMediaAspect(media: InstagramFeedMedia | null | undefined): number {
  if (!media || !media.width || !media.height) return 1;
  const ratio = media.width / media.height;
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  return Math.min(1.91, Math.max(0.6, ratio));
}

/** Reels play only while on-screen, in the foreground, and on the focused screen. */
export function reelShouldPlay(
  index: number,
  activeIndex: number,
  appActive: boolean,
  screenFocused: boolean,
): boolean {
  return appActive && screenFocused && index === activeIndex;
}
