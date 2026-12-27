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
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_DECORATION = /[.,;:!?*_~"'\u2019\u201d\u00bb\u2026]/;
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

/**
 * Normalize an absolute http(s) URL for cache keys and API requests. Rejects
 * credentials, non-web schemes, fragments and overly long values.
 */
export function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (!url.hostname) return null;
  url.hash = "";
  const normalized = url.toString();
  if (normalized.length > MAX_URL_LENGTH) return null;
  return normalized;
}

/**
 * Extract up to `limit` unique http(s) URLs from a message. Trailing
 * punctuation and wrapping quotes are stripped, email addresses and embedded
 * lookalikes are ignored, and duplicates collapse to the first occurrence.
 */
export function extractUrls(
  text: string | null | undefined,
  limit = MAX_PREVIEW_URLS_PER_MESSAGE,
): string[] {
  if (!text) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  const capped = Math.max(0, limit);
  for (const match of text.matchAll(URL_PATTERN)) {
    if (found.length >= capped) break;
    const index = match.index ?? 0;
    const previous = index > 0 ? text[index - 1] ?? "" : "";
    // `user@https://...` or `wordhttps://...` is not a standalone link.
    if (previous && /[A-Za-z0-9_@]/.test(previous)) continue;
    const normalized = normalizeUrl(trimUrlCandidate(match[0] ?? ""));
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    found.push(normalized);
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
