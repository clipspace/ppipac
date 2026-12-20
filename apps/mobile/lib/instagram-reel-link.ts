/**
 * Pure helpers for shared Instagram reel/post links and inline playback.
 *
 * A reel link arrives as plain message text (with or without a link preview).
 * Detection, response normalization and playback/error decisions live here so
 * the chat card stays thin and the edge cases can be tested without a device.
 */

import { normalizeInstagramReelItem } from "./experimental-instagram";

/** The compact media shape the inline chat card needs. */
export interface InlineInstagramMedia {
  id: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  author: string;
  caption: string;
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

/** True when a message link should render the inline reel card. */
export function isInstagramReelUrl(raw: string): boolean {
  return instagramReelShortcode(raw) !== null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Validate `{ items: [InstagramReelItem] }` from
 * `GET /accounts/{id}/instagram/media?url=...` into the inline card shape.
 * Requires an absolute https video URL; a bad thumbnail is dropped.
 */
export function normalizeInstagramMediaResponse(
  raw: unknown,
): InlineInstagramMedia | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.items) || record.items.length === 0) return null;
  const item = normalizeInstagramReelItem(record.items[0], 0);
  if (!item) return null;
  const videoUrl = httpsUrl(item.video_url);
  if (!videoUrl) return null;
  return {
    id: item.id,
    videoUrl,
    thumbnailUrl: httpsUrl(item.thumbnail_url),
    width: item.width,
    height: item.height,
    durationMs: item.duration_ms,
    author: item.author.username,
    caption: item.caption,
  };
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
