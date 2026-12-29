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
  InstagramStoriesPage,
  InstagramStoryItem,
  InstagramStoryTrayItem,
} from "../types.js";

type Json = Record<string, unknown>;

export function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

export function asArray(value: unknown): unknown[] {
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

export function asId(value: unknown): string | null {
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

export function asCount(value: unknown): number | null {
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

/**
 * View count of a video. Instagram fills only some of these fields and sends
 * 0 in the others, so the first positive one wins. A zero is believed only
 * when the like count is a known zero too; otherwise the count is unknown.
 */
function viewCount(raw: Json): number | null {
  const counts = [
    raw["play_count"],
    raw["ig_play_count"],
    raw["view_count"],
    raw["video_view_count"],
    raw["video_play_count"],
    raw["fb_play_count"],
  ].map(asCount);
  const positive = firstPositive(...counts);
  if (positive !== null) return positive;
  return counts.includes(0) && asCount(raw["like_count"]) === 0 ? 0 : null;
}

/** Instagram sends microseconds in some timestamps; feed times are seconds. */
export function takenAtSeconds(value: unknown): number {
  const raw = asNumber(value);
  if (raw === null || raw <= 0) return 0;
  if (raw > 1e14) return clampTo(raw / 1_000_000, SAFE_INT_MAX);
  if (raw > 1e11) return clampTo(raw / 1_000, SAFE_INT_MAX);
  return clampTo(raw, SAFE_INT_MAX);
}

/**
 * Instagram CDN URLs carry a signature (`oh`) and expiry (`oe`) in the query.
 * The signature covers the size in `stp`, so any edit makes the CDN refuse the
 * picture. An unparsable URL is treated as signed: leave it alone.
 */
function isSignedCdnUrl(url: string): boolean {
  try {
    const { searchParams } = new URL(url);
    return searchParams.has("oh") || searchParams.has("oe");
  } catch {
    return true;
  }
}

/** Upgrade the legacy 150 px crop in-place, only when the URL is unsigned. */
function upgradeUnsignedCrop(raw: string | null, crop: string): string | null {
  const url = asHttpUrl(raw);
  if (url === null || isSignedCdnUrl(url)) return url;
  return url.replace(/s150x150/g, crop);
}

export function instagramBrowseAvatarUrl(raw: string | null): string | null {
  return upgradeUnsignedCrop(raw, "s320x320");
}

/** Reels cover art is displayed large; upgrade the small legacy crop. */
export function instagramBrowseThumbnailUrl(raw: string | null): string | null {
  return upgradeUnsignedCrop(raw, "s640x640");
}

const AVATAR_TARGET_PX = 320;

/**
 * The best profile photo Instagram itself supplied for a user, shared by
 * browsing and DMs. Larger pictures only come from the payload's own fields
 * (each URL has its own signature): the smallest HD version of at least
 * 320 px, then `hd_profile_pic_url_info`, `profile_pic_url_info`, and finally
 * the plain 150 px `profile_pic_url`.
 */
export function instagramUserAvatarUrl(user: Json): string | null {
  const versions = asArray(user["hd_profile_pic_versions"])
    .map(asRecord)
    .map((entry) => ({
      url: asHttpUrl(entry?.["url"]),
      width: asDimension(entry?.["width"]),
    }))
    .filter((entry) => entry.url !== null && entry.width >= AVATAR_TARGET_PX)
    .sort((left, right) => left.width - right.width);
  return instagramBrowseAvatarUrl(
    versions[0]?.url ??
      asHttpUrl(asRecord(user["hd_profile_pic_url_info"])?.["url"]) ??
      asHttpUrl(asRecord(user["profile_pic_url_info"])?.["url"]) ??
      asHttpUrl(user["profile_pic_url"]),
  );
}

/** The largest profile photo in the payload, for the opened full-size view. */
export function instagramFullAvatarUrl(user: Json): string | null {
  const largest = [
    ...asArray(user["hd_profile_pic_versions"]),
    user["hd_profile_pic_url_info"],
  ]
    .map(asRecord)
    .map((entry) => ({
      url: asHttpUrl(entry?.["url"]),
      width: asDimension(entry?.["width"]),
    }))
    .filter((entry) => entry.url !== null)
    .sort((left, right) => right.width - left.width)[0];
  return largest?.url ?? instagramUserAvatarUrl(user);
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
    avatar_url: instagramUserAvatarUrl(user),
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
    play_count: viewCount(media),
    like_count: asCount(media["like_count"]),
    comment_count: asCount(media["comment_count"]),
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

const COMMENT_ID_PATTERN = /^\d{1,30}$/;

/** Comment ids are plain decimal pks. Returns null for malformed input. */
export function normalizeInstagramCommentId(value: string): string | null {
  const trimmed = value.trim();
  return COMMENT_ID_PATTERN.test(trimmed) ? trimmed : null;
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
    play_count: viewCount(media),
    like_count: asCount(media["like_count"]),
    comment_count: asCount(media["comment_count"]),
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

export function stateString(ig: InstagramClient, key: string, fallback = ""): string {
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

/* ------------------------------------------------------------------------- */
/* Instagram Stories (read-only)                                             */
/* ------------------------------------------------------------------------- */

export class InstagramStoriesUnavailableError extends Error {
  constructor(
    message: string,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = "InstagramStoriesUnavailableError";
  }
}

const STORY_USER_PK_PATTERN = /^\d{1,30}$/;
const STORY_FALLBACK_MAX_USERS = 12;
const STORY_FALLBACK_CONCURRENCY = 2;
const STORY_FALLBACK_TIMEOUT_MS = 5_000;

/** Validate and normalize a numeric Instagram user pk for story lookups. */
export function normalizeInstagramUserPk(value: string): string | null {
  const trimmed = value.trim();
  return STORY_USER_PK_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Story media is rendered directly by the client, so only absolute https CDN
 * URLs are accepted (unlike legacy feed helpers that allow http).
 */
function asHttpsUrl(value: unknown): string | null {
  const text = asString(value);
  if (text === null) return null;
  const trimmed = text.trim();
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

function pickStoryImageCandidate(raw: Json): ImageChoice | null {
  const versions = asRecord(raw["image_versions2"]);
  const candidates = asArray(versions?.["candidates"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  let best: ImageChoice | null = null;
  let bestArea = -1;
  for (const candidate of candidates) {
    const url = asHttpsUrl(candidate["url"]);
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
  const fallback = asHttpsUrl(raw["display_url"]);
  if (fallback === null) return null;
  return { url: fallback, width: 0, height: 0 };
}

function pickStoryVideoCandidate(raw: Json): VideoChoice | null {
  const versions = asArray(raw["video_versions"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  let best: VideoChoice | null = null;
  let bestArea = -1;
  for (const candidate of versions) {
    const url = asHttpsUrl(candidate["url"]);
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
  const fallback = asHttpsUrl(raw["video_url"]);
  if (fallback === null) return null;
  return { url: fallback, width: 0, height: 0 };
}

function optionalTimestampSeconds(value: unknown): number | null {
  const raw = asNumber(value);
  if (raw === null || raw <= 0) return null;
  return takenAtSeconds(raw);
}

function maxTimestamp(
  values: Array<number | null | undefined>,
): number | null {
  let best: number | null = null;
  for (const value of values) {
    if (value === null || value === undefined || value <= 0) continue;
    if (best === null || value > best) best = value;
  }
  return best;
}

function storySeenCount(value: unknown): number {
  if (value === true) return 1;
  if (value === false || value === null || value === undefined) return 0;
  const raw = asCount(value);
  return raw ?? 0;
}

function storyHasAudio(raw: Json): boolean {
  const value = raw["has_audio"];
  return value === true || value === 1 || value === "1" || value === "true";
}

/** Normalize one Instagram story media item (image or video). */
export function normalizeInstagramStoryItem(
  raw: unknown,
): InstagramStoryItem | null {
  const media = asRecord(raw);
  if (media === null) return null;
  const pk = asId(media["pk"]) ?? asId(media["id"]);
  const id = asId(media["id"]) ?? pk;
  if (id === null || pk === null) return null;

  const videoMedia = isVideoMedia(media);
  const video = videoMedia ? pickStoryVideoCandidate(media) : null;
  const image = pickStoryImageCandidate(media);
  if (videoMedia ? video === null : image === null) return null;

  const url = videoMedia ? video!.url : image!.url;
  const width =
    firstPositive(
      video?.width,
      image?.width,
      asDimension(media["original_width"]),
      asDimension(media["width"]),
    ) ?? 0;
  const height =
    firstPositive(
      video?.height,
      image?.height,
      asDimension(media["original_height"]),
      asDimension(media["height"]),
    ) ?? 0;
  let thumbnail: string | null = null;
  if (videoMedia) {
    thumbnail =
      image !== null
        ? instagramBrowseThumbnailUrl(image.url) ?? image.url
        : instagramBrowseThumbnailUrl(asHttpsUrl(media["thumbnail_url"]));
  }
  return {
    id,
    pk,
    media_type: videoMedia ? "video" : "image",
    url,
    thumbnail_url: thumbnail,
    width,
    height,
    duration_ms: videoMedia ? durationMs(media) : null,
    taken_at: takenAtSeconds(media["taken_at"]),
    expiring_at: optionalTimestampSeconds(media["expiring_at"]),
    has_audio: videoMedia && storyHasAudio(media),
  };
}

function normalizeStoryItems(
  entries: unknown[],
): InstagramStoryItem[] {
  const seen = new Set<string>();
  const items: InstagramStoryItem[] = [];
  for (const entry of entries) {
    const item = normalizeInstagramStoryItem(entry);
    if (item === null || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

function storyItemSummary(
  items: InstagramStoryItem[],
  rawLatest: number,
  rawExpiring: number | null,
): { latest_taken_at: number; expiring_at: number | null } {
  return {
    latest_taken_at:
      maxTimestamp([rawLatest > 0 ? rawLatest : null, ...items.map((item) => item.taken_at)]) ?? 0,
    expiring_at: maxTimestamp([
      rawExpiring,
      ...items.map((item) => item.expiring_at),
    ]),
  };
}

function mergeStoryItems(
  first: InstagramStoryItem[],
  second: InstagramStoryItem[],
): InstagramStoryItem[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  const seen = new Set(first.map((item) => item.id));
  const merged = [...first];
  for (const item of second) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * Normalize the `reels_tray` response into tray entries. Tray order is
 * preserved (Instagram ranks it), duplicate user pks are merged, and entries
 * that plausibly have stories (media_count / latest_reel_media) but omitted
 * `items` are kept with an empty list so the fetcher can try the per-user
 * fallback. Malformed bodies and `status: "fail"` return null.
 */
export function normalizeInstagramStoriesTray(
  body: unknown,
): InstagramStoryTrayItem[] | null {
  const root = asRecord(body);
  if (root === null) return null;
  if (root["status"] === "fail" || root["status"] === "failed") return null;
  if (!Array.isArray(root["tray"])) return null;

  const byPk = new Map<string, InstagramStoryTrayItem>();
  const order: string[] = [];
  for (const rawEntry of asArray(root["tray"])) {
    const entry = asRecord(rawEntry);
    if (entry === null) continue;
    const rawItems = asArray(entry["items"]);
    const firstItemUser = asRecord(asRecord(rawItems[0])?.["user"]);
    const user =
      normalizeInstagramAuthor(entry["user"] ?? entry["owner"]) ??
      normalizeInstagramAuthor(firstItemUser);
    if (user === null) continue;

    const items = normalizeStoryItems(rawItems);
    const mediaCountRaw = asCount(entry["media_count"]) ?? 0;
    const latestReelMedia = takenAtSeconds(entry["latest_reel_media"]);
    const expiringRaw = optionalTimestampSeconds(entry["expiring_at"]);
    const hasPotentialItems =
      mediaCountRaw > 0 || latestReelMedia > 0 || rawItems.length > 0;
    if (items.length === 0 && !hasPotentialItems) continue;

    const summary = storyItemSummary(items, latestReelMedia, expiringRaw);
    const candidate: InstagramStoryTrayItem = {
      user,
      latest_taken_at: summary.latest_taken_at,
      expiring_at: summary.expiring_at,
      media_count: Math.max(mediaCountRaw, items.length),
      seen_count: storySeenCount(entry["seen"] ?? entry["seen_count"]),
      items,
    };

    const existing = byPk.get(user.pk);
    if (existing === undefined) {
      byPk.set(user.pk, candidate);
      order.push(user.pk);
      continue;
    }
    existing.items = mergeStoryItems(existing.items, candidate.items);
    existing.media_count = Math.max(
      existing.media_count,
      candidate.media_count,
      existing.items.length,
    );
    existing.latest_taken_at = Math.max(
      existing.latest_taken_at,
      candidate.latest_taken_at,
    );
    existing.expiring_at = maxTimestamp([
      existing.expiring_at,
      candidate.expiring_at,
    ]);
    existing.seen_count = Math.max(existing.seen_count, candidate.seen_count);
  }
  return order.map((pk) => byPk.get(pk)!);
}

/**
 * Normalize a single-user story response (`GET /api/v1/feed/user/<pk>/story/`).
 * Returns null when the user has no active story (missing `reel` or no items).
 */
export function normalizeInstagramUserStory(
  body: unknown,
  fallbackPk?: string,
): InstagramStoryTrayItem | null {
  const root = asRecord(body);
  if (root === null) return null;
  if (root["status"] === "fail" || root["status"] === "failed") return null;
  const reel = asRecord(root["reel"]);
  if (reel === null) return null;
  const user =
    normalizeInstagramAuthor(reel["user"]) ??
    (fallbackPk === undefined
      ? null
      : normalizeInstagramAuthor({ pk: fallbackPk }));
  if (user === null) return null;
  const items = normalizeStoryItems(asArray(reel["items"]));
  if (items.length === 0) return null;
  const mediaCountRaw = asCount(reel["media_count"]) ?? 0;
  const summary = storyItemSummary(
    items,
    takenAtSeconds(reel["latest_reel_media"]),
    optionalTimestampSeconds(reel["expiring_at"]),
  );
  return {
    user,
    latest_taken_at: summary.latest_taken_at,
    expiring_at: summary.expiring_at,
    media_count: Math.max(mediaCountRaw, items.length),
    seen_count: storySeenCount(reel["seen"] ?? reel["seen_count"]),
    items,
  };
}

/**
 * Resolve one user's active story reel (read-only). Returns null when the user
 * has no active stories; auth/network errors propagate to the session mapper.
 */
export async function resolveInstagramUserStory(
  ig: InstagramClient,
  pk: string,
): Promise<InstagramStoryTrayItem | null> {
  const userPk = normalizeInstagramUserPk(pk);
  if (userPk === null) {
    throw new BadRequestError("user_pk must be a numeric Instagram user pk");
  }
  const response = await ig.request.send({
    url: `/api/v1/feed/user/${userPk}/story/`,
    method: "GET",
    qs: {
      supported_capabilities_new: jsonField(
        stateField(ig, "supportedCapabilities"),
      ),
    },
  });
  const body = asRecord(response)?.["body"] ?? response;
  const root = asRecord(body);
  if (root === null) {
    throw new Error("Instagram returned an unexpected story response");
  }
  if (root["status"] === "fail" || root["status"] === "failed") {
    throw new Error("Instagram returned an unexpected story response");
  }
  if (root["reel"] === null || root["reel"] === undefined) return null;
  const reel = normalizeInstagramUserStory(root, userPk);
  if (reel === null) {
    const rawReel = asRecord(root["reel"]);
    if (rawReel !== null && Array.isArray(rawReel["items"])) {
      // Valid response but no usable items (expired/already ended).
      return null;
    }
    throw new Error("Instagram returned an unexpected story response");
  }
  return reel;
}

function selfInstagramUserPk(ig: InstagramClient): string | null {
  const candidates: string[] = [stateString(ig, "cookieUserId")];
  try {
    const state = ig.state as unknown as {
      extractCookieValue?: (key: string) => string;
    };
    if (typeof state.extractCookieValue === "function") {
      candidates.push(state.extractCookieValue("ds_user_id"));
    }
  } catch {
    // Older/partial states may not expose cookies; rely on cookieUserId.
  }
  for (const candidate of candidates) {
    const pk = normalizeInstagramUserPk(candidate);
    if (pk !== null) return pk;
  }
  return null;
}

function withStoryTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Instagram story request timed out"));
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

async function boundedStoryFallback<T>(
  pks: string[],
  fetchOne: (pk: string) => Promise<T | null>,
): Promise<Array<T | null>> {
  const results = new Array<T | null>(pks.length).fill(null);
  let nextIndex = 0;
  const workerCount = Math.min(STORY_FALLBACK_CONCURRENCY, pks.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= pks.length) return;
      results[index] = await fetchOne(pks[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Followed users' story tray via the private mobile API
 * (`POST /api/v1/feed/reels_tray/`). Some accounts omit per-entry `items`, so
 * bounded per-user fallbacks fill them in. Never marks stories as seen.
 */
export async function fetchInstagramStories(
  ig: InstagramClient,
  isFatal: (error: unknown) => boolean = () => false,
): Promise<InstagramStoriesPage> {
  let body: unknown;
  try {
    const response = await ig.request.send({
      url: "/api/v1/feed/reels_tray/",
      method: "POST",
      form: {
        supported_capabilities_new: jsonField(
          stateField(ig, "supportedCapabilities"),
        ),
        reason: "cold_start",
        _csrftoken: stateString(ig, "cookieCsrfToken"),
        _uuid: stateString(ig, "uuid"),
      },
    });
    body = asRecord(response)?.["body"] ?? response;
  } catch (error) {
    if (isFatal(error)) throw error;
    throw new InstagramStoriesUnavailableError(
      "Instagram stories are unavailable right now.",
      error,
    );
  }

  const normalized = normalizeInstagramStoriesTray(body);
  if (normalized === null) {
    throw new InstagramStoriesUnavailableError(
      "Instagram stories are unavailable right now.",
      new Error("Instagram returned an unexpected stories response"),
    );
  }

  const fetchFallback = async (
    pk: string,
  ): Promise<InstagramStoryTrayItem | null> => {
    try {
      return await withStoryTimeout(
        resolveInstagramUserStory(ig, pk),
        STORY_FALLBACK_TIMEOUT_MS,
      );
    } catch (error) {
      if (isFatal(error)) throw error;
      return null;
    }
  };

  const missingPks = normalized
    .filter((entry) => entry.items.length === 0)
    .map((entry) => normalizeInstagramUserPk(entry.user.pk))
    .filter((pk): pk is string => pk !== null)
    .slice(0, STORY_FALLBACK_MAX_USERS);
  const attempted = new Set(missingPks);
  const fallbackResults = await boundedStoryFallback(
    missingPks,
    fetchFallback,
  );
  for (let index = 0; index < normalized.length; index += 1) {
    const entry = normalized[index]!;
    if (entry.items.length > 0) continue;
    const pk = normalizeInstagramUserPk(entry.user.pk);
    if (pk === null) continue;
    const fallbackIndex = missingPks.indexOf(pk);
    if (fallbackIndex < 0) continue;
    const fallback = fallbackResults[fallbackIndex];
    if (fallback === null || fallback === undefined) continue;
    entry.items = mergeStoryItems(entry.items, fallback.items);
    entry.media_count = Math.max(entry.media_count, fallback.media_count);
    entry.latest_taken_at = Math.max(
      entry.latest_taken_at,
      fallback.latest_taken_at,
    );
    entry.expiring_at = maxTimestamp([entry.expiring_at, fallback.expiring_at]);
    entry.seen_count = Math.max(entry.seen_count, fallback.seen_count);
  }

  const tray = normalized.filter((entry) => entry.items.length > 0);

  // The signed-in account's own story is normally in the tray; if Instagram
  // omitted it entirely, make one bounded fallback attempt so it is included.
  const selfPk = selfInstagramUserPk(ig);
  if (
    selfPk !== null &&
    !attempted.has(selfPk) &&
    !tray.some((entry) => entry.user.pk === selfPk)
  ) {
    const own = await fetchFallback(selfPk);
    if (own !== null && own.items.length > 0) tray.unshift(own);
  }

  return {
    status: "ok",
    tray,
    fetched_at: new Date().toISOString(),
  };
}
