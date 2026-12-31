/**
 * Playback URL resolution and friendly error classification for feed/reel
 * videos (and other expo-video surfaces).
 *
 * Kept renderer-free so URL selection, token handling, error mapping and
 * cache-busting decisions can be unit tested in Node. Raw player errors
 * (ExoPlayer/Java stacks, CDN hosts and signed URLs) must never reach the UI
 * or logs; callers only get a small error class and a localized key.
 */

import type { TranslationKey } from "./i18n/locales";
import type {
  InstagramFeedItem,
  InstagramFeedMedia,
  InstagramFeedPage,
  InstagramReelItem,
  InstagramReelsPage,
} from "./types";

export type PlaybackErrorKind =
  | "offline"
  | "expired"
  | "not_found"
  | "unsupported"
  | "generic";

export type PlaybackContext = "reel" | "video";

export interface PlaybackVideoSource {
  uri: string;
  /** Only set for an authenticated same-origin proxy without a signed token. */
  headers?: Record<string, string>;
  /** True when the URI came from the server's stable stream/proxy field. */
  proxy: boolean;
}

export interface PlaybackMediaLike {
  kind?: string | null;
  url?: string | null;
  videoUrl?: string | null;
  streamUrl?: string | null;
  stream_url?: string | null;
  mediaProxyUrl?: string | null;
  media_proxy_url?: string | null;
  proxyUrl?: string | null;
  proxy_url?: string | null;
}

