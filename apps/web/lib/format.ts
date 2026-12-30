import type {
  Chat,
  Direction,
  MediaKind,
  Message,
  MessageKind,
} from "@ppipac/contracts";

import { chatSourceId, messagePoll } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";

const DEFAULT_LOCALE = "en-GB";

const formatterCache = new Map<string, Intl.DateTimeFormat>();

/**
 * `Intl.DateTimeFormat` is expensive and the restyled chat list/bubbles format
 * on every row. One formatter per locale/options pair keeps scrolling smooth.
 */
function dateFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  const cached = formatterCache.get(key);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat(locale, options);
  formatterCache.set(key, created);
  return created;
}

function asDate(value: string | number | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Calendar-day difference, immune to DST-shortened/lengthened days. */
function calendarDaysBetween(earlier: Date, later: Date): number {
  const startEarlier = new Date(
    earlier.getFullYear(),
    earlier.getMonth(),
    earlier.getDate(),
  ).getTime();
  const startLater = new Date(
    later.getFullYear(),
    later.getMonth(),
    later.getDate(),
  ).getTime();
  return Math.round((startLater - startEarlier) / (24 * 60 * 60 * 1000));
}

export function dayKey(value: string | number | Date): string {
  const date = asDate(value);
  if (!date) return "unknown";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isSameDay(
  a: string | number | Date,
  b: string | number | Date,
): boolean {
  return dayKey(a) === dayKey(b);
}

export function formatTime(
  value: string | number | Date,
  locale = DEFAULT_LOCALE,
): string {
  const date = asDate(value);
  if (!date) return "";
  return dateFormatter(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatDayLabel(
  value: string | number | Date,
  now: Date = new Date(),
  locale = DEFAULT_LOCALE,
): string {
  const date = asDate(value);
  if (!date) return "";
  if (isSameDay(date, now)) return "Today";

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, yesterday)) return "Yesterday";

  const sameYear = date.getFullYear() === now.getFullYear();
  return dateFormatter(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatRelativeTime(
  value: string | number | Date,
  now: Date = new Date(),
  locale = DEFAULT_LOCALE,
): string {
  const date = asDate(value);
  if (!date) return "";
  if (isSameDay(date, now)) return formatTime(date, locale);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, yesterday)) return "Yesterday";

  const days = calendarDaysBetween(date, now);
  if (days >= 0 && days < 7) {
    return dateFormatter(locale, { weekday: "short" }).format(date);
  }

  const sameYear = date.getFullYear() === now.getFullYear();
  return dateFormatter(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatFullTimestamp(
  value: string | number | Date,
  locale = DEFAULT_LOCALE,
): string {
  const date = asDate(value);
  if (!date) return "";
  return dateFormatter(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const precision = value >= 10 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[unit] ?? "KB"}`;
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "";
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Format an E.164 number for reading. Anything that is not clearly a phone
 * number is returned untouched, so chat titles that are names stay names.
 */
export function formatPhone(value: string): string {
  const compact = value.replace(/[\s().-]/g, "");
  if (!/^\+\d{8,15}$/.test(compact)) return value;
  const digits = compact.slice(1);

  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 12 && digits.startsWith("44")) {
    return `+44 ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  if (digits.length === 12 && digits.startsWith("49")) {
    return `+49 ${digits.slice(2, 5)} ${digits.slice(5)}`;
  }

  const countryLength = Math.min(3, Math.max(1, digits.length - 9));
  const country = digits.slice(0, countryLength);
  const rest = digits.slice(countryLength);
  const groups = rest.match(/.{1,3}/g) ?? [rest];
  return `+${country} ${groups.join(" ")}`;
}

export function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const compact = trimmed.replace(/[\s().-]/g, "");
  if (/^\+\d+$/.test(compact)) return compact.slice(-2);
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 1) return (words[0] ?? "?").slice(0, 1).toUpperCase();
  return `${(words[0] ?? "").slice(0, 1)}${(words[1] ?? "").slice(0, 1)}`.toUpperCase();
}

export function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function mediaKindLabel(kind: MediaKind): string {
  switch (kind) {
    case "image":
      return "Photo";
    case "video":
      return "Video";
    case "audio":
      return "Voice message";
    case "document":
      return "Document";
    case "sticker":
      return "Sticker";
  }
}

export function messageKindLabel(kind: MessageKind | "poll"): string {
  switch (kind) {
    case "text":
      return "Message";
    case "image":
      return "Photo";
    case "video":
      return "Video";
    case "audio":
      return "Voice message";
    case "document":
      return "Document";
    case "sticker":
      return "Sticker";
    case "poll":
      return "Poll";
    case "voice":
      return "Voice message";
    case "call":
      return "Call";
    case "system":
      return "Notice";
  }
}

/** A short, truthful line for a chat row or a reply preview. */
export function messageSnippet(message: Message): string {
  if (message.deleted) return "Message deleted";
  const poll = messagePoll(message);
  if (poll) return `Poll: ${truncate(poll.question, 120)}`;
  if (message.view_once) {
    const label = message.media
      ? mediaKindLabel(message.media.kind)
      : messageKindLabel(message.kind);
    return `View once: ${label}`;
  }
  if (message.text && message.text.trim()) {
    return truncate(message.text.replace(/\s+/g, " ").trim(), 140);
  }
  if (message.media) {
    return message.media.file_name
      ? `${mediaKindLabel(message.media.kind)}: ${message.media.file_name}`
      : mediaKindLabel(message.media.kind);
  }
  return messageKindLabel(message.kind);
}

export interface MessageGroup {
  key: string;
  senderId: string;
  direction: Direction;
  timestamp: string;
  messages: Message[];
}

export interface MessageDay {
  key: string;
  label: string;
  groups: MessageGroup[];
}

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function groupMessages(
  messages: Message[],
  now: Date = new Date(),
  locale = DEFAULT_LOCALE,
): MessageDay[] {
  const days: MessageDay[] = [];

  for (const message of messages) {
    const key = dayKey(message.timestamp);
    let day = days.at(-1);
    if (!day || day.key !== key) {
      day = {
        key,
        label: formatDayLabel(message.timestamp, now, locale),
        groups: [],
      };
      days.push(day);
    }

    const previousGroup = day.groups.at(-1);
    const previousMessage = previousGroup?.messages.at(-1);
    const canGroup =
      previousGroup !== undefined &&
      previousMessage !== undefined &&
      previousGroup.senderId === message.sender_id &&
      previousGroup.direction === message.direction &&
      message.kind !== "system" &&
      previousMessage.kind !== "system" &&
      Math.abs(
        new Date(message.timestamp).getTime() -
          new Date(previousMessage.timestamp).getTime(),
      ) <=
        GROUP_WINDOW_MS;

    if (canGroup && previousGroup) {
      previousGroup.messages.push(message);
    } else {
      day.groups.push({
        key: message.id,
        senderId: message.sender_id,
        direction: message.direction,
        timestamp: message.timestamp,
        messages: [message],
      });
    }
  }

  return days;
}

export interface LinkPart {
  type: "text" | "link";
  value: string;
  href?: string;
}

const MAX_LINK_LENGTH = 2048;
const EXPLICIT_LINK_SOURCE = String.raw`https?:\/\/[^\s<>"'\x60]+`;
const BARE_DOMAIN_SOURCE = String.raw`(?:[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]{0,61}[\p{L}\p{N}])?\.)+(?:[\p{L}]{2,63}|xn--[A-Za-z0-9-]{2,59})(?::\d{1,5})?(?:[/?#][^\s<>"'\x60]*)?`;
const LINK_CANDIDATE_PATTERN = new RegExp(
  `(${EXPLICIT_LINK_SOURCE})|(${BARE_DOMAIN_SOURCE})`,
  "giu",
);
const LINK_TRAILING_DECORATION = /[.,;:!?*_~"'\u2019\u201d\u00bb\u2026]/;
const BARE_HOST_LABEL =
  /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}])?$/u;
