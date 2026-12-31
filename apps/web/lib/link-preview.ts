/**
 * Pure link-preview helpers for the web client.
 *
 * No network or React imports live here: message text goes in, a normalized
 * URL (or nothing) comes out, HTML/oEmbed metadata is parsed and sanitized
 * before a component sees it, and the card view-model stays deterministic.
 * The fetching/caching layer can stay thin on top of these helpers.
 */

import type { TranslationKey } from "@/lib/i18n";

export type LinkPreviewKind = "website" | "video" | "image" | "article";

export interface LinkPreview {
  url: string;
  final_url: string;
  title: string | null;
  description: string | null;
  site_name: string | null;
  image_url: string | null;
  favicon_url: string | null;
  kind: LinkPreviewKind;
}

/** Minimal message shape needed to decide whether a preview belongs on it. */
export interface LinkPreviewMessageLike {
  kind: string;
  text?: string | null;
  deleted?: boolean | null;
  view_once?: boolean | null;
  ephemeral?: boolean | null;
  poll?: unknown;
  raw_metadata?: Record<string, unknown> | null;
}

/** Chat-level flags that keep previews off muted or hidden conversations. */
export interface LinkPreviewChatLike {
  muted?: boolean | null;
  notification_level?: string | null;
  muted_until?: string | null;
  archived?: boolean | null;
  left_at?: string | null;
  snoozed_until?: string | null;
}

export interface LinkPreviewContext {
  /** True for a muted or hidden chat (set by the chat screen). */
  disabled?: boolean;
  muted?: boolean;
  hidden?: boolean;
}

export const MAX_PREVIEW_URLS_PER_MESSAGE = 3;
const MAX_URL_LENGTH = 2048;
const EXPLICIT_URL_SOURCE = String.raw`https?:\/\/[^\s<>"'\x60]+`;
// Scheme-less web domains: Unicode-friendly labels + a real-looking TLD
// (letters >= 2 or a punycode `xn--` label), optional port and optional
// path/query/fragment.
const BARE_DOMAIN_SOURCE = String.raw`(?:[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]{0,61}[\p{L}\p{N}])?\.)+(?:[\p{L}]{2,63}|xn--[A-Za-z0-9-]{2,59})(?::\d{1,5})?(?:[/?#][^\s<>"'\x60]*)?`;
const LINK_CANDIDATE_PATTERN = new RegExp(
  `(${EXPLICIT_URL_SOURCE})|(${BARE_DOMAIN_SOURCE})`,
  "giu",
);
const TRAILING_DECORATION = /[.,;:!?*_~"'\u2019\u201d\u00bb\u2026]/;
const BARE_LABEL =
  /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}])?$/u;
const BARE_TLD = /^(?:[\p{L}]{2,63}|xn--[a-z0-9-]{2,59})$/u;
const ASCII_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const ASCII_TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i;
const WORD_BEFORE_EXPLICIT = /[\p{L}\p{N}\p{M}_@]/u;
const WORD_BEFORE_BARE = /[\p{L}\p{N}\p{M}_@/.:\\-]/u;
const WORD_AFTER_BARE = /[\p{L}\p{N}\p{M}_@-]/u;
// Common filename suffixes and special-use TLDs that are not useful links:
// `photo.jpg` or `notes.pdf` must not turn into a website preview.
const BLOCKED_BARE_TLDS = new Set([
  "7z", "apk", "avi", "bin", "bmp", "cjs", "csv", "css", "dll", "dmg", "doc",
  "docx", "exe", "flac", "gif", "gz", "htm", "html", "ico", "internal", "ipa",
  "iso", "jpeg", "jpg", "js", "json", "jsx", "local", "localhost", "log",
  "md", "mjs", "mkv", "mov", "mp3", "mp4", "ogg", "pdf", "png", "ppt", "pptx",
  "rar", "rtf", "svg", "tar", "ts", "tsx", "txt", "wav", "webm", "webp", "xls",
  "xlsx", "xml", "yaml", "yml", "zip",
]);
const KINDS: readonly LinkPreviewKind[] = ["website", "video", "image", "article"];

/** Safe URL schemes allowed for links, previews and metadata assets. */
export const ALLOWED_LINK_SCHEMES = ["http:", "https:"] as const;

/** Existing i18n keys the preview card/a11y surface should use. */
export const LINK_PREVIEW_I18N_KEYS = {
  open: "a11y.linkPreviewOpen",
  hint: "a11y.linkPreviewHint",
  loading: "a11y.closeLinkPreview",
} as const satisfies Record<string, TranslationKey>;

/** Same-origin server endpoints for metadata and proxied preview images. */
export function linkPreviewEndpointPath(
  rawUrl: string | null | undefined,
): string | null {
  const url = normalizeUrl(rawUrl ?? "");
  if (!url) return null;
  return `/api/v1/link-preview?url=${encodeURIComponent(url)}`;
}

export function linkPreviewImageProxyPath(
  rawUrl: string | null | undefined,
): string | null {
  const url = normalizeUrl(rawUrl ?? "");
  if (!url) return null;
  return `/api/v1/link-preview/image?url=${encodeURIComponent(url)}`;
}

function countChar(value: string, char: string): number {
  let count = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === char) count += 1;
  }
  return count;
}

