/**
 * Pure link-preview helpers shared by the chat rows and their tests.
 *
 * No React Native or network imports live here: message text goes in, a
 * normalized URL (or nothing) comes out, and a response envelope is validated
 * before any component sees it. The network/cache layer is in
 * `link-preview-client.ts`.
 */

import { instagramPostUrlFromMetadata } from "./instagram-reel-link";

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

interface ParsedWebUrl {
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
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // Keep the text the user typed as the opening target: an explicit http://
  // URL stays http:// and its casing/query/fragment are untouched.
  const href = trimmed;
  if (url.username || url.password || !url.hostname) {
    return { url: "", href };
  }
  url.hash = "";
  const normalized = url.toString();
  if (normalized.length > MAX_URL_LENGTH) return { url: "", href };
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
  if (chat.muted || chat.archived || chat.left_at) return false;
  if (chat.snoozed_until) {
    const until = Date.parse(chat.snoozed_until);
    if (Number.isNaN(until) || until > now) return false;
  }
  return true;
}

function isEligibleForPreview(
  message: LinkPreviewMessageLike,
  context: LinkPreviewContext,
): boolean {
  if (context.disabled || context.muted || context.hidden) return false;
  if (message.kind !== "text") return false;
  if (message.deleted || message.view_once || message.ephemeral) return false;
  if (message.poll) return false;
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
 * non-http(s) image/favicon/final URL is dropped instead of handed to
 * `expo-image` or `Linking`.
 */
export function normalizeLinkPreview(raw: unknown): LinkPreview | null {
  if (!raw || typeof raw !== "object") return null;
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