const BARE_HOST_TLD = /^(?:[\p{L}]{2,63}|xn--[a-z0-9-]{2,59})$/u;
const ASCII_HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const ASCII_HOST_TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i;
const WORD_BEFORE_EXPLICIT = /[\p{L}\p{N}\p{M}_@]/u;
const WORD_BEFORE_BARE = /[\p{L}\p{N}\p{M}_@/.:\\-]/u;
const WORD_AFTER_BARE = /[\p{L}\p{N}\p{M}_@-]/u;
// Filename suffixes and special-use TLDs that should stay plain text rather
// than turning `notes.pdf` or `photo.jpg` into a clickable domain.
const BLOCKED_BARE_TLDS = new Set([
  "7z", "apk", "avi", "bin", "bmp", "cjs", "csv", "css", "dll", "dmg", "doc",
  "docx", "exe", "flac", "gif", "gz", "htm", "html", "ico", "internal", "ipa",
  "iso", "jpeg", "jpg", "js", "json", "jsx", "local", "localhost", "log",
  "md", "mjs", "mkv", "mov", "mp3", "mp4", "ogg", "pdf", "png", "ppt", "pptx",
  "rar", "rtf", "svg", "tar", "ts", "tsx", "txt", "wav", "webm", "webp", "xls",
  "xlsx", "xml", "yaml", "yml", "zip",
]);

