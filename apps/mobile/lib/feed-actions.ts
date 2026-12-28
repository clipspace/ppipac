/**
 * Pure helpers for feed post actions: like overrides, request bookkeeping,
 * error classification, permalink building and send-to-chat payloads.
 *
 * Nothing here imports React Native so the optimistic state transitions and
 * gesture-adjacent decisions can be unit tested in Node.
 */

import type { FeedPlatform, FeedPost } from "./experimental-feed";
import { translateCurrent, type TranslationKey } from "./i18n/locales";

export const FEED_LIKES_KEY = "feed.likes.v1";
export const FEED_LIKES_LIMIT = 2000;

export interface FeedLikeOverride {
  liked: boolean;
  likeCount: number;
  updatedAt: number;
}

export type FeedLikeMap = Record<string, FeedLikeOverride>;

export interface FeedLikeView {
  liked: boolean;
  likeCount: number;
}

function nonNegativeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return null;
}

/** Parse the stored like map defensively; malformed entries are dropped. */
export function parseFeedLikeMap(raw: string | null | undefined): FeedLikeMap {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const map: FeedLikeMap = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    const likeCount = nonNegativeInt(record.likeCount);
    const updatedAt =
      typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : 0;
    if (typeof record.liked !== "boolean" || likeCount === null) continue;
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    map[cleanKey] = { liked: record.liked, likeCount, updatedAt };
  }
  return map;
}

export function serializeFeedLikeMap(map: FeedLikeMap): string {
  return JSON.stringify(map);
}

/** Insert/replace one override and drop the oldest entries past the cap. */
export function putFeedLikeOverride(
  map: FeedLikeMap,
  key: string,
  override: FeedLikeOverride,
  limit: number = FEED_LIKES_LIMIT,
): FeedLikeMap {
  const cleanKey = key.trim();
  if (!cleanKey) return map;
  const next: FeedLikeMap = { ...map, [cleanKey]: { ...override } };
  const cap =
    Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : FEED_LIKES_LIMIT;
  const keys = Object.keys(next);
  if (keys.length > cap) {
    keys
      .sort((a, b) => (next[a]?.updatedAt ?? 0) - (next[b]?.updatedAt ?? 0))
      .slice(0, keys.length - cap)
      .forEach((entry) => {
        delete next[entry];
      });
  }
  return next;
}

/** Effective liked flag and count for a post, with any local override. */
export function effectiveLikeState(
  postLikeCount: number | undefined,
  override: FeedLikeOverride | null | undefined,
): FeedLikeView {
  const base = Math.max(0, Math.floor(postLikeCount ?? 0));
  if (!override) return { liked: false, likeCount: base };
  return {
    liked: override.liked,
    likeCount: Math.max(0, Math.floor(override.likeCount)),
  };
}

/** Like button label; the count is left out while it is unknown. */
export function likeAccessibilityLabel(
  liked: boolean,
  likes: string | null,
): string {
  if (likes === null) {
    return translateCurrent(
      liked ? "experimental.actions.unlike" : "experimental.actions.like",
    );
  }
  return translateCurrent(
    liked ? "experimental.actions.unlikeA11y" : "experimental.actions.likeA11y",
    { count: likes },
  );
}

/**
 * Compute the next optimistic override. `currentCount` is the currently
 * displayed count (which already includes the current optimistic state).
 */
export function applyLikeIntent(
  currentCount: number,
  currentLiked: boolean,
  desired: boolean,
  nowMs: number,
): { override: FeedLikeOverride; view: FeedLikeView; changed: boolean } {
  const base = Math.max(0, Math.floor(currentCount));
  if (desired === currentLiked) {
    return {
      override: { liked: desired, likeCount: base, updatedAt: nowMs },
      view: { liked: desired, likeCount: base },
      changed: false,
    };
  }
  const likeCount = desired ? base + 1 : Math.max(0, base - 1);
  return {
    override: { liked: desired, likeCount, updatedAt: nowMs },
    view: { liked: desired, likeCount },
    changed: true,
  };
}

/**
 * Per-post request state. Rapid taps never send duplicate requests: while a
 * request is in flight the latest intent is remembered as `queued` and sent
 * once the current request settles, so the server sees the last intent.
 */
export interface LikeRequestState {
  confirmed: boolean;
  liked: boolean;
  pending: boolean | null;
  queued: boolean | null;
}

export interface LikeRequestStep {
  state: LikeRequestState;
  changed: boolean;
  send: boolean;
}

export function createLikeRequestState(
  confirmed = false,
): LikeRequestState {
  return { confirmed, liked: confirmed, pending: null, queued: null };
}