function trimUrlCandidate(raw: string): string {
  let value = raw;
  for (let guard = 0; guard < 12 && value.length > 0; guard += 1) {
    const last = value[value.length - 1] ?? "";
    if (TRAILING_DECORATION.test(last)) {
      value = value.slice(0, -1);
      continue;
    }
    // Keep a closing bracket that balances an opening bracket in the URL
    // (e.g. Wikipedia's `..._(disambiguation)`); drop sentence punctuation.
    if (
      (last === ")" && countChar(value, ")") > countChar(value, "(")) ||
      (last === "]" && countChar(value, "]") > countChar(value, "[")) ||
      (last === "}" && countChar(value, "}") > countChar(value, "{"))
    ) {
      value = value.slice(0, -1);
      continue;
    }
    break;
  }
  return value;
}

function isValidNormalizedHostname(host: string): boolean {
  if (!host || host.length > 253) return false;
  const lower = host.toLowerCase();
  if (lower.endsWith(".")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) return false;
  const labels = lower.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!ASCII_LABEL.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!ASCII_TLD.test(tld)) return false;
  if (BLOCKED_BARE_TLDS.has(tld)) return false;
  return true;
}

function isValidBareHostname(host: string): boolean {
  if (!host) return false;
  const lower = host.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost")) return false;
  if (lower.endsWith(".")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) return false;
  const labels = lower.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!BARE_LABEL.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!BARE_TLD.test(tld)) return false;
  if (BLOCKED_BARE_TLDS.has(tld)) return false;
  return true;
}

function splitAuthority(
  authority: string,
): { host: string; port: string | null } | null {
  if (!authority || authority.includes("@")) return null;
  const colon = authority.indexOf(":");
  if (colon < 0) return { host: authority, port: null };
  if (authority.indexOf(":", colon + 1) >= 0) return null;
  const host = authority.slice(0, colon);
  const port = authority.slice(colon + 1);
  if (!/^\d{1,5}$/.test(port)) return null;
  const portNumber = Number(port);
  if (portNumber < 1 || portNumber > 65535) return null;
  return { host, port };
}

function privateIPv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  const [a = 0, b = 0] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Loopback, link-local, unique-local and private IP literals and local names. */
function isPrivateHostname(host: string): boolean {
  let lower = host.trim().toLowerCase();
  if (lower.startsWith("[") && lower.endsWith("]")) {
    lower = lower.slice(1, -1);
  }
  lower = lower.replace(/\.$/, "");
  if (!lower) return true;
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".home.arpa")
  ) {
    return true;
  }
  if (!lower.includes(".") && !lower.includes(":")) return true;
  if (lower.includes(":")) {
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fe80:") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd")
    ) {
      return true;
    }
    // IPv4-mapped IPv6 (::ffff:127.0.0.1 / ::ffff:7f00:1) is treated
    // conservatively as non-public.
    if (lower.startsWith("::ffff:")) return true;
    return false;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) return privateIPv4(lower);
  return false;
}

export interface ParsedWebUrl {
  /** Normalized URL for cache keys and API requests (fragment stripped). */
  url: string;
  /** Absolute URL to open from a link; keeps fragments and explicit text. */
  href: string;
}

function parseBareDomainCandidate(raw: string): ParsedWebUrl | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (/[\s<>"'\x60\\]/.test(trimmed)) return null;
  const authorityEnd = trimmed.search(/[/?#]/);
  const authority =
    authorityEnd < 0 ? trimmed : trimmed.slice(0, authorityEnd);
  const split = splitAuthority(authority);
  if (!split || !isValidBareHostname(split.host)) return null;
  let url: URL;
  try {
    url = new URL(`https://${trimmed}`);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !url.hostname ||
    !isValidNormalizedHostname(url.hostname)
  ) {
    return null;
  }
  const href = url.toString();
  url.hash = "";
  const normalized = url.toString();
  if (href.length > MAX_URL_LENGTH || normalized.length > MAX_URL_LENGTH) {
    return null;
  }
  return { url: normalized, href };
}

function parseExplicitUrl(raw: string): ParsedWebUrl | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  // Reject embedded whitespace/control characters and backslashes: they can
  // confuse URL parsers and turn a link into an open redirect.
  if (/[\u0000-\u001f\u007f\s\\]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (
    url.username ||
    url.password ||
    !url.hostname ||
    isPrivateHostname(url.hostname)
  ) {
    return null;
  }
  // Keep the text the user typed as the opening target: an explicit http://
  // URL stays http:// and its casing/query/fragment are untouched.
  const href = trimmed;
  url.hash = "";
  const normalized = url.toString();
  if (normalized.length > MAX_URL_LENGTH) return null;
  return { url: normalized, href };
}

/**
 * Normalize an absolute http(s) URL, or a scheme-less domain promoted to
 * `https://`, for cache keys and API requests. Rejects credentials, non-web
 * schemes, fragments and overly long values.
 */
export function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return parseExplicitUrl(trimmed)?.url || null;
  }
  return parseBareDomainCandidate(trimmed)?.url ?? null;
}

/** Normalize a bare domain like `clipspace.djt-group.com` to an https URL. */
export function normalizeBareDomainUrl(raw: string): string | null {
  return parseBareDomainCandidate(raw)?.url ?? null;
}

/**
 * Resolve a user-facing link target with the safe http(s) allowlist. Explicit
 * URLs keep their exact text (and fragment); bare domains are promoted to
 * `https://`. Anything else (`javascript:`, `data:`, `mailto:`, credentials or
 * malformed input) returns null.
 */
export function resolveLinkTarget(raw: string | null | undefined): ParsedWebUrl | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = parseExplicitUrl(trimmed);
    return parsed && parsed.href && parsed.url ? parsed : null;
  }
  return parseBareDomainCandidate(trimmed);
}

