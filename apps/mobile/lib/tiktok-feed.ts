/**
 * Pure helpers for the curated TikTok feed source (P3).
 *
 * TikTok's v1 feed is an explicit, device-local list of public video URLs.
 * The server resolves each link through TikTok's oEmbed endpoint and returns
 * only public metadata (title, author, poster). Everything here is
 * renderer-free: URL validation/normalization mirroring the server's host and
 * path rules, the oEmbed -> FeedPost normalizer and small list helpers used by
 * the settings screen and the source adapter.
 */

import type { FeedAuthor, FeedPost, FeedPostMedia } from "./experimental-feed";
import type { TikTokOEmbedResponse } from "./types";

export const TIKTOK_FEED_MAX_URLS = 50;
export const TIKTOK_MAX_URL_LENGTH = 512;

const TIKTOK_ALLOWED_HOSTS = new Set([
  "www.tiktok.com",
  "tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
]);
const TIKTOK_SHORT_HOSTS = new Set(["vm.tiktok.com", "vt.tiktok.com"]);
const TIKTOK_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const TIKTOK_USERNAME_RE = /^[A-Za-z0-9._-]+$/;

function validSegment(segment: string, maxLen: number): boolean {
  return (
    segment.length > 0 &&
    segment.length <= maxLen &&
    TIKTOK_SEGMENT_RE.test(segment)
  );
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const next = cleanString(value);
  return next === "" ? null : next;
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

function httpUrl(value: unknown): string | null {
  const next = optionalText(value);
  return next !== null && /^https?:\/\//i.test(next) ? next : null;
}

/** Remote feed images must be HTTPS; anything else is dropped. */
function secureImageUrl(value: unknown): string | null {
  const next = optionalText(value);
  return next !== null && /^https:\/\/\S+$/i.test(next) ? next : null;
}

/**
 * Validate and canonicalize one TikTok video URL.
 *
 * Mirrors the server's allowlist and path rules so the settings screen can
 * reject bad links immediately and the feed never sends garbage upstream.
 * Supported forms:
 *   - https://www.tiktok.com/@user/video/123...
 *   - https://tiktok.com/@user/video/123... (and m.tiktok.com, http(s))
 *   - https://vm.tiktok.com/CODE/ and https://vt.tiktok.com/CODE/
 * Returns the canonical URL string (fragment stripped, no trailing slash) or
 * null when the input is not a valid TikTok video link.
 */
export function normalizeTikTokUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if ([...trimmed].length > TIKTOK_MAX_URL_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!TIKTOK_ALLOWED_HOSTS.has(host)) return null;

  const path = parsed.pathname;
  if (!path.startsWith("/")) return null;
  const stripped = path.replace(/\/+$/, "");

  if (TIKTOK_SHORT_HOSTS.has(host)) {
    const withoutSlash = stripped.slice(1);
    if (!withoutSlash || utf8ByteLength(withoutSlash) > 256) return null;
    const segments = withoutSlash.split("/");
    if (segments.length > 3) return null;
    if (segments.some((segment) => !validSegment(segment, 128))) return null;
  } else {
    const segments = stripped.split("/");
    if (segments.length !== 4 || segments[0] !== "") return null;
    const userSegment = segments[1] ?? "";
    const kind = segments[2] ?? "";
    const videoId = segments[3] ?? "";
    if (!userSegment.startsWith("@")) return null;
    const username = userSegment.slice(1);
    if (
      username.length === 0 ||
      username.length > 64 ||
      !TIKTOK_USERNAME_RE.test(username)
    ) {
      return null;
    }
    if (kind !== "video" || !validSegment(videoId, 64)) return null;
  }

  parsed.hash = "";
  parsed.pathname = stripped;
  return parsed.toString();
}

/**
 * A normalized full video URL (`/@user/video/<id>`), never a short link.
 * Short hosts only carry an opaque code, not the numeric video identity.
 */
