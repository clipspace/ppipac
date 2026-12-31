/**
 * Pure helpers for shared Instagram reel/post links and inline playback.
 *
 * A reel/post link arrives as plain message text (with or without a link
 * preview) or as shared-post metadata. Detection, response normalization and
 * playback/error decisions live here so the chat card and the full-screen post
 * viewer stay thin and the edge cases can be tested without a device.
 */

import { pickStreamUrl } from "./media-playback";

/** One photo or video of a post/carousel, normalized for the viewer. */
export interface InstagramMediaItem {
  type: "image" | "video";
  url: string;
  /** Stable server-proxied stream URL when supplied. */
  streamUrl?: string | null;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

/**
 * Compact post model used by the inline card and the full-screen viewer.
 * Legacy single-video fields are kept alongside the ordered `media` list so
 * old cards keep working while carousels and photo posts get richer metadata.
 */
export interface InlineInstagramMedia {
  id: string;
  kind: "post" | "reel";
  shortcode: string | null;
  mediaId: string | null;
  author: string;
  authorFullName: string | null;
  authorAvatarUrl: string | null;
  caption: string;
  /** Legacy primary video URL; empty for photo-only posts. */
  videoUrl: string;
  /** Stable server-proxied stream URL for the primary video when supplied. */
  streamUrl?: string | null;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Ordered slides of the post or carousel (at least one when non-null). */
  media: InstagramMediaItem[];
}

export type InstagramReelErrorKind =
  | "session-expired"
  | "personal-session"
  | "rate-limited"
  | "not-found"
  | "offline"
  | "unavailable";

const INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);
const INSTAGRAM_MEDIA_KINDS = new Set(["reel", "reels", "p", "tv"]);