/** True when `raw` is an allowed http(s) link (explicit or bare domain). */
export function isSafeHttpUrl(raw: unknown): boolean {
  return typeof raw === "string" && normalizeUrl(raw) !== null;
}

/**
 * Sanitize a metadata/oEmbed thumbnail URL. Unlike link input, thumbnails
 * must already be absolute http(s) URLs without credentials or fragments.
 */
export function sanitizeThumbnailUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || !url.hostname) return null;
  if (isPrivateHostname(url.hostname)) return null;
  if (/[\s<>"'\x60]/.test(trimmed)) return null;
  url.hash = "";
  const normalized = url.toString();
  return normalized.length <= MAX_URL_LENGTH ? normalized : null;
}

export interface DetectedLink {
  /** Original text as written (trailing punctuation removed). */
  text: string;
  /** Normalized absolute URL for previews/API, or null if not previewable. */
  url: string | null;
  /** Absolute URL to open (explicit text preserved; bare domains prefixed). */
  href: string;
  /** Start offset in the source text. */
  start: number;
  /** End offset in the source text (exclusive). */
  end: number;
}

/**
 * Find explicit http(s) URLs and scheme-less domains in running text. Emails,
 * embedded lookalikes, file paths, localhost and filename-like strings are
 * skipped; trailing sentence punctuation is left outside the match.
 */
export function findLinks(text: string | null | undefined): DetectedLink[] {
  if (!text) return [];
  const found: DetectedLink[] = [];
  for (const match of text.matchAll(LINK_CANDIDATE_PATTERN)) {
    const raw = match[0] ?? "";
    if (!raw) continue;
    const index = match.index ?? 0;
    const previous = index > 0 ? text[index - 1] ?? "" : "";
    const next = text[index + raw.length] ?? "";
    const isExplicit = /^https?:\/\//i.test(raw);
    if (isExplicit) {
      // `user@https://...` or `wordhttps://...` is not a standalone link.
      if (previous && WORD_BEFORE_EXPLICIT.test(previous)) continue;
    } else {
      // Not the domain of an email (`user@example.com`), the local part before
      // `@`, a path segment (`/etc/example.com`), or a word continuation in
      // any script (`münich.com`, `české.cz` stay whole).
      if (previous && WORD_BEFORE_BARE.test(previous)) continue;
      if (next && WORD_AFTER_BARE.test(next)) continue;
    }
    const trimmed = trimUrlCandidate(raw);
    if (!trimmed) continue;
    const parsed = isExplicit
      ? parseExplicitUrl(trimmed)
      : parseBareDomainCandidate(trimmed);
    if (!parsed) continue;
    found.push({
      text: trimmed,
      url: parsed.url || null,
      href: parsed.href,
      start: index,
      end: index + trimmed.length,
    });
  }
  return found;
}

/**
 * Extract up to `limit` unique http(s) URLs from a message. Scheme-less
 * domains are promoted to `https://`. Trailing punctuation and wrapping quotes
 * are stripped, email addresses and embedded lookalikes are ignored, and
 * duplicates collapse to the first occurrence.
 */
export function extractUrls(
  text: string | null | undefined,
  limit = MAX_PREVIEW_URLS_PER_MESSAGE,
): string[] {
  if (!text) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const capped = Math.max(0, limit);
  if (capped === 0) return [];
  for (const link of findLinks(text)) {
    if (found.length >= capped) break;
    if (!link.url || seen.has(link.url)) continue;
    seen.add(link.url);
    found.push(link.url);
  }
  return found;
}

/* -------------------------------------------------------------------------- */
/* Shared Instagram post metadata (mirrors mobile ingestion helpers)          */
/* -------------------------------------------------------------------------- */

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

/** Extract the shortcode from a shared Instagram reel/post URL, or `null`. */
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

/**
 * Whether a chat may request previews at all. Muted, archived, left and
 * currently snoozed chats stay quiet: opening one must not trigger external
 * fetches for every old link in the thread.
 */
export function chatAllowsLinkPreviews(
  chat: LinkPreviewChatLike | null | undefined,
  now = Date.now(),
): boolean {
  if (!chat) return true;
  if (
    chat.muted ||
    chat.archived ||
    chat.left_at ||
    chat.notification_level === "none"
  ) {
    return false;
  }
  if (chat.muted_until) {
    const until = Date.parse(chat.muted_until);
    if (!Number.isNaN(until) && until > now) return false;
  }
  if (chat.snoozed_until) {
    const until = Date.parse(chat.snoozed_until);
    if (Number.isNaN(until) || until > now) return false;
  }
  return true;
}

function rawMetadataIsPrivate(
  raw: LinkPreviewMessageLike["raw_metadata"],
): boolean {
  const record = asRecord(raw);
  if (!record) return false;
  if (
    record.view_once === true ||
    record.ephemeral === true ||
    record.disappearing === true
  ) {
    return true;
  }
  const expires = record.expires_at;
  return typeof expires === "string" && expires.trim() !== "";
}

function isEligibleForPreview(
  message: LinkPreviewMessageLike,
  context: LinkPreviewContext,
): boolean {
  if (context.disabled || context.muted || context.hidden) return false;
  if (message.kind !== "text") return false;
  if (message.deleted || message.view_once || message.ephemeral) return false;
  if (message.poll) return false;
  if (rawMetadataIsPrivate(message.raw_metadata)) return false;
  if (message.text && message.text.trim() !== "") return true;
  // Shared Instagram posts/reels can arrive with no URL in the written text
  // but with the target stamped in raw_metadata by ingest.
  return instagramPostUrlFromMetadata(message.raw_metadata) !== null;
}

function previewTargetForMessage(
  message: LinkPreviewMessageLike,
): string | null {
  // A shared Instagram post stamped by ingest keeps the post viewer as the
  // primary action even when the caption carries another link.
  return (
    instagramPostUrlFromMetadata(message.raw_metadata) ??
    extractUrls(message.text ?? "", 1)[0] ??
    null
  );
}

/**
 * Decide whether a message should render a link preview. Only ordinary text
 * messages that carry a link qualify; view-once, disappearing, deleted, poll
 * and non-text messages never do, nor does anything in a muted/hidden chat.
 */
export function shouldShowLinkPreview(
  message: LinkPreviewMessageLike,
  context: LinkPreviewContext = {},
): boolean {
  if (!isEligibleForPreview(message, context)) return false;
  return previewTargetForMessage(message) !== null;
}

/** The single URL a message's preview card should use, if any. */
export function previewUrlForMessage(
  message: LinkPreviewMessageLike,
  context: LinkPreviewContext = {},
): string | null {
  if (!isEligibleForPreview(message, context)) return null;
  return previewTargetForMessage(message);
}

/**
 * Caption half of a split media+caption send: the caption's own text link may
 * show a preview only when its parent media is eligible (not view-once,
 * deleted, ephemeral or a poll) and the chat gate allows previews.
 */
export function previewUrlForCaption(
  parent: LinkPreviewMessageLike | null | undefined,
  caption: LinkPreviewMessageLike | null | undefined,
  context: LinkPreviewContext = {},
): string | null {
  if (!parent || !caption) return null;
  if (context.disabled || context.muted || context.hidden) return null;
  if (
    parent.deleted ||
    parent.view_once ||
    parent.ephemeral ||
    parent.poll ||
    parent.kind === "poll" ||
    rawMetadataIsPrivate(parent.raw_metadata)
  ) {
    return null;
  }
  return previewUrlForMessage(caption, context);
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function cleanHttpUrl(value: unknown): string | null {
  const cleaned = cleanText(value);
  if (!cleaned) return null;
  return normalizeUrl(cleaned);
}

/**
 * Validate and sanitize a server response before it is cached or drawn. Any
 * non-http(s) image/favicon/final URL is dropped instead of handed to the
 * browser.
 */
export function normalizeLinkPreview(raw: unknown): LinkPreview | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const url = cleanHttpUrl(data.url);
  if (!url) return null;
  const finalUrl = cleanHttpUrl(data.final_url) ?? url;
  const kindValue = typeof data.kind === "string" ? data.kind.toLowerCase() : "";
  const kind = (KINDS as readonly string[]).includes(kindValue)
    ? (kindValue as LinkPreviewKind)
    : "website";
  return {
    url,
    final_url: finalUrl,
    title: cleanText(data.title),
    description: cleanText(data.description),
    site_name: cleanText(data.site_name),
    image_url: cleanHttpUrl(data.image_url),
    favicon_url: cleanHttpUrl(data.favicon_url),
    kind,
  };
}

/* -------------------------------------------------------------------------- */
/* Card view-model normalization                                              */
/* -------------------------------------------------------------------------- */

export interface LinkPreviewCardModel {
  /** Normalized preview/cache URL. */
  previewUrl: string;
  /** Safe absolute URL to open. */
  href: string;
  /** Hostname without `www.`. */
  host: string;
  siteName: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  faviconUrl: string | null;
  /** First letter for the favicon fallback tile. */
  faviconLetter: string;
  kind: LinkPreviewKind;
  hasMetadata: boolean;
  /** True when the card should render the compact host/URL fallback. */
  isFallback: boolean;
}

/** Hostname without `www.` for a safe http(s) URL; falls back to the input. */
export function hostFromUrl(rawUrl: string): string {
  const target = resolveLinkTarget(rawUrl);
  if (!target) return "";
  try {
    return new URL(target.href).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function cardModel(
  preview: LinkPreview,
  overrides: Partial<LinkPreviewCardModel> = {},
): LinkPreviewCardModel {
  const target = resolveLinkTarget(preview.final_url || preview.url);
  const safeUrl =
    resolveLinkTarget(preview.url)?.url ?? normalizeUrl(preview.url) ?? "";
  const href = target?.href ?? "";
  const host = hostFromUrl(href);
  const siteName = preview.site_name ?? host;
  const title = preview.title ?? siteName;
  const description =
    preview.description && preview.description !== title
      ? preview.description
      : null;
  const safeImageUrl = preview.image_url
    ? sanitizeThumbnailUrl(preview.image_url)
    : null;
  const safeFaviconUrl = preview.favicon_url
    ? sanitizeThumbnailUrl(preview.favicon_url)
    : null;
  const hasMetadata = Boolean(
    preview.title ||
      preview.description ||
      preview.site_name ||
      safeImageUrl,
  );
  const base: LinkPreviewCardModel = {
    previewUrl: safeUrl,
    href,
    host,
    siteName,
    title,
    description,
    imageUrl: safeImageUrl,
    faviconUrl: safeFaviconUrl,
    faviconLetter: siteName.trim().slice(0, 1).toUpperCase() || "•",
    kind: preview.kind,
    hasMetadata,
    isFallback: !hasMetadata,
  };
  if (!hasMetadata) {
    // A reachable page with no Open Graph tags still deserves a tappable card.
    return {
      ...base,
      siteName: host,
      title: safeUrl || preview.url,
      description: null,
      imageUrl: null,
      faviconUrl: null,
      faviconLetter: host.trim().slice(0, 1).toUpperCase() || "•",
      isFallback: true,
      ...overrides,
    };
  }
  return { ...base, ...overrides };
}

/** Normalize a validated preview into the exact fields the card renders. */
export function normalizeLinkPreviewCard(
  preview: LinkPreview,
): LinkPreviewCardModel {
  return cardModel(preview);
}

/**
 * Compact placeholder card for fetch failure, data-saver gating or a target
 * without metadata: shows the host and the URL, and still opens the link.
 */
export function linkPreviewFallbackCard(
  rawUrl: string,
  fromPreview = false,
): LinkPreviewCardModel | null {
  const target = resolveLinkTarget(rawUrl);
  if (!target) return null;
  const host = hostFromUrl(target.href);
  return {
    previewUrl: target.url || target.href,
    href: target.href,
    host,
    siteName: host,
    title: rawUrl.trim(),
    description: null,
    imageUrl: null,
    faviconUrl: null,
    faviconLetter: host.trim().slice(0, 1).toUpperCase() || "•",
    kind: "website",
    hasMetadata: fromPreview,
    isFallback: true,
  };
}

/* -------------------------------------------------------------------------- */
/* HTML metadata parser (mirrors server link_preview.rs)                      */
/* -------------------------------------------------------------------------- */

const MAX_METADATA_TITLE = 300;
const MAX_METADATA_DESCRIPTION = 500;
const MAX_METADATA_NAME = 120;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  sbquo: "‚",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  lsaquo: "‹",
  rsaquo: "›",
  laquo: "«",
  raquo: "»",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  middot: "·",
  bull: "•",
  deg: "°",
  times: "×",
  divide: "÷",
  aacute: "á",
  Aacute: "Á",
  eacute: "é",
  Eacute: "É",
  iacute: "í",
  Iacute: "Í",
  oacute: "ó",
  Oacute: "Ó",
  uacute: "ú",
  Uacute: "Ú",
  yacute: "ý",
  Yacute: "Ý",
  auml: "ä",
  Auml: "Ä",
  euml: "ë",
  Euml: "Ë",
  iuml: "ï",
  Iuml: "Ï",
  ouml: "ö",
  Ouml: "Ö",
  uuml: "ü",
  Uuml: "Ü",
  szlig: "ß",
  ccaron: "č",
  Ccaron: "Č",
  ecaron: "ě",
  Ecaron: "Ě",
  rcaron: "ř",
  Rcaron: "Ř",
  scaron: "š",
  Scaron: "Š",
  zcaron: "ž",
  Zcaron: "Ž",
  tcaron: "ť",
  Tcaron: "Ť",
  dcaron: "ď",
  Dcaron: "Ď",
  ncaron: "ň",
  Ncaron: "Ň",
  uring: "ů",
  Uring: "Ů",
};

function decodeEntity(entity: string): string | null {
  if (entity.startsWith("#")) {
    const number = entity.slice(1);
    const value = /^[xX]/.test(number)
      ? Number.parseInt(number.slice(1), 16)
      : Number.parseInt(number, 10);
    if (!Number.isFinite(value) || value <= 0 || value > 0x10ffff) {
      return null;
    }
    try {
      return String.fromCodePoint(value);
    } catch {
      return null;
    }
  }
  return NAMED_ENTITIES[entity] ?? null;
}

/** Decode common HTML entities (named + numeric), leaving unknown ones intact. */
export function decodeHtmlEntities(input: string): string {
  return input.replace(/&([#A-Za-z0-9]+);/g, (match, entity: string) => {
    const decoded = decodeEntity(entity);
    return decoded ?? match;
  });
}

function cleanDisplayText(raw: string, limit: number): string | null {
  const decoded = decodeHtmlEntities(raw);
  const cleaned = decoded
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function cleanMetadataUrlText(raw: string): string | null {
  const decoded = decodeHtmlEntities(raw).trim();
  if (!decoded || decoded.length > 4096) return null;
  if (/[\u0000-\u001f\u007f\s]/.test(decoded)) return null;
  return decoded;
}

function isSafePublicHttpUrl(url: URL): boolean {
  if (!ALLOWED_LINK_SCHEMES.includes(url.protocol as (typeof ALLOWED_LINK_SCHEMES)[number])) {
    return false;
  }
  if (url.username || url.password || !url.hostname) return false;
  if (isPrivateHostname(url.hostname)) return false;
  return true;
}

function resolveMetadataUrl(base: URL, raw: string): string | null {
  const cleaned = cleanMetadataUrlText(raw);
  if (!cleaned) return null;
  let joined: URL;
  try {
    joined = new URL(cleaned, base);
  } catch {
    return null;
  }
  if (!isSafePublicHttpUrl(joined)) return null;
  joined.hash = "";
  return joined.toString();
}

interface ParsedAttributes {
  attrs: Array<[string, string]>;
  end: number;
}

function parseAttributes(html: string, start: number): ParsedAttributes {
  const attrs: Array<[string, string]> = [];
  let i = start;
  while (i < html.length) {
    while (i < html.length && (/[\s/]/.test(html[i] ?? ""))) i += 1;
    if (i >= html.length) break;
    if (html[i] === ">") {
      i += 1;
      break;
    }
    const nameStart = i;
    while (
      i < html.length &&
      !/[\s=>/]/.test(html[i] ?? "")
    ) {
      i += 1;
    }
    if (i === nameStart) {
      i += 1;
      continue;
    }
    const name = html.slice(nameStart, i).toLowerCase();
    while (i < html.length && /\s/.test(html[i] ?? "")) i += 1;
    let value = "";
    if (html[i] === "=") {
      i += 1;
      while (i < html.length && /\s/.test(html[i] ?? "")) i += 1;
      const quote = html[i];
      if (quote === `"` || quote === "'") {
        i += 1;
        const valueStart = i;
        while (i < html.length && html[i] !== quote) i += 1;
        value = html.slice(valueStart, i);
        if (i < html.length) i += 1;
      } else {
        const valueStart = i;
        while (i < html.length && !/[\s>]/.test(html[i] ?? "")) i += 1;
        value = html.slice(valueStart, i);
      }
    }
    attrs.push([name, value]);
  }
  return { attrs, end: i };
}

function attrValue(
  attrs: ReadonlyArray<[string, string]>,
  name: string,
): string | undefined {
  return attrs.find(([key]) => key === name)?.[1];
}

function findCaseInsensitive(
  haystack: string,
  needle: string,
  from: number,
): number {
  return haystack.toLowerCase().indexOf(needle.toLowerCase(), from);
}

function findClosingTag(html: string, from: number, tag: string): number {
  const position = findCaseInsensitive(html, `</${tag}`, from);
  if (position < 0) return html.length;
  const end = html.indexOf(">", position);
  return end < 0 ? html.length : end + 1;
}

interface RawMeta {
  ogTitle: string | null;
  ogDescription: string | null;
  ogSiteName: string | null;
  ogImage: string | null;
  ogImageSecure: string | null;
  ogImageUrl: string | null;
  ogType: string | null;
  twitterTitle: string | null;
  twitterDescription: string | null;
  twitterImage: string | null;
  twitterSite: string | null;
  twitterCard: string | null;
  description: string | null;
  applicationName: string | null;
  titleTag: string | null;
  baseHref: string | null;
  favicon: { rank: number; href: string } | null;
}

function emptyRawMeta(): RawMeta {
  return {
    ogTitle: null,
    ogDescription: null,
    ogSiteName: null,
    ogImage: null,
    ogImageSecure: null,
    ogImageUrl: null,
    ogType: null,
    twitterTitle: null,
    twitterDescription: null,
    twitterImage: null,
    twitterSite: null,
    twitterCard: null,
    description: null,
    applicationName: null,
    titleTag: null,
    baseHref: null,
    favicon: null,
  };
}

function setDisplay(
  current: string | null,
  raw: string,
  limit: number,
): string | null {
  return current ?? cleanDisplayText(raw, limit);
}

function setUrl(current: string | null, raw: string): string | null {
  return current ?? cleanMetadataUrlText(raw);
}

function handleMeta(attrs: ReadonlyArray<[string, string]>, meta: RawMeta): void {
  const key = (
    attrValue(attrs, "property") ??
    attrValue(attrs, "name") ??
    attrValue(attrs, "itemprop") ??
    ""
  )
    .trim()
    .toLowerCase();
  if (!key) return;
  const content = attrValue(attrs, "content");
  if (content === undefined) return;
  switch (key) {
    case "og:title":
      meta.ogTitle = setDisplay(meta.ogTitle, content, MAX_METADATA_TITLE);
      break;
    case "og:description":
      meta.ogDescription = setDisplay(
        meta.ogDescription,
        content,
        MAX_METADATA_DESCRIPTION,
      );
      break;
    case "og:site_name":
      meta.ogSiteName = setDisplay(meta.ogSiteName, content, MAX_METADATA_NAME);
      break;
    case "og:image":
      meta.ogImage = setUrl(meta.ogImage, content);
      break;
    case "og:image:url":
      meta.ogImageUrl = setUrl(meta.ogImageUrl, content);
      break;
    case "og:image:secure_url":
      meta.ogImageSecure = setUrl(meta.ogImageSecure, content);
      break;
    case "og:type":
      meta.ogType = setDisplay(meta.ogType, content, 80);
      break;
    case "twitter:title":
      meta.twitterTitle = setDisplay(
        meta.twitterTitle,
        content,
        MAX_METADATA_TITLE,
      );
      break;
    case "twitter:description":
      meta.twitterDescription = setDisplay(
        meta.twitterDescription,
        content,
        MAX_METADATA_DESCRIPTION,
      );
      break;
    case "twitter:image":
    case "twitter:image:src":
      meta.twitterImage = setUrl(meta.twitterImage, content);
      break;
    case "twitter:site":
      meta.twitterSite = setDisplay(meta.twitterSite, content, MAX_METADATA_NAME);
      break;
    case "twitter:card":
      meta.twitterCard = setDisplay(meta.twitterCard, content, 80);
      break;
    case "description":
      meta.description = setDisplay(
        meta.description,
        content,
        MAX_METADATA_DESCRIPTION,
      );
      break;
    case "application-name":
    case "apple-mobile-web-app-title":
      meta.applicationName = setDisplay(
        meta.applicationName,
        content,
        MAX_METADATA_NAME,
      );
      break;
    default:
      break;
  }
}

function handleLink(attrs: ReadonlyArray<[string, string]>, meta: RawMeta): void {
  const rel = attrValue(attrs, "rel");
  if (!rel) return;
  const tokens = rel
    .split(/\s+/)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
  let rank: number;
  if (tokens.includes("icon")) {
    rank = tokens.includes("shortcut") ? 1 : 0;
  } else if (
    tokens.includes("apple-touch-icon") ||
    tokens.includes("apple-touch-icon-precomposed")
  ) {
    rank = 2;
  } else {
    return;
  }
  const href = attrValue(attrs, "href");
  if (href === undefined) return;
  const cleaned = cleanMetadataUrlText(href);
  if (!cleaned) return;
  if (!meta.favicon || rank < meta.favicon.rank) {
    meta.favicon = { rank, href: cleaned };
  }
}

function scanHtml(html: string, meta: RawMeta): void {
  let i = 0;
  while (i < html.length) {
    const relative = html.indexOf("<", i);
    if (relative < 0) break;
    i = relative;
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[i + 1] === "!" || html[i + 1] === "/") {
      const end = html.indexOf(">", i + 2);
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    if (!html[i + 1] || !/[A-Za-z]/.test(html[i + 1] ?? "")) {
      i += 1;
      continue;
    }
    let nameEnd = i + 1;
    while (
      nameEnd < html.length &&
      /[A-Za-z0-9:-]/.test(html[nameEnd] ?? "")
    ) {
      nameEnd += 1;
    }
    const tag = html.slice(i + 1, nameEnd).toLowerCase();
    const parsed = parseAttributes(html, nameEnd);
    i = parsed.end;
    if (tag === "meta") {
      handleMeta(parsed.attrs, meta);
    } else if (tag === "link") {
      handleLink(parsed.attrs, meta);
    } else if (tag === "base") {
      if (!meta.baseHref) {
        const href = attrValue(parsed.attrs, "href");
        if (href) meta.baseHref = cleanMetadataUrlText(href);
      }
    } else if (tag === "title") {
      const closing = findCaseInsensitive(html, "</title", i);
      const raw =
        closing < 0 ? html.slice(i) : html.slice(i, closing);
      if (closing < 0) {
        i = html.length;
      } else {
        const end = html.indexOf(">", closing);
        i = end < 0 ? html.length : end + 1;
      }
      if (!meta.titleTag) {
        meta.titleTag = cleanDisplayText(raw, MAX_METADATA_TITLE);
      }
    } else if (
      tag === "script" ||
      tag === "style" ||
      tag === "textarea" ||
      tag === "noscript" ||
      tag === "template" ||
      tag === "xmp"
    ) {
      i = findClosingTag(html, i, tag);
    }
  }
}

function previewKindFrom(
  ogType: string | null,
  twitterCard: string | null,
): LinkPreviewKind {
  const kind = (ogType ?? "").trim().toLowerCase();
  if (kind.startsWith("video")) return "video";
  if (kind.startsWith("image")) return "image";
  if (
    kind === "article" ||
    kind.startsWith("article:") ||
    kind.startsWith("news") ||
    kind.startsWith("blog")
  ) {
    return "article";
  }
  if (twitterCard?.trim().toLowerCase() === "player") return "video";
  return "website";
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

/**
 * Parse Open Graph / Twitter / `<title>` metadata out of HTML without any
 * network access. Mirrors the server parser: entity-decoded, whitespace
 * collapsed, bounded fields, relative URLs resolved against `<base>`/the
 * final URL, and only public http(s) asset URLs kept. Returns null only when
 * the base URL itself is not a safe web URL; malformed or metadata-less HTML
 * degrades gracefully to null fields.
 */
export function parseLinkPreviewMetadata(
  html: string,
  baseUrl: string,
  requestedUrl?: string | null,
): LinkPreview | null {
  const baseTarget = resolveLinkTarget(baseUrl);
  if (!baseTarget) return null;
  let final: URL;
  try {
    final = new URL(baseTarget.href);
  } catch {
    return null;
  }
  const requestNormalized =
    normalizeUrl(requestedUrl ?? "") ?? (baseTarget.url || baseTarget.href);
  const meta = emptyRawMeta();
  if (typeof html === "string" && html.length > 0) {
    scanHtml(html, meta);
  }

  let base = final;
  if (meta.baseHref) {
    const resolvedBase = resolveMetadataUrl(final, meta.baseHref);
    if (resolvedBase) {
      try {
        base = new URL(resolvedBase);
      } catch {
        base = final;
      }
    }
  }

  const title = firstNonEmpty(meta.ogTitle, meta.twitterTitle, meta.titleTag);
  const description = firstNonEmpty(
    meta.ogDescription,
    meta.twitterDescription,
    meta.description,
  );
  const siteName =
    firstNonEmpty(
      meta.ogSiteName,
      meta.twitterSite ? meta.twitterSite.trim().replace(/^@+/, "") : null,
      meta.applicationName,
    ) ?? null;
  const imageCandidates = [
    meta.ogImageSecure,
    meta.ogImageUrl,
    meta.ogImage,
    meta.twitterImage,
  ]
    .map((candidate) =>
      candidate ? resolveMetadataUrl(base, candidate) : null,
    )
    .filter((candidate): candidate is string => candidate !== null);
  const imageUrl =
    imageCandidates.find((candidate) => candidate.startsWith("https://")) ??
    imageCandidates[0] ??
    null;
  const faviconUrl = meta.favicon
    ? resolveMetadataUrl(base, meta.favicon.href)
    : null;
  const kind = previewKindFrom(meta.ogType, meta.twitterCard);
  const finalUrl = final.toString();
  const preview: LinkPreview = {
    url: requestNormalized,
    final_url: finalUrl,
    title,
    description,
    site_name: siteName,
    image_url: imageUrl,
    favicon_url: faviconUrl,
    kind,
  };
  return normalizeLinkPreview(preview);
}

/* -------------------------------------------------------------------------- */
/* oEmbed normalization                                                       */
/* -------------------------------------------------------------------------- */

export interface SanitizedOEmbed {
  url: string | null;
  title: string | null;
  description: string | null;
  providerName: string | null;
  providerUrl: string | null;
  authorName: string | null;
  authorUrl: string | null;
  thumbnailUrl: string | null;
  thumbnailWidth: number | null;
  thumbnailHeight: number | null;
  type: string | null;
}

function cleanBounded(value: unknown, limit: number): string | null {
  const text = cleanText(value);
  if (!text) return null;
  const collapsed = text.replace(/\s+/g, " ");
  return collapsed.length > limit ? collapsed.slice(0, limit) : collapsed;
}

function positiveDimension(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  return null;
}

/**
 * Validate and sanitize an oEmbed JSON response. Unknown fields are ignored,
 * text is bounded, and only safe absolute http(s) URLs survive.
 */
export function sanitizeOEmbed(raw: unknown): SanitizedOEmbed | null {
  const record = asRecord(raw);
  if (!record) return null;
  const typeValue = cleanText(record.type);
  const providerUrl = cleanHttpUrl(record.provider_url);
  const authorUrl = cleanHttpUrl(record.author_url);
  return {
    url: cleanHttpUrl(record.url),
    title: cleanBounded(record.title, MAX_METADATA_TITLE),
    description: cleanBounded(record.description, MAX_METADATA_DESCRIPTION),
    providerName: cleanBounded(record.provider_name, MAX_METADATA_NAME),
    providerUrl: providerUrl ? resolveLinkTarget(providerUrl)?.href ?? null : null,
    authorName: cleanBounded(record.author_name, MAX_METADATA_NAME),
    authorUrl: authorUrl ? resolveLinkTarget(authorUrl)?.href ?? null : null,
    thumbnailUrl: sanitizeThumbnailUrl(record.thumbnail_url),
    thumbnailWidth: positiveDimension(record.thumbnail_width),
    thumbnailHeight: positiveDimension(record.thumbnail_height),
    type: typeValue ? typeValue.toLowerCase() : null,
  };
}

/**
 * Convert a sanitized oEmbed payload into the same LinkPreview shape the HTML
 * metadata endpoint returns. `fallbackUrl` is the message link used when the
 * provider omits `url`; returns null when no safe web URL is available.
 */
export function linkPreviewFromOEmbed(
  raw: unknown,
  fallbackUrl?: string | null,
): LinkPreview | null {
  const oembed = sanitizeOEmbed(raw);
  if (!oembed) return null;
  const requested = resolveLinkTarget(fallbackUrl ?? oembed.url ?? "");
  if (!requested) return null;
  const url = requested.url || requested.href;
  const canonical = oembed.url ? resolveLinkTarget(oembed.url) : null;
  const finalUrl = canonical?.url || url;
  const kind: LinkPreviewKind =
    oembed.type === "video"
      ? "video"
      : oembed.type === "photo" || oembed.type === "image"
        ? "image"
        : "website";
  return normalizeLinkPreview({
    url,
    final_url: finalUrl,
    title: oembed.title,
    description: oembed.description,
    site_name: oembed.providerName,
    image_url: oembed.thumbnailUrl,
    favicon_url: null,
    kind,
  });
}