function tiktokFullVideoFromUrl(
  raw: unknown,
): { url: string; id: string } | null {
  const normalized = normalizeTikTokUrl(raw);
  if (!normalized) return null;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  if (TIKTOK_SHORT_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  const id = tiktokVideoIdFromUrl(normalized);
  return id ? { url: normalized, id } : null;
}

function decodeHtmlAttr(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim();
}

/** Extract the canonical video URL from a TikTok embed blockquote `cite`. */
function canonicalUrlFromOEmbedHtml(html: unknown): string | null {
  if (typeof html !== "string" || html === "") return null;
  const match = /\bcite\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(html);
  if (!match) return null;
  const raw = decodeHtmlAttr(match[1] ?? match[2] ?? "");
  return tiktokFullVideoFromUrl(raw)?.url ?? null;
}

/** Extract `data-video-id` from a TikTok embed blockquote. */
function videoIdFromOEmbedHtml(html: unknown): string | null {
  if (typeof html !== "string" || html === "") return null;
  const match = /\bdata-video-id\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(html);
  if (!match) return null;
  const id = decodeHtmlAttr(match[1] ?? match[2] ?? "");
  return validSegment(id, 64) ? id : null;
}

function fnv1a(input: string, seed: number): number {
  let hash = seed;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Two independent 32-bit FNV-1a passes -> deterministic 16-hex id. */
function metadataHash(input: string): string {
  const first = fnv1a(input, 0x811c9dc5).toString(16).padStart(8, "0");
  const second = fnv1a(input, 0x01000193).toString(16).padStart(8, "0");
  return `${first}${second}`;
}

/** Stable video / short-link id extracted from a validated TikTok URL. */
export function tiktokVideoIdFromUrl(raw: unknown): string | null {
  const normalized = normalizeTikTokUrl(raw);
  if (!normalized) return null;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  const segments = path.split("/");
  if (TIKTOK_SHORT_HOSTS.has(parsed.hostname.toLowerCase())) {
    return segments[segments.length - 1] || null;
  }
  return segments.length === 4 ? segments[3] || null : null;
}

/**
 * Username from a TikTok profile URL (`/@user`) or a full video URL. Short
 * links carry no username, so they return null.
 */
export function tiktokUsernameFromUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!TIKTOK_ALLOWED_HOSTS.has(host) || TIKTOK_SHORT_HOSTS.has(host)) {
    return null;
  }
  const stripped = parsed.pathname.replace(/\/+$/, "");
  const segments = stripped.split("/");
  if (segments.length < 2 || segments[0] !== "") return null;
  const userSegment = segments[1] ?? "";
  if (!userSegment.startsWith("@")) return null;
  const username = userSegment.slice(1);
  return username.length > 0 && username.length <= 64 && TIKTOK_USERNAME_RE.test(username)
    ? username
    : null;
}

/** Normalize a stored list: valid, unique, order preserved, bounded. */
export function normalizeTikTokUrlList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (urls.length >= TIKTOK_FEED_MAX_URLS) break;
    const normalized = normalizeTikTokUrl(entry);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    urls.push(normalized);
  }
  return urls;
}

export type TikTokUrlAddStatus = "added" | "duplicate" | "limit" | "invalid";

export interface TikTokUrlAddResult {
  urls: string[];
  status: TikTokUrlAddStatus;
  /** The normalized URL when the status is `added`. */
  url?: string;
}

/** Add one pasted URL to the curated list with explicit validation feedback. */
export function addTikTokUrl(
  existing: readonly string[],
  raw: unknown,
): TikTokUrlAddResult {
  const urls = normalizeTikTokUrlList(existing);
  const normalized = normalizeTikTokUrl(raw);
  if (!normalized) return { urls, status: "invalid" };
  if (urls.includes(normalized)) return { urls, status: "duplicate" };
  if (urls.length >= TIKTOK_FEED_MAX_URLS) return { urls, status: "limit" };
  return { urls: [...urls, normalized], status: "added", url: normalized };
}

export function removeTikTokUrl(
  existing: readonly string[],
  raw: unknown,
): string[] {
  const target = normalizeTikTokUrl(raw) ?? cleanString(raw);
  if (!target) return normalizeTikTokUrlList(existing);
  return normalizeTikTokUrlList(existing).filter((url) => url !== target);
}