export function beginLikeRequest(
  state: LikeRequestState,
  desired: boolean,
): LikeRequestStep {
  if (state.pending !== null) {
    if (desired === state.pending) {
      if (state.liked === desired && state.queued === null) {
        return { state, changed: false, send: false };
      }
      return {
        state: { ...state, liked: desired, queued: null },
        changed: true,
        send: false,
      };
    }
    if (state.liked === desired && state.queued === desired) {
      return { state, changed: false, send: false };
    }
    return {
      state: { ...state, liked: desired, queued: desired },
      changed: true,
      send: false,
    };
  }
  if (desired === state.confirmed) {
    if (state.liked === desired) {
      return { state, changed: false, send: false };
    }
    return {
      state: { ...state, liked: desired },
      changed: true,
      send: false,
    };
  }
  if (state.liked === desired && state.pending === desired) {
    return { state, changed: false, send: false };
  }
  return {
    state: { ...state, liked: desired, pending: desired, queued: null },
    changed: true,
    send: true,
  };
}

export interface LikeRequestOutcome {
  ok: boolean;
  /** Server-reported liked flag; falls back to the attempted target. */
  confirmedLiked?: boolean;
}

export interface LikeRequestSettlement {
  state: LikeRequestState;
  /** Target to send immediately (the queued last intent), or null. */
  next: boolean | null;
  /** The optimistic liked flag before settling (for count correction). */
  previousLiked: boolean;
}

export function settleLikeRequest(
  state: LikeRequestState,
  outcome: LikeRequestOutcome,
): LikeRequestSettlement {
  const previousLiked = state.liked;
  if (state.pending === null) {
    return { state, next: null, previousLiked };
  }
  const attempted = state.pending;
  const confirmed = outcome.ok
    ? (outcome.confirmedLiked ?? attempted)
    : state.confirmed;
  if (state.queued !== null) {
    const issued = state.queued;
    if (issued !== confirmed) {
      return {
        state: {
          confirmed,
          liked: issued,
          pending: issued,
          queued: null,
        },
        next: issued,
        previousLiked,
      };
    }
    return {
      state: { confirmed, liked: issued, pending: null, queued: null },
      next: null,
      previousLiked,
    };
  }
  return {
    state: { confirmed, liked: confirmed, pending: null, queued: null },
    next: null,
    previousLiked,
  };
}

export type FeedActionErrorKind =
  | "session-expired"
  | "session-required"
  | "rate-limited"
  | "unsupported"
  | "unavailable"
  | "not-found"
  | "invalid"
  | "offline"
  | "unknown";

function errorFields(error: unknown): {
  status: number | null;
  code: string;
  text: string;
} {
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const status =
      typeof record.status === "number" && Number.isFinite(record.status)
        ? record.status
        : null;
    const code =
      typeof record.code === "string" ? record.code.toLowerCase() : "";
    const message =
      typeof record.message === "string" ? record.message.toLowerCase() : "";
    return { status, code, text: `${code} ${message}` };
  }
  return {
    status: null,
    code: "",
    text: typeof error === "string" ? error.toLowerCase() : "",
  };
}

export function classifyFeedActionError(error: unknown): FeedActionErrorKind {
  const { status, code, text } = errorFields(error);
  if (
    status === 401 ||
    code === "instagram_session_expired" ||
    /session[\s_-]*expired|login[\s_-]*required|checkpoint|signed out|not signed in/.test(
      text,
    )
  ) {
    return "session-expired";
  }
  if (
    code === "unsupported_capability" ||
    (status === 409 &&
      /personal instagram|personal session|requires a personal/.test(text))
  ) {
    return "session-required";
  }
  if (
    status === 429 ||
    code === "rate_limited" ||
    code === "too_many_requests" ||
    /rate[\s_-]*limit|too many requests/.test(text)
  ) {
    return "rate-limited";
  }
  if (
    status === 501 ||
    code === "unsupported_source" ||
    /unsupported_source|not supported|graph api|graph session/.test(text)
  ) {
    return "unsupported";
  }
  if (
    status === 502 ||
    code === "bridge_unavailable" ||
    /bridge.*unavailable/.test(text)
  ) {
    return "unavailable";
  }
  if (status === 404 || code === "not_found") return "not-found";
  if (
    status === 400 ||
    code === "bad_request" ||
    code === "invalid_request"
  ) {
    return "invalid";
  }
  if (
    status === 0 ||
    code === "network_error" ||
    error instanceof TypeError ||
    /failed to fetch|network request failed|offline/.test(text)
  ) {
    return "offline";
  }
  return "unknown";
}

export interface FeedPostActionCapabilities {
  /** Like/unlike is Instagram-only; TikTok oEmbed has no like API. */
  like: boolean;
  /** Explicit save-to-phone is Instagram-only (TikTok oEmbed is poster-only). */
  save: boolean;
  /** Open the public permalink in the platform/app/browser. */
  open: boolean;
}

export function feedPlatformActionCapabilities(
  platform: FeedPlatform,
): FeedPostActionCapabilities {
  if (platform === "instagram") {
    return { like: true, save: true, open: true };
  }
  return { like: false, save: false, open: true };
}