function countLinkChar(value: string, char: string): number {
  let count = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === char) count += 1;
  }
  return count;
}

function trimLinkCandidate(raw: string): string {
  let value = raw;
  for (let guard = 0; guard < 12 && value.length > 0; guard += 1) {
    const last = value[value.length - 1] ?? "";
    if (LINK_TRAILING_DECORATION.test(last)) {
      value = value.slice(0, -1);
      continue;
    }
    if (
      (last === ")" && countLinkChar(value, ")") > countLinkChar(value, "(")) ||
      (last === "]" && countLinkChar(value, "]") > countLinkChar(value, "[")) ||
      (last === "}" && countLinkChar(value, "}") > countLinkChar(value, "{"))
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
    if (!ASCII_HOST_LABEL.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!ASCII_HOST_TLD.test(tld)) return false;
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
    if (!BARE_HOST_LABEL.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!BARE_HOST_TLD.test(tld)) return false;
  if (BLOCKED_BARE_TLDS.has(tld)) return false;
  return true;
}

function parseBareDomain(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_LINK_LENGTH) return null;
  if (/[\s<>"'\x60\\]/.test(trimmed)) return null;
  const authorityEnd = trimmed.search(/[/?#]/);
  const authority = authorityEnd < 0 ? trimmed : trimmed.slice(0, authorityEnd);
  if (!authority || authority.includes("@")) return null;
  const colon = authority.indexOf(":");
  let host = authority;
  if (colon >= 0) {
    if (authority.indexOf(":", colon + 1) >= 0) return null;
    host = authority.slice(0, colon);
    const port = authority.slice(colon + 1);
    if (!/^\d{1,5}$/.test(port)) return null;
    const portNumber = Number(port);
    if (portNumber < 1 || portNumber > 65535) return null;
  }
  if (!isValidBareHostname(host)) return null;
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
  return href.length <= MAX_LINK_LENGTH ? href : null;
}

interface LinkSpan {
  /** Original text as written (trailing punctuation removed). */
  text: string;
  /** Absolute href; bare domains are promoted to https://. */
  href: string;
  start: number;
  end: number;
}

function findLinkSpans(text: string): LinkSpan[] {
  const spans: LinkSpan[] = [];
  for (const match of text.matchAll(LINK_CANDIDATE_PATTERN)) {
    const raw = match[0] ?? "";
    if (!raw) continue;
    const index = match.index ?? 0;
    const previous = index > 0 ? text[index - 1] ?? "" : "";
    const next = text[index + raw.length] ?? "";
    const isExplicit = /^https?:\/\//i.test(raw);
    if (isExplicit) {
      if (previous && WORD_BEFORE_EXPLICIT.test(previous)) continue;
    } else {
      // Do not match the domain inside an email, a path/file lookalike or any
      // Unicode word (`münich.com`, `české.cz` stay whole).
      if (previous && WORD_BEFORE_BARE.test(previous)) continue;
      if (next && WORD_AFTER_BARE.test(next)) continue;
    }
    const trimmed = trimLinkCandidate(raw);
    if (!trimmed || trimmed.length > MAX_LINK_LENGTH) continue;
    if (isExplicit) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      } catch {
        continue;
      }
      spans.push({
        text: trimmed,
        href: trimmed,
        start: index,
        end: index + trimmed.length,
      });
      continue;
    }
    const href = parseBareDomain(trimmed);
    if (!href) continue;
    spans.push({
      text: trimmed,
      href,
      start: index,
      end: index + trimmed.length,
    });
  }
  return spans;
}

/**
 * Split text into safe text and http(s) link parts. Scheme-less domains are
 * promoted to `https://` hrefs while their visible text stays as written. No
 * HTML is produced.
 */
export function linkify(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let cursor = 0;
  for (const link of findLinkSpans(text)) {
    if (link.start < cursor) continue;
    if (link.start > cursor) {
      parts.push({ type: "text", value: text.slice(cursor, link.start) });
    }
    parts.push({ type: "link", value: link.text, href: link.href });
    cursor = link.end;
  }
  if (cursor < text.length) {
    parts.push({ type: "text", value: text.slice(cursor) });
  }
  return parts.length > 0 ? parts : [{ type: "text", value: text }];
}

export interface MentionPart {
  type: "text" | "mention";
  value: string;
}

/**
 * `@username` runs for mention highlighting. The name may contain `.` and `-`
 * between word characters, so `@jan.novak` stays whole while the sentence
 * period after it does not. The `@` must start a word: an email address
 * (`ann@example.com`) and a URL path (`https://x/@user`) are not mentions.
 */
const MENTION_PATTERN =
  /(^|[^\p{L}\p{N}@._+\-\/\\])@([A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*)/gu;

export function splitMentions(text: string): MentionPart[] {
  const parts: MentionPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const index = match.index ?? 0;
    const prefix = match[1] ?? "";
    const name = match[2] ?? "";
    if (!name) continue;
    const mentionStart = index + prefix.length;
    if (mentionStart > cursor) {
      parts.push({ type: "text", value: text.slice(cursor, mentionStart) });
    }
    parts.push({ type: "mention", value: `@${name}` });
    cursor = mentionStart + 1 + name.length;
  }
  if (cursor < text.length) {
    parts.push({ type: "text", value: text.slice(cursor) });
  }
  return parts.length > 0 ? parts : [{ type: "text", value: text }];
}

export function pluralize(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return count === 1 ? singular : plural;
}

/**
 * The published Chat shape does not include a source or preview yet. The
 * backend agent is adding both; read them defensively rather than duplicating
 * the interface.
 */
export type ChatWithPreview = Chat & {
  source?: string | null;
  last_message_preview?: string | null;
};

export function chatSource(chat: Chat): string {
  return SOURCE_LABELS[chatSourceId(chat)];
}

export function chatPreview(chat: Chat, fallback?: string | null): string {
  const extra = chat as ChatWithPreview;
  const preview =
    (typeof extra.last_message_preview === "string" &&
      extra.last_message_preview.trim()) ||
    (fallback && fallback.trim()) ||
    "";
  if (preview) return truncate(preview.replace(/\s+/g, " "), 96);
  if (!chat.last_message_at) return "No messages yet";
  if (chat.unread_count > 0) {
    return `${chat.unread_count} unread ${pluralize(chat.unread_count, "message")}`;
  }
  return "Open to read the conversation";
}