/** Stable cache scope for a curated URL set (order-sensitive, bounded). */
export function tiktokUrlSetKey(value: unknown): string {
  const urls = normalizeTikTokUrlList(value);
  const joined = urls.join("\n");
  let hash = 0x811c9dc5;
  for (let index = 0; index < joined.length; index += 1) {
    hash ^= joined.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `curated-${urls.length}-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function tiktokFeedCacheScope(value: unknown): string {
  return `tiktok:${tiktokUrlSetKey(value)}`;
}

/** Map HTTP statuses from the oEmbed proxy to stable contract error codes. */
export function tiktokOEmbedErrorCode(status: number, fallback: string): string {
  switch (status) {
    case 400:
      return "invalid_request";
    case 404:
      return "not_found";
    case 429:
      return "rate_limited";
    case 502:
      return "bridge_unavailable";
    default:
      return fallback;
  }
}

/**
 * Validate the proxy envelope. Optional fields are omitted when TikTok does
 * not return them; a response without status `ok` or a URL is malformed.
 */
export function normalizeTikTokOEmbedResponse(
  raw: unknown,
): TikTokOEmbedResponse | null {
  const record = asRecord(raw);
  if (!record) return null;
  if (record.status !== "ok") return null;
  const url = optionalText(record.url);
  if (!url) return null;
  const response: TikTokOEmbedResponse = {
    status: "ok",
    url,
    title: cleanString(record.title),
  };
  const authorName = optionalText(record.author_name);
  if (authorName !== null) response.author_name = authorName;
  const authorUrl = optionalText(record.author_url);
  if (authorUrl !== null) response.author_url = authorUrl;
  const thumbnailUrl = optionalText(record.thumbnail_url);
  if (thumbnailUrl !== null) response.thumbnail_url = thumbnailUrl;
  const width = positiveNumber(record.width);
  if (width !== null) response.width = width;
  const height = positiveNumber(record.height);
  if (height !== null) response.height = height;
  const html = optionalText(record.html);
  if (html !== null) response.html = html;
  return response;
}

/**
 * Convert one oEmbed result plus the curated request URL into a FeedPost.
 * oEmbed only supplies a poster thumbnail, so media has one image kind item
 * (or none when the thumbnail is missing/insecure). Returns null only when no
 * stable TikTok id can be derived at all.
 *
 * The proxy echoes the request URL, so a short link never carries the numeric
 * video id by itself. Prefer the canonical video id from the embed HTML
 * (`cite` / `data-video-id`) or a full response/request URL; when the id is
 * still unknown, hash the canonical metadata so two URL forms of the same
 * video collapse to one post.
 */
export function feedPostFromTikTokOEmbed(
  value: TikTokOEmbedResponse | null | undefined,
  requestUrl: string,
): FeedPost | null {
  if (!value) return null;
  const record = value as unknown as Record<string, unknown>;
  const normalizedRequest = normalizeTikTokUrl(requestUrl);
  const responseUrl = normalizeTikTokUrl(record.url);
  const htmlCanonicalUrl = canonicalUrlFromOEmbedHtml(record.html);
  const htmlFull = tiktokFullVideoFromUrl(htmlCanonicalUrl);
  const responseFull = tiktokFullVideoFromUrl(record.url);
  const requestFull = tiktokFullVideoFromUrl(requestUrl);

  const permalink =
    htmlFull?.url ?? normalizedRequest ?? responseUrl;
  if (!permalink) return null;

  const responseAuthorUrl = httpUrl(record.author_url);
  const rawAuthorName = cleanString(record.author_name);
  const videoIdentity =
    htmlFull?.id ??
    videoIdFromOEmbedHtml(record.html) ??
    responseFull?.id ??
    requestFull?.id ??
    null;
  const metadataParts = [
    rawAuthorName,
    cleanString(record.title),
    cleanString(record.thumbnail_url),
  ];
  const videoId =
    videoIdentity ??
    (metadataParts.some((part) => part !== "")
      ? `meta-${metadataHash(metadataParts.join("\n"))}`
      : tiktokVideoIdFromUrl(permalink));
  if (!videoId) return null;

  const username =
    tiktokUsernameFromUrl(responseAuthorUrl) ??
    tiktokUsernameFromUrl(permalink) ??
    tiktokUsernameFromUrl(normalizedRequest) ??
    tiktokUsernameFromUrl(responseUrl) ??
    rawAuthorName.replace(/^@+/, "").replace(/[^A-Za-z0-9._-]/g, ".") ??
    "tiktok";
  const resolvedUsername =
    username.replace(/^\.+|\.+$/g, "").slice(0, 64) || "tiktok";
  const displayName = rawAuthorName || resolvedUsername;
  const author: FeedAuthor = {
    id: resolvedUsername.toLowerCase(),
    username: resolvedUsername,
    displayName,
    avatarUrl: null,
  };
  if (responseAuthorUrl) author.url = responseAuthorUrl;

  const thumbnail = secureImageUrl(record.thumbnail_url);
  const media: FeedPostMedia[] = [];
  if (thumbnail) {
    media.push({
      id: `${videoId}-poster`,
      kind: "photo",
      url: thumbnail,
      videoUrl: null,
      width: positiveNumber(record.width),
      height: positiveNumber(record.height),
      durationMs: null,
    });
  }

  const post: FeedPost = {
    id: `tiktok:${videoId}`,
    platform: "tiktok",
    author,
    caption: cleanString(record.title),
    media,
    permalink,
    sourceRef: videoId,
  };
  return post;
}