function isInstagramShortcode(value: string): boolean {
  return (
    value.length >= 5 &&
    value.length <= 32 &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

/**
 * Extract the shortcode from a shared Instagram reel/post URL, or `null`.
 * Mirrors the server's URL rule: only instagram.com hosts, only
 * `/reel|/reels|/p|/tv/<shortcode>` paths, no credentials and no port.
 */
export function instagramReelShortcode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  if (!INSTAGRAM_HOSTS.has(url.hostname.toLowerCase())) return null;
  const path = url.pathname.replace(/\/$/, "");
  const parts = path.split("/");
  if (parts.length !== 3 || parts[0] !== "") return null;
  const kind = parts[1] ?? "";
  const shortcode = parts[2] ?? "";
  if (!INSTAGRAM_MEDIA_KINDS.has(kind)) return null;
  return isInstagramShortcode(shortcode) ? shortcode : null;
}

/** True when a message link should render the inline reel/post card. */
export function isInstagramReelUrl(raw: string): boolean {
  return instagramReelShortcode(raw) !== null;
}

/**
 * Extract the shared Instagram post URL stamped by ingest into
 * `raw_metadata.instagram_post_url`, falling back to the shortcode when the
 * message text carries no URL. Invalid/foreign URLs are ignored.
 */
export function instagramPostUrlFromMetadata(raw: unknown): string | null {
  const record = asRecord(raw);
  if (!record) return null;
  const direct = textValue(record.instagram_post_url);
  if (direct && instagramReelShortcode(direct) !== null) return direct;
  const shortcode = textValue(record.instagram_shortcode);
  if (shortcode && isInstagramShortcode(shortcode)) {
    return `https://www.instagram.com/p/${shortcode}/`;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function idValue(value: unknown): string | null {
  if (typeof value === "string") return textValue(value);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || !url.hostname) return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function positiveDimension(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function durationValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return null;
}

function normalizeAuthor(value: unknown): {
  username: string;
  fullName: string | null;
  avatarUrl: string | null;
} {
  if (typeof value === "string") {
    const username = value.trim().replace(/^@+/, "") || "instagram";
    return { username, fullName: null, avatarUrl: null };
  }
  const record = asRecord(value) ?? {};
  const username =
    textValue(record.username)?.replace(/^@+/, "") || "instagram";
  const fullName = textValue(record.full_name) ?? textValue(record.fullName);
  const avatarUrl =
    httpsUrl(record.avatar_url) ?? httpsUrl(record.profile_pic_url);
  return { username, fullName, avatarUrl };
}

function normalizeMediaItem(
  value: unknown,
  fallback: {
    width: number | null;
    height: number | null;
    durationMs: number | null;
  } = { width: null, height: null, durationMs: null },
): InstagramMediaItem | null {
  const record = asRecord(value);
  if (!record) return null;
  const rawType =
    textValue(record.type)?.toLowerCase() ??
    textValue(record.kind)?.toLowerCase() ??
    null;
  if (
    rawType !== null &&
    rawType !== "image" &&
    rawType !== "video" &&
    rawType !== "photo"
  ) {
    return null;
  }
  const videoHint =
    rawType === "video" ||
    httpsUrl(record.video_url) !== null ||
    (typeof record.url === "string" && /\.mp4(\?|$)/i.test(record.url));
  const type: InstagramMediaItem["type"] =
    rawType === "image" || rawType === "photo"
      ? "image"
      : videoHint
        ? "video"
        : "image";
  const url =
    httpsUrl(record.url) ??
    (type === "video" ? httpsUrl(record.video_url) : null) ??
    null;
  if (!url) return null;
  const thumbnailUrl =
    httpsUrl(record.thumbnail_url) ??
    httpsUrl(record.poster_url) ??
    (type === "video" ? httpsUrl(record.image_url) : null);
  const streamUrl = type === "video" ? pickStreamUrl(record) : null;
  return {
    type,
    url,
    ...(streamUrl ? { streamUrl } : {}),
    thumbnailUrl,
    width: positiveDimension(record.width) ?? fallback.width,
    height: positiveDimension(record.height) ?? fallback.height,
    durationMs:
      durationValue(record.duration_ms) ??
      (type === "video" ? fallback.durationMs : null),
  };
}

/**
 * Normalize one post/reel item from either the new superset shape
 * (`{ kind, shortcode, media_id, author, caption, video_url, media: [...] }`)
 * or the legacy reel shape (top-level `video_url` only).
 */
export function normalizeInstagramMediaItem(
  value: unknown,
): InlineInstagramMedia | null {
  const record = asRecord(value);
  if (!record) return null;

  const width = positiveDimension(
    record.width ?? record.original_width,
  );
  const height = positiveDimension(
    record.height ?? record.original_height,
  );
  const durationMs = durationValue(record.duration_ms);
  const topVideo = httpsUrl(record.video_url);
  const topStream = pickStreamUrl(record);
  const topThumbnail =
    httpsUrl(record.thumbnail_url) ??
    httpsUrl(record.poster_url) ??
    httpsUrl(record.image_url);

  const rawMedia = Array.isArray(record.media) ? record.media : [];
  const media: InstagramMediaItem[] = [];
  rawMedia.forEach((entry) => {
    const normalized = normalizeMediaItem(entry, {
      width,
      height,
      durationMs,
    });
    if (normalized) media.push(normalized);
  });

  // Older bridges only return the legacy fields; synthesize a single slide
  // from them. Photo-only posts often have an empty video_url and only a
  // thumbnail/image, so a photo fallback is accepted for that case; a
  // malformed non-empty video_url is still rejected.
  const rawVideoUrl =
    typeof record.video_url === "string" ? record.video_url.trim() : "";
  if (media.length === 0) {
    if (topVideo) {
      media.push({
        type: "video",
        url: topVideo,
        ...(topStream ? { streamUrl: topStream } : {}),
        thumbnailUrl: topThumbnail,
        width,
        height,
        durationMs,
      });
    } else if (rawVideoUrl === "" && topThumbnail) {
      media.push({
        type: "image",
        url: topThumbnail,
        thumbnailUrl: null,
        width,
        height,
        durationMs: null,
      });
    }
  }
  if (media.length === 0) return null;

  if (topStream && !media.some((entry) => entry.type === "video" && entry.streamUrl)) {
    const target = media.find((entry) => entry.type === "video");
    if (target) target.streamUrl = topStream;
  }
  const firstVideo = media.find((entry) => entry.type === "video") ?? null;
  const shortcodeRaw = textValue(record.shortcode);
  const shortcode =
    shortcodeRaw && isInstagramShortcode(shortcodeRaw) ? shortcodeRaw : null;
  const mediaId = idValue(record.media_id) ?? idValue(record.id);
  const id =
    idValue(record.id) ??
    mediaId ??
    shortcode ??
    `instagram-${media[0]!.url}`;
  const kindRaw = textValue(record.kind)?.toLowerCase();
  const kind: InlineInstagramMedia["kind"] =
    kindRaw === "reel" || kindRaw === "post"
      ? kindRaw
      : media.length === 1 && media[0]!.type === "video"
        ? "reel"
        : "post";
  const author = normalizeAuthor(record.author ?? record.user);
  const caption =
    textValue(record.caption) ??
    textValue(record.title) ??
    "";

  return {
    id,
    kind,
    shortcode,
    mediaId,
    author: author.username,
    authorFullName: author.fullName,
    authorAvatarUrl: author.avatarUrl,
    caption,
    videoUrl: topVideo ?? firstVideo?.url ?? "",
    ...(topStream ?? firstVideo?.streamUrl
      ? { streamUrl: topStream ?? firstVideo?.streamUrl ?? null }
      : {}),
    thumbnailUrl:
      topThumbnail ??
      media[0]!.thumbnailUrl ??
      (media[0]!.type === "image" ? media[0]!.url : null),
    width,
    height,
    durationMs,
    media,
  };
}

/**
 * Validate a `GET /accounts/{id}/instagram/media?url=...` response into the
 * viewer model. Accepts both the current `{ items: [item] }` envelope and a
 * bare item object (the bridge superset), plus the legacy reel shape.
 */
export function normalizeInstagramMediaResponse(
  raw: unknown,
): InlineInstagramMedia | null {
  const record = asRecord(raw);
  if (!record) return null;
  let itemRaw: unknown = null;
  if (Array.isArray(record.items)) {
    if (record.items.length === 0) return null;
    itemRaw = record.items[0];
  } else if (Array.isArray(record.media) || record.video_url !== undefined || record.media_id !== undefined || record.shortcode !== undefined) {
    itemRaw = record;
  } else {
    return null;
  }
  return normalizeInstagramMediaItem(itemRaw);
}

/** True when a response is a simple single-video reel the inline card can play. */
export function instagramMediaIsSingleVideo(
  media: InlineInstagramMedia | null | undefined,
): boolean {
  return (
    media !== null &&
    media !== undefined &&
    media.media.length === 1 &&
    media.media[0]?.type === "video"
  );
}

/** Clamp a carousel page index to `[0, count - 1]`; empty sets settle on 0. */
export function clampInstagramPage(index: number, count: number): number {
  if (!Number.isInteger(count) || count <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.min(count - 1, Math.max(0, Math.trunc(index)));
}

/** Turn a media-lookup failure into an honest, user-facing error kind. */
export function instagramReelErrorKind(error: unknown): InstagramReelErrorKind {
  const record =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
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
    return "personal-session";
  }
  if (status === 429 || code === "too_many_requests") return "rate-limited";
  if (code === "instagram_media_not_playable") return "unavailable";
  if (status === 404 || code === "not_found") return "not-found";
  if (status === 0) return "offline";
  return "unavailable";
}

export interface ReelInlinePlaybackContext {
  /** The viewer asked to play this reel (poster was tapped). */
  started: boolean;
  /** Playback failed; the card falls back to a poster + open link. */
  failed: boolean;
  /** The message row is inside the list viewport. */
  inViewport: boolean;
  /** The app is foregrounded. */
  appActive: boolean;
  /** The chat screen is focused. */
  screenFocused: boolean;
}

/**
 * Inline playback is only allowed while the card is visible, the app is in the
 * foreground and the chat screen is focused. Scrolling away, backgrounding or
 * leaving the screen pauses (and gives up the arbiter slot) immediately.
 */
export function reelInlineShouldPlay(ctx: ReelInlinePlaybackContext): boolean {
  return (
    ctx.started &&
    !ctx.failed &&
    ctx.inViewport &&
    ctx.appActive &&
    ctx.screenFocused
  );
}