const STREAM_URL_KEYS = [
  "stream_url",
  "streamUrl",
  "media_proxy_url",
  "mediaProxyUrl",
  "proxy_url",
  "proxyUrl",
  "playback_url",
  "playbackUrl",
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A playable stream URL is an absolute http(s) URL or an app-root-relative
 * path (`/api/v1/...`). Protocol-relative (`//host`), javascript:, file: and
 * arbitrary schemes are rejected.
 */
function playableStreamString(value: unknown): string | null {
  const next = cleanString(value);
  if (!next) return null;
  if (/^https?:\/\//i.test(next)) return next;
  if (next.startsWith("/") && !next.startsWith("//")) return next;
  return null;
}

/** Pick a server-provided stable stream/proxy URL from a payload record. */
export function pickStreamUrl(record: unknown): string | null {
  const object = asRecord(record);
  if (!object) return null;
  for (const key of STREAM_URL_KEYS) {
    const value = playableStreamString(object[key]);
    if (value) return value;
  }
  return null;
}

/** Resolve a relative stream URL against the API base URL. */
export function resolvePlaybackUrl(
  raw: string | null | undefined,
  baseUrl?: string | null,
): string | null {
  const value = playableStreamString(raw);
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  const base = cleanString(baseUrl).replace(/\/+$/, "");
  if (!base || !/^https?:\/\//i.test(base)) return null;
  return `${base}${value}`;
}

export function isSameOriginUrl(
  url: string | null | undefined,
  baseUrl?: string | null,
): boolean {
  const cleanUrl = cleanString(url);
  const cleanBase = cleanString(baseUrl);
  if (!cleanUrl || !cleanBase) return false;
  try {
    return new URL(cleanUrl).origin === new URL(cleanBase).origin;
  } catch {
    return false;
  }
}

/** Server stream URLs carry a signed `token` (or exp+sig) query parameter. */
export function hasSignedStreamToken(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, "https://ppipac.invalid");
    if (parsed.searchParams.get("token")?.trim()) return true;
    const exp = parsed.searchParams.get("exp")?.trim();
    const sig = parsed.searchParams.get("sig")?.trim();
    return Boolean(exp && sig);
  } catch {
    return /[?&](token|sig|exp)=/i.test(url);
  }
}

/**
 * Headers for fetching a media URL. The server's signed stream URL is
 * self-authenticating; attach the app bearer only to an unsigned same-origin
 * proxy so credentials are never sent to Instagram's CDN or a foreign host.
 */
export function mediaRequestHeaders(
  url: string | null | undefined,
  baseUrl?: string | null,
  token?: string | null,
): Record<string, string> | undefined {
  const cleanUrl = cleanString(url);
  const cleanToken = cleanString(token);
  if (!cleanUrl || !cleanToken) return undefined;
  if (!isSameOriginUrl(cleanUrl, baseUrl)) return undefined;
  if (hasSignedStreamToken(cleanUrl)) return undefined;
  return { Authorization: `Bearer ${cleanToken}` };
}

/** Append a retry cache-buster without disturbing existing query parameters. */
export function withCacheBust(
  url: string,
  nonce: string | number | null | undefined,
): string {
  if (nonce === null || nonce === undefined) return url;
  const value = String(nonce).trim();
  if (!value || value === "0") return url;
  const hashIndex = url.indexOf("#");
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : "";
  if (/[?&]pp_t=/i.test(base)) {
    return `${base.replace(/([?&])pp_t=[^&]*/i, `$1pp_t=${encodeURIComponent(value)}`)}${hash}`;
  }
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}pp_t=${encodeURIComponent(value)}${hash}`;
}

export interface MediaPlaybackSourceOptions {
  baseUrl?: string | null;
  token?: string | null;
  kind?: "video" | "photo" | null;
  /** Set on retry when the refreshed URL is unchanged; busts player cache. */
  cacheBust?: string | number | null;
}

/**
 * Resolve the best playable source for one media item. A server stream/proxy
 * URL wins over the direct Meta CDN URL (old servers omit it); relative URLs
 * resolve against the API base URL and signed tokens are preserved verbatim.
 */
export function resolveMediaPlaybackSource(
  media: PlaybackMediaLike | null | undefined,
  options: MediaPlaybackSourceOptions = {},
): PlaybackVideoSource | null {
  if (!media) return null;
  const kind: "video" | "photo" =
    options.kind ?? (media.kind === "photo" ? "photo" : "video");
  const proxyRaw = pickStreamUrl(media);
  const proxyUri = resolvePlaybackUrl(proxyRaw, options.baseUrl);
  const fallbackRaw =
    kind === "photo" ? cleanString(media.url) : cleanString(media.videoUrl);
  const fallbackUri = resolvePlaybackUrl(fallbackRaw || null, options.baseUrl);
  const uri = proxyUri ?? fallbackUri;
  if (!uri) return null;
  // Extra query cache-busters are only safe on the app's own proxy; a signed
  // Meta CDN URL keeps its exact signature (the player still remounts).
  const finalUri = proxyUri ? withCacheBust(uri, options.cacheBust) : uri;
  const headers = proxyUri
    ? mediaRequestHeaders(uri, options.baseUrl, options.token)
    : undefined;
  const source: PlaybackVideoSource = { uri: finalUri, proxy: Boolean(proxyUri) };
  if (headers) source.headers = headers;
  return source;
}

/**
 * All absolute URLs a cached copy of this media may live under, best first:
 * the stable proxy URL and then the direct CDN fallback (for pre-proxy cache
 * entries). Used to find an existing local file without re-downloading.
 */
export function mediaPlaybackUrlCandidates(
  media: PlaybackMediaLike | null | undefined,
  options: { baseUrl?: string | null; kind?: "video" | "photo" | null } = {},
): string[] {
  if (!media) return [];
  const kind: "video" | "photo" =
    options.kind ?? (media.kind === "photo" ? "photo" : "video");
  const rawCandidates = [
    pickStreamUrl(media),
    kind === "photo" ? media.url : media.videoUrl,
  ];
  const out: string[] = [];
  for (const raw of rawCandidates) {
    const resolved = resolvePlaybackUrl(raw, options.baseUrl);
    if (resolved && !out.includes(resolved)) out.push(resolved);
  }
  return out;
}

export interface PlaybackRetryPlan {
  /** Delete the local cache entry because the failed copy was local. */
  invalidateLocal: boolean;
  /** Re-key a cached remote copy when the refreshed URL changed. */
  aliasFrom: string | null;
  aliasTo: string | null;
  /** Reset the cache-buster on a new URL, or bump it for an unchanged one. */
  cacheBust: "reset" | "increment";
}

/**
 * Decide what a Retry must do after refetching a post: a corrupt local cached
 * copy is invalidated, a remote URL refresh aliases any cached bytes to the
 * new URL, and an unchanged URL gets a cache-busted remount instead of looping
 * on the same player source.
 */
export function planPlaybackRetry(options: {
  failedUri: string | null | undefined;
  freshUri: string | null | undefined;
  wasLocal: boolean;
}): PlaybackRetryPlan {
  const failed = cleanString(options.failedUri);
  const fresh = cleanString(options.freshUri);
  const urlChanged = Boolean(failed && fresh && failed !== fresh);
  return {
    invalidateLocal: options.wasLocal,
    aliasFrom: !options.wasLocal && urlChanged ? failed : null,
    aliasTo: !options.wasLocal && urlChanged ? fresh : null,
    cacheBust: urlChanged ? "reset" : "increment",
  };
}

/** Shape a PlaybackVideoSource for expo-video's useVideoPlayer source. */
export function expoVideoSource(
  source: PlaybackVideoSource,
): string | { uri: string; headers: Record<string, string> } {
  if (source.headers && Object.keys(source.headers).length > 0) {
    return { uri: source.uri, headers: source.headers };
  }
  return source.uri;
}

/** Flatten the text of an unknown player error without ever exposing it. */
function collectErrorText(
  value: unknown,
  depth = 0,
  seen: Set<unknown> = new Set(),
): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.slice(0, 2000);
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value !== "object") return "";
  if (seen.has(value) || depth > 3) return "";
  seen.add(value);
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  const keys = [
    "message",
    "name",
    "code",
    "reason",
    "description",
    "nativeError",
    "error",
    "cause",
    "status",
    "statusCode",
    "httpStatus",
    "responseCode",
    "response",
  ];
  for (const key of keys) {
    if (!(key in record)) continue;
    const part = collectErrorText(record[key], depth + 1, seen);
    if (part) parts.push(part);
  }
  return parts.join(" ").slice(0, 4000);
}

function statusFromError(
  value: unknown,
  depth = 0,
  seen: Set<unknown> = new Set(),
): number | null {
  if (value === null || value === undefined || typeof value !== "object") {
    return null;
  }
  if (seen.has(value) || depth > 3) return null;
  seen.add(value);
  const record = value as Record<string, unknown>;
  for (const key of [
    "status",
    "statusCode",
    "httpStatus",
    "responseCode",
    "code",
  ]) {
    const raw = record[key];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 100 && raw < 600) {
      return Math.trunc(raw);
    }
  }
  for (const key of ["response", "error", "cause"]) {
    const nested = statusFromError(record[key], depth + 1, seen);
    if (nested !== null) return nested;
  }
  return null;
}

const OFFLINE_PATTERN =
  /UnknownHostException|Unable to resolve host|No address associated with hostname|ENOTFOUND|EAI_AGAIN|Could not resolve host|Host lookup failed|host not found|NSURLErrorDomain[^\n]*-1009|The Internet connection appears to be offline|Network is unreachable|network unreachable|not connected to the internet|failed to connect|connection (timed out|refused|reset|closed)|connect timeout|socket timeout|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|no internet|offline/i;

const EXPIRED_PATTERN =
  /(^|[^\d])(401|403|410)([^\d]|$)|forbidden|unauthori[sz]ed|access denied|media_token_expired|invalid_media_token|upstream_expired|token[^\n]*(expired|invalid)|signature[^\n]*(expired|invalid|mismatch)|(link|url|session)[^\n]*expired|expired/i;

const NOT_FOUND_PATTERN =
  /(^|[^\d])404([^\d]|$)|not[_\s-]*found|no such (file|video|resource|media)|media[^\n]*(unavailable|gone)|no longer available/i;

const UNSUPPORTED_PATTERN =
  /unsupported|no decoder|decoder|codec|format[^\n]*(not supported|unsupported)|not supported/i;

/**
 * Classify any expo-video/ExoPlayer/Java/network failure into a handful of
 * friendly buckets. Never returns or logs the raw message.
 */
export function classifyPlaybackError(error: unknown): PlaybackErrorKind {
  const status = statusFromError(error);
  if (status === 401 || status === 403 || status === 410) return "expired";
  if (status === 404) return "not_found";
  const text = collectErrorText(error);
  if (!text.trim()) {
    if (status !== null && status >= 500) return "generic";
    return "generic";
  }
  if (OFFLINE_PATTERN.test(text)) return "offline";
  if (EXPIRED_PATTERN.test(text)) return "expired";
  if (NOT_FOUND_PATTERN.test(text)) return "not_found";
  if (UNSUPPORTED_PATTERN.test(text)) return "unsupported";
  return "generic";
}

/** Localized copy key for a playback failure class. */
export function playbackErrorMessageKey(
  kind: PlaybackErrorKind,
  context: PlaybackContext = "reel",
): TranslationKey {
  switch (kind) {
    case "offline":
      return "playback.error.offline";
    case "expired":
      return "playback.error.expired";
    case "not_found":
      return "playback.error.notFound";
    case "unsupported":
      return "playback.error.unsupported";
    default:
      return context === "reel"
        ? "experimental.reels.playbackFailed"
        : "a11y.videoCouldNotPlay";
  }
}

/**
 * Safe diagnostic line: only the error class and an HTTP status code, never
 * messages, hosts, URLs, tokens or stack traces.
 */
export function playbackErrorDiagnostic(
  error: unknown,
  kind: PlaybackErrorKind = classifyPlaybackError(error),
): string {
  const status = statusFromError(error);
  return status !== null ? `kind=${kind} status=${status}` : `kind=${kind}`;
}

/** Log a sanitized diagnostic line; returns the classified kind for callers. */
export function logPlaybackFailure(
  context: PlaybackContext,
  error: unknown,
): PlaybackErrorKind {
  const kind = classifyPlaybackError(error);
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn(`[playback] ${context} ${playbackErrorDiagnostic(error, kind)}`);
  }
  return kind;
}

function absolutizeStreamUrlValue(
  value: string | null | undefined,
  baseUrl: string | null | undefined,
): { value: string | null | undefined; changed: boolean } {
  if (!value) return { value, changed: false };
  const resolved = resolvePlaybackUrl(value, baseUrl);
  if (!resolved || resolved === value) return { value, changed: false };
  return { value: resolved, changed: true };
}

/**
 * Turn server-relative `stream_url` values into absolute URLs at the API
 * boundary, so cached feed payloads, downloads and the player all see one
 * stable URL. Leaves the page untouched when nothing changes or there is no
 * base URL (unit tests / old server).
 */
export function absolutizeInstagramFeedPage(
  page: InstagramFeedPage,
  baseUrl?: string | null,
): InstagramFeedPage {
  const base = cleanString(baseUrl);
  if (!base) return page;
  let changed = false;
  const items: InstagramFeedItem[] = page.items.map((item) => {
    const stream = absolutizeStreamUrlValue(item.stream_url, base);
    let mediaChanged = false;
    const media: InstagramFeedMedia[] = item.media.map((entry) => {
      const next = absolutizeStreamUrlValue(entry.stream_url, base);
      if (!next.changed) return entry;
      mediaChanged = true;
      return { ...entry, stream_url: next.value };
    });
    if (!stream.changed && !mediaChanged) return item;
    changed = true;
    return {
      ...item,
      ...(stream.changed ? { stream_url: stream.value } : {}),
      media,
    };
  });
  return changed ? { ...page, items } : page;
}

export function absolutizeInstagramReelsPage(
  page: InstagramReelsPage,
  baseUrl?: string | null,
): InstagramReelsPage {
  const base = cleanString(baseUrl);
  if (!base) return page;
  let changed = false;
  const items: InstagramReelItem[] = page.items.map((item) => {
    const stream = absolutizeStreamUrlValue(item.stream_url, base);
    if (!stream.changed) return item;
    changed = true;
    return { ...item, stream_url: stream.value };
  });
  return changed ? { ...page, items } : page;
}
