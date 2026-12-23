//Co-created by ai DeepSeek V4.1 Flash 1214
import {
  IgLoginRequiredError,
  IgNotFoundError,
  IgPrivateUserError,
  IgUserHasLoggedOutError,
} from "instagram-private-api";

import type { InstagramClient } from "./client.js";
import { BadRequestError, NotFoundError } from "../errors.js";
import type {
  InstagramBrowseAuthor,
  InstagramFeedItem,
  InstagramFeedMedia,
  InstagramFeedPage,
  InstagramPostMedia,
  InstagramReelItem,
  InstagramReelsPage,
} from "../types.js";

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function asId(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asHttpUrl(value: unknown): string | null {
  const text = asString(value);
  if (text === null) return null;
  const trimmed = text.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

const U32_MAX = 4_294_967_295;
const SAFE_INT_MAX = Number.MAX_SAFE_INTEGER;

function clampTo(raw: number, max: number): number {
  return Math.min(max, Math.max(0, Math.round(raw)));
}

function asDimension(value: unknown): number {
  const raw = asNumber(value);
  if (raw === null || raw <= 0) return 0;
  return clampTo(raw, U32_MAX);
}

function asCount(value: unknown): number | null {
  const raw = asNumber(value);
  if (raw === null || raw < 0) return null;
  return clampTo(raw, SAFE_INT_MAX);
}

function firstPositive(...values: Array<number | null | undefined>): number | null {
  for (const value of values) {
    if (value !== null && value !== undefined && value > 0) return value;
  }
  return null;
}

/** Instagram sends microseconds in some timestamps; feed times are seconds. */
function takenAtSeconds(value: unknown): number {
  const raw = asNumber(value);
  if (raw === null || raw <= 0) return 0;
  if (raw > 1e14) return clampTo(raw / 1_000_000, SAFE_INT_MAX);
  if (raw > 1e11) return clampTo(raw / 1_000, SAFE_INT_MAX);
  return clampTo(raw, SAFE_INT_MAX);
}

/**
 * Same profile-picture rules as DM thread users: prefer
 * `profile_pic_url_info.url`, and upgrade the legacy 150 px crop in-place.
 */
export function instagramBrowseAvatarUrl(raw: string | null): string | null {
  const url = asHttpUrl(raw);
  if (url === null) return null;
  return url.replace(/s150x150/g, "s320x320");
}

/** Reels cover art is displayed large; upgrade the small legacy crop. */
export function instagramBrowseThumbnailUrl(raw: string | null): string | null {
  const url = asHttpUrl(raw);
  if (url === null) return null;
  return url.replace(/s150x150/g, "s640x640");
}

function browseAvatarUrl(user: Json): string | null {
  const info = asRecord(user["profile_pic_url_info"]);
  return instagramBrowseAvatarUrl(
    asHttpUrl(info?.["url"]) ?? asHttpUrl(user["profile_pic_url"]),
  );
}

export function normalizeInstagramAuthor(
  raw: unknown,
): InstagramBrowseAuthor | null {
  const user = asRecord(raw);
  if (user === null) return null;
  const pk = asId(user["pk"]) ?? asId(user["id"]) ?? asId(user["user_id"]);
  if (pk === null) return null;
  return {
    pk,
    username: asString(user["username"]) ?? "",
    full_name: asString(user["full_name"])?.trim() ?? "",
    avatar_url: browseAvatarUrl(user),
  };
}

function captionText(raw: Json): string | null {
  const caption = raw["caption"];
  if (typeof caption === "string") return caption === "" ? null : caption;
  const record = asRecord(caption);
  return asString(record?.["text"]);
}

interface ImageChoice {
  url: string;
  width: number;
  height: number;
}

function pickImageCandidate(raw: Json): ImageChoice | null {
  const versions = asRecord(raw["image_versions2"]);
  const candidates = asArray(versions?.["candidates"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  let best: ImageChoice | null = null;
  let bestArea = -1;
  for (const candidate of candidates) {
    const url = asHttpUrl(candidate["url"]);
    if (url === null) continue;
    const width = asDimension(candidate["width"]);
    const height = asDimension(candidate["height"]);
    const area = width * height;
    if (area > bestArea) {
      best = { url, width, height };
      bestArea = area;
    }
  }
  if (best !== null) return best;
  const fallback = asHttpUrl(raw["display_url"]);
  if (fallback === null) return null;
  return { url: fallback, width: 0, height: 0 };
}

interface VideoChoice {
  url: string;
  width: number;
  height: number;
}

function pickVideoCandidate(raw: Json): VideoChoice | null {
  const versions = asArray(raw["video_versions"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  let best: VideoChoice | null = null;
  let bestArea = -1;
  for (const candidate of versions) {
    const url = asHttpUrl(candidate["url"]);
    if (url === null) continue;
    const width = asDimension(candidate["width"]);
    const height = asDimension(candidate["height"]);
    const area = width * height;
    if (area > bestArea) {
      best = { url, width, height };
      bestArea = area;
    }
  }
  if (best !== null) return best;
  const fallback = asHttpUrl(raw["video_url"]);
  if (fallback === null) return null;
  return { url: fallback, width: 0, height: 0 };
}

function durationMs(raw: Json): number | null {
  const seconds = asNumber(raw["video_duration"]);
  if (seconds === null || seconds < 0) return null;
  return clampTo(seconds * 1_000, SAFE_INT_MAX);
}

function isVideoMedia(raw: Json): boolean {
  const mediaType = asNumber(raw["media_type"]);
  if (mediaType === 2) return true;
  if (mediaType === 1) return false;
  if (asArray(raw["video_versions"]).length > 0) return true;
  return asString(raw["video_url"]) !== null;
}

export function normalizeInstagramFeedMedia(
  raw: unknown,
  fallbackId?: string,
): InstagramFeedMedia | null {
  const media = asRecord(raw);
  if (media === null) return null;
  const id = asId(media["id"]) ?? asId(media["pk"]) ?? fallbackId ?? null;
  if (id === null) return null;
  const image = pickImageCandidate(media);
  const video = pickVideoCandidate(media);
  const videoMedia = isVideoMedia(media);
  const url = image?.url ?? video?.url ?? null;
  if (url === null) return null;
  const width =
    firstPositive(
      image?.width,
      video?.width,
      asDimension(media["original_width"]),
      asDimension(media["width"]),
    ) ?? 0;
  const height =
    firstPositive(
      image?.height,
      video?.height,
      asDimension(media["original_height"]),
      asDimension(media["height"]),
    ) ?? 0;
  return {
    id,
    kind: videoMedia ? "video" : "photo",
    url,
    width,
    height,
    video_url: videoMedia ? (video?.url ?? null) : null,
    duration_ms: videoMedia ? durationMs(media) : null,
  };
}

export function normalizeInstagramFeedItem(raw: unknown): InstagramFeedItem | null {
  const mediaOrAd = asRecord(raw);
  if (mediaOrAd === null) return null;
  const id = asId(mediaOrAd["id"]) ?? asId(mediaOrAd["pk"]);
  if (id === null) return null;
  const author = normalizeInstagramAuthor(mediaOrAd["user"]);
  if (author === null) return null;

  const mediaType = asNumber(mediaOrAd["media_type"]);
  const carousel = asArray(mediaOrAd["carousel_media"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  let kind: InstagramFeedItem["kind"];
  let media: InstagramFeedMedia[];

  if (mediaType === 8 || carousel.length > 0) {
    kind = "carousel";
    media = carousel
      .map((child, index) =>
        normalizeInstagramFeedMedia(child, `${id}-${index + 1}`),
      )
      .filter((entry): entry is InstagramFeedMedia => entry !== null);
    if (media.length === 0) return null;
  } else {
    kind = isVideoMedia(mediaOrAd) ? "video" : "photo";
    const single = normalizeInstagramFeedMedia(mediaOrAd);
    if (single === null) return null;
    media = [single];
  }

  return {
    id,
    kind,
    caption: captionText(mediaOrAd),
    author,
    taken_at: takenAtSeconds(mediaOrAd["taken_at"]),
    like_count: asCount(mediaOrAd["like_count"]),
    comment_count: asCount(mediaOrAd["comment_count"]),
    media,
  };
}

export function normalizeInstagramReel(
  raw: unknown,
  fallbackUser?: unknown,
): InstagramReelItem | null {
  const media = asRecord(raw);
  if (media === null) return null;
  const id = asId(media["id"]) ?? asId(media["pk"]);
  if (id === null) return null;
  const author =
    normalizeInstagramAuthor(media["user"]) ??
    normalizeInstagramAuthor(fallbackUser);
  if (author === null) return null;
  const video = pickVideoCandidate(media);
  if (video === null) return null;

  const image = pickImageCandidate(media);
  const thumbnail = image !== null
    ? { url: instagramBrowseThumbnailUrl(image.url) ?? image.url, width: image.width, height: image.height }
    : null;
  const fallbackThumbnail = instagramBrowseThumbnailUrl(
    asString(media["thumbnail_url"]),
  );
  const width =
    firstPositive(
      video.width,
      image?.width,
      asDimension(media["original_width"]),
      asDimension(media["width"]),
    ) ?? 0;
  const height =
    firstPositive(
      video.height,
      image?.height,
      asDimension(media["original_height"]),
      asDimension(media["height"]),
    ) ?? 0;

  return {
    id,
    caption: captionText(media),
    author,
    taken_at: takenAtSeconds(media["taken_at"]),
    play_count:
      asCount(media["play_count"]) ?? asCount(media["view_count"]),
    like_count: asCount(media["like_count"]),
    video_url: video.url,
    thumbnail_url: thumbnail?.url ?? fallbackThumbnail,
    width,
    height,
    duration_ms: durationMs(media) ?? 0,
  };
}

const SHORTCODE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const SHORTCODE_PATTERN = /^[A-Za-z0-9_-]{5,32}$/;

/**
 * Instagram media URLs carry a base64url-like shortcode. Decode it into the
 * decimal media pk the private API expects (`/api/v1/media/<pk>/info/`).
 * Returns null for malformed input.
 */
export function shortcodeToMediaPk(shortcode: string): string | null {
  if (!SHORTCODE_PATTERN.test(shortcode)) return null;
  let pk = 0n;
  for (const char of shortcode) {
    const digit = SHORTCODE_ALPHABET.indexOf(char);
    if (digit < 0) return null;
    pk = pk * 64n + BigInt(digit);
  }
  return pk.toString();
}

const MEDIA_PK_PATTERN = /^\d{1,30}$/;
const FULL_MEDIA_ID_PATTERN = /^(\d{1,30})_\d{1,30}$/;

/**
 * Normalize the media identifiers callers may send (`pk`, full `pk_authorid`
 * id from feed items, or a URL shortcode) into the numeric media pk the
 * private API uses for media actions and info lookups. Returns null for
 * malformed input.
 */
export function normalizeInstagramMediaId(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 64) return null;
  const full = FULL_MEDIA_ID_PATTERN.exec(trimmed);
  if (full !== null) return full[1] ?? null;
  if (MEDIA_PK_PATTERN.test(trimmed)) return trimmed;
  return shortcodeToMediaPk(trimmed);
}

/**
 * Normalize any post/reel/photo/carousel media-info item into the superset
 * shape the bridge returns for `instagram/media`. Reels keep every legacy
 * top-level field (`video_url`, `thumbnail_url`, dimensions, duration) while
 * photo/carousel posts expose `kind: "post"` and the full ordered `media`
 * list. `video_url` is the first video URL (or `""` for photo-only posts).
 */
export function normalizeInstagramPost(
  raw: unknown,
  shortcode?: string | null,
  fallbackUser?: unknown,
): InstagramReelItem | null {
  const media = asRecord(raw);
  if (media === null) return null;
  const id = asId(media["id"]) ?? asId(media["pk"]);
  if (id === null) return null;
  const author =
    normalizeInstagramAuthor(media["user"]) ??
    normalizeInstagramAuthor(fallbackUser) ??
    normalizeInstagramAuthor({ pk: "0", username: "", full_name: "" });
  if (author === null) return null;
  const mediaType = asNumber(media["media_type"]);
  const carousel = asArray(media["carousel_media"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  const children = mediaType === 8 || carousel.length > 0 ? carousel : [media];
  const items: InstagramPostMedia[] = [];
  for (const child of children) {
    const image = pickImageCandidate(child);
    const video = pickVideoCandidate(child);
    const videoMedia = isVideoMedia(child);
    if (videoMedia) {
      if (video === null) continue;
      const thumb = image !== null
        ? instagramBrowseThumbnailUrl(image.url) ?? image.url
        : instagramBrowseThumbnailUrl(asString(child["thumbnail_url"]));
      items.push({
        type: "video",
        url: video.url,
        thumbnail_url: thumb,
        width:
          firstPositive(
            video.width,
            image?.width,
            asDimension(child["original_width"]),
            asDimension(child["width"]),
          ) ?? 0,
        height:
          firstPositive(
            video.height,
            image?.height,
            asDimension(child["original_height"]),
            asDimension(child["height"]),
          ) ?? 0,
        duration_ms: durationMs(child) ?? 0,
      });
    } else if (image !== null) {
      items.push({
        type: "image",
        url: image.url,
        thumbnail_url: null,
        width:
          firstPositive(
            image.width,
            asDimension(child["original_width"]),
            asDimension(child["width"]),
          ) ?? 0,
        height:
          firstPositive(
            image.height,
            asDimension(child["original_height"]),
            asDimension(child["height"]),
          ) ?? 0,
        duration_ms: null,
      });
    }
  }
  if (items.length === 0) return null;

  const first = items[0]!;
  const firstVideo = items.find((entry) => entry.type === "video") ?? null;
  const topImage = pickImageCandidate(media);
  const topVideo = pickVideoCandidate(media);
  const fallbackThumbnail = instagramBrowseThumbnailUrl(
    asString(media["thumbnail_url"]),
  );
  const topThumbnail =
    (topImage !== null
      ? instagramBrowseThumbnailUrl(topImage.url) ?? topImage.url
      : null) ??
    first.thumbnail_url ??
    (first.type === "image" ? first.url : null) ??
    fallbackThumbnail;
  const kind: InstagramReelItem["kind"] = mediaType === 2 ? "reel" : "post";
  const width =
    firstPositive(
      topVideo?.width,
      topImage?.width,
      first.width,
      asDimension(media["original_width"]),
      asDimension(media["width"]),
    ) ?? 0;
  const height =
    firstPositive(
      topVideo?.height,
      topImage?.height,
      first.height,
      asDimension(media["original_height"]),
      asDimension(media["height"]),
    ) ?? 0;
  return {
    id,
    kind,
    ...(shortcode ? { shortcode } : {}),
    media_id: id,
    caption: captionText(media),
    author,
    taken_at: takenAtSeconds(media["taken_at"]),
    play_count:
      asCount(media["play_count"]) ?? asCount(media["view_count"]),
    like_count: asCount(media["like_count"]),
    video_url: firstVideo?.url ?? "",
    thumbnail_url: topThumbnail,
    width,
    height,
    duration_ms:
      (firstVideo !== null ? durationMs(media) ?? firstVideo.duration_ms ?? 0 : 0),
    media: items,
  };
}

const MEDIA_UNAVAILABLE_PATTERN =
  /media_or_ad_not_found|media_not_found|media not found|media not available|media unavailable|media is unavailable|item_not_found|content_not_found|not_authorized|notauthorized|not authorized|notauthorizederror|not authorized to view|private_user|private user|this account is private|account is private|must be a follower|this post is unavailable|post is unavailable|post has been removed|media has been removed|deleted|no longer available|isn't available|is not available/;

function mediaErrorStrings(error: unknown): string[] {
  const values: string[] = [];
  if (error instanceof Error) {
    values.push(error.name, error.message);
  }
  const response = asRecord(asRecord(error)?.["response"]);
  const body = asRecord(response?.["body"]);
  for (const field of [
    "message",
    "error_type",
    "status_code",
    "error_subcode",
    "code",
  ]) {
    const value = body?.[field];
    if (typeof value === "string" || typeof value === "number") {
      values.push(String(value));
    }
  }
  for (const entry of asArray(body?.["errors"])) {
    const record = asRecord(entry);
    if (record === null) continue;
    for (const field of ["message", "code", "error_type", "summary"]) {
      const value = record[field];
      if (typeof value === "string" || typeof value === "number") {
        values.push(String(value));
      }
    }
  }
  return values.map((value) => value.toLowerCase());
}

function isMediaUnavailableBody(body: Json): boolean {
  return mediaErrorStrings({ response: { body } }).some((value) =>
    MEDIA_UNAVAILABLE_PATTERN.test(value),
  );
}

/**
 * Instagram reports a deleted/private/unavailable post with 404, but also
 * with 400/403 bodies carrying codes like `media_or_ad_not_found` or
 * `NotAuthorizedError`. Those are permanent misses, not session failures or
 * transient 502s.
 */
export function isInstagramMediaUnavailableError(error: unknown): boolean {
  if (error instanceof NotFoundError) return true;
  if (
    error instanceof IgLoginRequiredError ||
    error instanceof IgUserHasLoggedOutError
  ) {
    return false;
  }
  if (error instanceof IgNotFoundError || error instanceof IgPrivateUserError) {
    return true;
  }
  const response = asRecord(asRecord(error)?.["response"]);
  const status = asNumber(response?.["statusCode"]);
  if (status === 401 || status === 429) return false;
  if (status === 404) return true;
  return mediaErrorStrings(error).some((value) =>
    MEDIA_UNAVAILABLE_PATTERN.test(value),
  );
}

export type InstagramMediaAction = "like" | "unlike" | "save" | "unsave";

const IDEMPOTENT_ACTION_PATTERNS: Record<InstagramMediaAction, RegExp> = {
  like:
    /already liked|already_liked|already like|have already liked|you've already liked/,
  unlike:
    /not liked|not_liked|already unliked|already_unliked|haven't liked|have not liked/,
  save: /already saved|already_saved/,
  unsave: /not saved|not_saved|already unsaved|already_unsaved/,
};

/** True when Instagram's reply means the requested state is already set. */
export function isIdempotentInstagramMediaActionText(
  text: string,
  action: InstagramMediaAction,
): boolean {
  return IDEMPOTENT_ACTION_PATTERNS[action].test(text.toLowerCase());
}

/**
 * Some private-API builds reject like/unlike/save/unsave for an already
 * applied state with a 400 and a message instead of returning `status: ok`.
 * Treat only those explicit duplicate-state replies as idempotent success.
 */
export function isIdempotentInstagramMediaActionError(
  error: unknown,
  action: InstagramMediaAction,
): boolean {
  return mediaErrorStrings(error).some((value) =>
    isIdempotentInstagramMediaActionText(value, action),
  );
}

export type InstagramMediaActionBodyOutcome =
  | "ok"
  | "idempotent"
  | "not_found"
  | "rejected";

/** Classify a raw media-action response body without echoing its content. */
export function classifyInstagramMediaActionBody(
  body: unknown,
  action: InstagramMediaAction,
): InstagramMediaActionBodyOutcome {
  const root = asRecord(body);
  if (root === null) return "ok";
  const status = asString(root["status"]);
  if (status !== "fail" && status !== "failed") return "ok";
  const strings = mediaErrorStrings({ response: { body } });
  if (
    strings.some((value) => isIdempotentInstagramMediaActionText(value, action))
  ) {
    return "idempotent";
  }
  if (strings.some((value) => MEDIA_UNAVAILABLE_PATTERN.test(value))) {
    return "not_found";
  }
  return "rejected";
}

/**
 * Resolve a single reel/post shortcode via `GET /api/v1/media/<pk>/info/`.
 * Video posts keep the legacy reel shape; photo/carousel posts return the
 * general post shape with every carousel child.
 */
export async function resolveInstagramMedia(
  ig: InstagramClient,
  shortcode: string,
): Promise<InstagramReelItem> {
  const pk = shortcodeToMediaPk(shortcode);
  if (pk === null) {
    throw new BadRequestError("shortcode is not a valid Instagram media code");
  }
  let body: unknown;
  try {
    body = await ig.media.info(pk);
  } catch (error) {
    if (isInstagramMediaUnavailableError(error)) {
      throw new NotFoundError("Instagram media not found.");
    }
    throw error;
  }
  const root = asRecord(body);
  if (
    root !== null &&
    (asString(root["status"]) === "fail" ||
      asString(root["status"]) === "failed")
  ) {
    if (isMediaUnavailableBody(root)) {
      throw new NotFoundError("Instagram media not found.");
    }
    throw new Error("Instagram rejected the media lookup");
  }
  const items = asArray(root?.["items"]);
  if (items.length === 0) {
    throw new NotFoundError("Instagram media not found.");
  }
  const raw = asRecord(items[0]);
  if (raw === null) {
    throw new Error("Instagram returned an unexpected media response");
  }
  const fallbackAuthor = { pk: "0", username: "", full_name: "" };
  const item = normalizeInstagramPost(raw, shortcode, fallbackAuthor);
  if (item === null) {
    throw new Error("Instagram returned an unexpected media response");
  }
  return item;
}

function nextCursor(
  moreValue: unknown,
  rawCursor: unknown,
  currentCursor: string | null,
): string | null {
  const next = asId(rawCursor);
  if (next === null || next === currentCursor) return null;
  if (
    moreValue === false ||
    moreValue === 0 ||
    moreValue === "0" ||
    moreValue === "false"
  ) {
    return null;
  }
  return next;
}

export function normalizeInstagramFeedPage(
  body: unknown,
  currentCursor: string | null,
): InstagramFeedPage | null {
  const root = asRecord(body);
  if (root === null) return null;
  if (root["status"] === "fail") return null;
  if (!Array.isArray(root["feed_items"])) return null;
  const items = asArray(root["feed_items"])
    .map(asRecord)
    .map((entry) => asRecord(entry?.["media_or_ad"]))
    .map((mediaOrAd) => normalizeInstagramFeedItem(mediaOrAd))
    .filter((entry): entry is InstagramFeedItem => entry !== null);
  return {
    items,
    next_cursor: nextCursor(
      root["more_available"],
      root["next_max_id"] ?? root["max_id"],
      currentCursor,
    ),
  };
}

function extractReelEntry(
  entry: unknown,
  fallbackUser?: unknown,
): Json | null {
  const record = asRecord(entry);
  if (record === null) return null;
  const nested = asRecord(record["media"]);
  if (nested !== null) {
    if (nested["user"] === undefined && fallbackUser !== undefined) {
      return { ...nested, user: fallbackUser };
    }
    return nested;
  }
  if (record["pk"] !== undefined || record["id"] !== undefined) {
    if (record["user"] === undefined && fallbackUser !== undefined) {
      return { ...record, user: fallbackUser };
    }
    return record;
  }
  return null;
}

export function normalizeInstagramReelsPage(
  body: unknown,
  currentCursor: string | null,
): InstagramReelsPage | null {
  const root = asRecord(body);
  if (root === null) return null;
  const hasReelsShape =
    Array.isArray(root["items"]) ||
    Array.isArray(root["items_with_ads"]) ||
    Array.isArray(root["tray"]) ||
    root["paging_info"] !== undefined;
  if (!hasReelsShape) return null;

  const seen = new Set<string>();
  const items: InstagramReelItem[] = [];
  const push = (entry: Json | null, fallbackUser?: unknown): void => {
    if (entry === null) return;
    const reel = normalizeInstagramReel(entry, fallbackUser);
    if (reel === null || seen.has(reel.id)) return;
    seen.add(reel.id);
    items.push(reel);
  };

  const rawItems =
    Array.isArray(root["items"]) && root["items"].length > 0
      ? root["items"]
      : asArray(root["items_with_ads"]);
  for (const item of rawItems) {
    push(extractReelEntry(item));
  }

  // Older/fallback reels tray payload: each tray entry carries the user and
  // its media items (some of which are video clips/reels).
  for (const trayEntry of asArray(root["tray"])) {
    const tray = asRecord(trayEntry);
    if (tray === null) continue;
    const owner = tray["user"] ?? tray["owner"];
    for (const story of asArray(tray["items"])) {
      push(extractReelEntry(story, owner), owner);
    }
  }

  const paging = asRecord(root["paging_info"]);
  return {
    items,
    next_cursor: nextCursor(
      paging?.["more_available"] ?? root["more_available"],
      paging?.["max_id"] ?? root["next_max_id"] ?? root["max_id"],
      currentCursor,
    ),
  };
}

function stateField(ig: InstagramClient, key: string): unknown {
  try {
    return (ig.state as unknown as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function stateString(ig: InstagramClient, key: string, fallback = ""): string {
  const value = stateField(ig, key);
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function stateNumber(ig: InstagramClient, key: string, fallback: number): number {
  const value = stateField(ig, key);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function stateFlag(ig: InstagramClient, key: string): number {
  const value = stateField(ig, key);
  return value === true || value === 1 || value === "1" ? 1 : 0;
}

function jsonField(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

/**
 * Timeline feed via the private mobile API (`POST /api/v1/feed/timeline/`).
 * `next_max_id` is passed back as `max_id` on the next request.
 */
export async function fetchInstagramFeed(
  ig: InstagramClient,
  cursor: string | null,
): Promise<InstagramFeedPage> {
  const form: Record<string, string | number> = {
    is_prefetch: "0",
    feed_view_info: "",
    seen_posts: "",
    phone_id: stateString(ig, "phoneId"),
    is_pull_to_refresh: "0",
    battery_level: stateNumber(ig, "batteryLevel", 100),
    timezone_offset: stateNumber(ig, "timezoneOffset", 0),
    _csrftoken: stateString(ig, "cookieCsrfToken"),
    client_session_id: stateString(ig, "clientSessionId"),
    device_id: stateString(ig, "deviceId") || stateString(ig, "uuid"),
    _uuid: stateString(ig, "uuid"),
    is_charging: stateFlag(ig, "isCharging"),
    is_async_ads_in_headload_enabled: 0,
    rti_delivery_backend: 0,
    is_async_ads_double_request: 0,
    will_sound_on: 0,
    is_async_ads_rti: 0,
  };
  if (cursor !== null) {
    form["max_id"] = cursor;
    form["reason"] = "pagination";
  } else {
    form["reason"] = "cold_start_fetch";
  }
  const response = await ig.request.send({
    url: "/api/v1/feed/timeline/",
    method: "POST",
    headers: {
      "X-Ads-Opt-Out": 0,
      "X-Google-AD-ID": stateString(ig, "adid"),
      "X-DEVICE-ID": stateString(ig, "uuid"),
      "X-FB": 1,
    },
    form,
  });
  const body = asRecord(response)?.["body"] ?? response;
  const page = normalizeInstagramFeedPage(body, cursor);
  if (page === null) {
    throw new Error("Instagram returned an unexpected timeline response");
  }
  return page;
}

function reelsForm(ig: InstagramClient, cursor: string | null): Record<string, string> {
  const form: Record<string, string> = {
    _csrftoken: stateString(ig, "cookieCsrfToken"),
    _uuid: stateString(ig, "uuid"),
    device_id: stateString(ig, "deviceId") || stateString(ig, "uuid"),
    _uid: stateString(ig, "cookieUserId"),
    supported_capabilities_new: jsonField(stateField(ig, "supportedCapabilities")),
  };
  if (cursor !== null) form["max_id"] = cursor;
  return form;
}

async function requestReelsBody(
  ig: InstagramClient,
  endpoint: string,
  cursor: string | null,
): Promise<unknown> {
  const options =
    endpoint === "feed/reels_tray/"
      ? {
          url: `/api/v1/${endpoint}`,
          method: "POST",
          form: {
            supported_capabilities_new: jsonField(
              stateField(ig, "supportedCapabilities"),
            ),
            reason: "cold_start",
            _csrftoken: stateString(ig, "cookieCsrfToken"),
            _uuid: stateString(ig, "uuid"),
          },
        }
      : {
          url: `/api/v1/${endpoint}`,
          method: "POST",
          qs: { max_id: cursor ?? "" },
          headers: { "X-FB": 1 },
          form: reelsForm(ig, cursor),
        };
  const response = await ig.request.send(options);
  return asRecord(response)?.["body"] ?? response;
}

export class InstagramReelsUnavailableError extends Error {
  constructor(
    message: string,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = "InstagramReelsUnavailableError";
  }
}

/**
 * Reels via the private mobile API. Newer builds serve clips from
 * `/api/v1/clips/discover/` and `/api/v1/clips/connected/`; the older
 * `/api/v1/feed/reels_tray/` is kept as a last-resort fallback.
 */
export async function fetchInstagramReels(
  ig: InstagramClient,
  cursor: string | null,
  isFatal: (error: unknown) => boolean,
): Promise<InstagramReelsPage> {
  const endpoints = [
    "clips/discover/",
    "clips/connected/",
    "clips/home/",
    ...(cursor === null ? ["feed/reels_tray/"] : []),
  ];
  let lastError: unknown = new Error("Instagram reels are unavailable");
  let emptyPage: InstagramReelsPage | null = null;
  for (const endpoint of endpoints) {
    try {
      const body = await requestReelsBody(ig, endpoint, cursor);
      const page = normalizeInstagramReelsPage(body, cursor);
      if (page === null) continue;
      if (page.items.length > 0 || page.next_cursor !== null) return page;
      emptyPage ??= page;
    } catch (error) {
      if (isFatal(error)) throw error;
      lastError = error;
    }
  }
  if (emptyPage !== null) return emptyPage;
  throw new InstagramReelsUnavailableError(
    "Instagram reels are unavailable right now.",
    lastError,
  );
}