export function feedPostActionCapabilities(
  post: Pick<FeedPost, "platform">,
): FeedPostActionCapabilities {
  return feedPlatformActionCapabilities(post.platform);
}

export function feedOpenActionLabelKey(
  platform: FeedPlatform,
): "experimental.actions.openInstagram" | "experimental.actions.openTiktok" {
  return platform === "tiktok"
    ? "experimental.actions.openTiktok"
    : "experimental.actions.openInstagram";
}

export function feedOpenFailedKey(
  platform: FeedPlatform,
): "experimental.actions.openFailed" | "experimental.actions.openFailedTiktok" {
  return platform === "tiktok"
    ? "experimental.actions.openFailedTiktok"
    : "experimental.actions.openFailed";
}

export function feedActionErrorKey(kind: FeedActionErrorKind): TranslationKey {
  switch (kind) {
    case "session-expired":
      return "settings.experimental.sessionExpired";
    case "session-required":
      return "settings.experimental.personalSessionRequired";
    case "rate-limited":
      return "reels.rateLimited";
    case "unsupported":
      return "experimental.actions.errorUnsupported";
    case "unavailable":
      return "experimental.actions.errorUnavailable";
    case "not-found":
      return "experimental.actions.errorNotFound";
    case "offline":
      return "reels.offline";
    case "invalid":
    case "unknown":
      return "experimental.actions.errorFailed";
  }
}

export function isRetryableFeedActionError(
  kind: FeedActionErrorKind,
): boolean {
  return (
    kind === "unavailable" ||
    kind === "offline" ||
    kind === "invalid" ||
    kind === "unknown"
  );
}

const SHORTCODE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const SHORTCODE_PATTERN = /^[A-Za-z0-9_-]{5,32}$/;
const MEDIA_PK_PATTERN = /^\d{1,30}(?:_\d{1,30})?$/;

/** Instagram's media pk is the decimal form of the URL shortcode. */
export function instagramShortcodeFromMediaId(
  mediaId: string | null | undefined,
): string | null {
  const trimmed = typeof mediaId === "string" ? mediaId.trim() : "";
  if (!MEDIA_PK_PATTERN.test(trimmed)) return null;
  const pk = trimmed.split("_")[0] ?? "";
  if (!/^\d+$/.test(pk)) return null;
  let numeric: bigint;
  try {
    numeric = BigInt(pk);
  } catch {
    return null;
  }
  if (numeric <= 0n) return null;
  let out = "";
  while (numeric > 0n) {
    out = SHORTCODE_ALPHABET[Number(numeric % 64n)] + out;
    numeric /= 64n;
  }
  return SHORTCODE_PATTERN.test(out) ? out : null;
}

type FeedPermalinkPost = Pick<
  FeedPost,
  "platform" | "id" | "sourceRef" | "permalink" | "shortcode" | "isReel" | "media"
>;

function usablePermalink(value: string | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null;
}

/**
 * Public permalink for a feed post. Uses the server permalink when present;
 * otherwise derives Instagram's shortcode (from the explicit shortcode or the
 * numeric media pk) and picks `/reel/` for reels and `/p/` for posts.
 */
export function feedPermalink(post: FeedPermalinkPost): string | null {
  const direct = usablePermalink(post.permalink);
  if (direct) return direct;
  if (post.platform !== "instagram") return null;

  const candidates = [post.shortcode, post.sourceRef, post.id];
  let shortcode: string | null = null;
  for (const candidate of candidates) {
    const trimmed = typeof candidate === "string" ? candidate.trim() : "";
    if (!trimmed) continue;
    if (MEDIA_PK_PATTERN.test(trimmed)) {
      const decoded = instagramShortcodeFromMediaId(trimmed);
      if (decoded) {
        shortcode = decoded;
        break;
      }
    }
    if (SHORTCODE_PATTERN.test(trimmed)) {
      shortcode = trimmed;
      break;
    }
  }
  if (!shortcode) return null;
  const kind = post.isReel === true ? "reel" : "p";
  return `https://www.instagram.com/${kind}/${shortcode}/`;
}

/** The text sent to a chat for a feed post (the public link). */
export function feedSendText(post: FeedPermalinkPost): string | null {
  return feedPermalink(post);
}

export function feedSendRequest(
  chatId: string,
  post: FeedPermalinkPost,
): { chatId: string; text: string } | null {
  const id = typeof chatId === "string" ? chatId.trim() : "";
  const text = feedSendText(post);
  if (!id || !text) return null;
  return { chatId: id, text };
}

/** Identifier passed to the bridge's media action endpoints. */
export function feedLikeMediaId(
  post: Pick<FeedPost, "id" | "sourceRef">,
): string | null {
  const value = (post.sourceRef ?? post.id ?? "").trim();
  if (value === "" || /^reel-/.test(value)) return null;
  return value;
}
