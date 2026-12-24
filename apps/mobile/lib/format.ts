/**
 * Formatting helpers tuned for correspondence: day separators carry the date,
 * metadata stays quiet, and nothing depends on a third-party date library.
 */

import type { MediaKind } from "@ppipac/contracts";

import { callMessageInfo, callMessageLabelKey } from "./call-message";
import { translateCurrent } from "./i18n/locales";
import {
  mentionIndexFromRefs,
  mentionSegments,
  mentionSnippet,
} from "./mentions";
import type { BetaMessage } from "./types";

export { mentionToken } from "./mentions";

const LOCALE = "en-GB";

/**
 * `Intl.DateTimeFormat` is expensive to construct and the chat list calls it
 * for every visible row on every render. One formatter per option set keeps
 * scrolling smooth.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(options);
  const cached = formatters.get(key);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat(LOCALE, options);
  formatters.set(key, created);
  return created;
}

function toDate(value: string | number | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function dayKey(value: string | number | Date): string {
  const date = toDate(value);
  if (!date) return "unknown";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

export function isSameDay(
  a: string | number | Date,
  b: string | number | Date,
): boolean {
  return dayKey(a) === dayKey(b);
}

export function formatTime(value: string | number | Date): string {
  const date = toDate(value);
  if (!date) return "";
  return formatter({ hour: "2-digit", minute: "2-digit" }).format(date);
}

export function formatDayLabel(value: string | number | Date, now = new Date()): string {
  const date = toDate(value);
  if (!date) return "";
  if (isSameDay(date, now)) return translateCurrent("format.today");

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, yesterday)) return translateCurrent("format.yesterday");

  return formatter({
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatRelativeTime(value: string | number | Date, now = new Date()): string {
  const date = toDate(value);
  if (!date) return "";
  if (isSameDay(date, now)) return formatTime(date);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, yesterday)) return translateCurrent("format.yesterday");

  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (days >= 0 && days < 7) {
    return formatter({ weekday: "short" }).format(date);
  }

  return formatter({
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatFullTimestamp(value: string | number | Date): string {
  const date = toDate(value);
  if (!date) return "";
  return formatter({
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
  const units = ["KB", "MB", "GB"] as const;
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index] ?? "KB"}`;
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "";
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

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
  const rest = digits.slice(countryLength);
  return `+${digits.slice(0, countryLength)} ${(rest.match(/.{1,3}/g) ?? [rest]).join(" ")}`;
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

/**
 * WhatsApp gives every contact a stable colour so initials are recognisable
 * without a photo. The key is the remote id, not the display name, so renaming
 * someone does not change their colour.
 */
const AVATAR_COLORS = [
  "#E4B363",
  "#8FBF9F",
  "#88AEDB",
  "#C29AD6",
  "#DF9A9A",
  "#76C7BE",
  "#CBB07A",
  "#A3A0DE",
] as const;

export function colorForKey(key: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return AVATAR_COLORS[(hash >>> 0) % AVATAR_COLORS.length] ?? AVATAR_COLORS[0];
}

export function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function mediaKindLabel(kind: MediaKind): string {
  switch (kind) {
    case "image":
      return translateCurrent("format.mediaPhoto");
    case "video":
      return translateCurrent("format.mediaVideo");
    case "audio":
      return translateCurrent("format.mediaAudio");
    case "document":
      return translateCurrent("format.mediaDocument");
    case "sticker":
      return translateCurrent("format.mediaSticker");
    default:
      return translateCurrent("format.mediaMedia");
  }
}

/**
 * Old bridges turned WhatsApp's duplicate reaction copies into `system` rows,
 * so a conversation could grow a column of loose hearts. Those rows are just an
 * emoji and a timestamp; real system notices are sentences.
 */
export function isReactionOnlyText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return false;
  const points = Array.from(trimmed);
  if (points.length > 8) return false;
  let hasEmoji = false;
  for (const character of points) {
    const point = character.codePointAt(0) ?? 0;
    const emoji =
      (point >= 0x1f000 && point <= 0x1faff) ||
      (point >= 0x2600 && point <= 0x27bf) ||
      (point >= 0x2b00 && point <= 0x2bff) ||
      point === 0x2764 ||
      point === 0x00a9 ||
      point === 0x00ae;
    const joiner =
      point === 0xfe0f ||
      point === 0xfe0e ||
      point === 0x200d ||
      point === 0x20e3 ||
      (point >= 0x1f3fb && point <= 0x1f3ff) ||
      (point >= 0xe0020 && point <= 0xe007f);
    if (emoji) {
      hasEmoji = true;
    } else if (!joiner) {
      return false;
    }
  }
  return hasEmoji;
}

/**
 * WhatsApp's stand-in for a message that has not arrived.
 *
 * Some bridges stored it as a normal text row (`Waiting for this message. This
 * may take a while. Learn more.`), which then read as a real bubble and turned
 * up again inside reply quotes. It is not content: it is a wait.
 */
const WHATSAPP_PLACEHOLDER_TEXTS = [
  "waiting for this message. this may take a while. learn more.",
  "waiting for this message. this may take a while.",
];

export function isWhatsAppPlaceholder(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  const normalized = text.replace(/\s+/g, " ").trim().toLowerCase();
  if (normalized === "") return false;
  return WHATSAPP_PLACEHOLDER_TEXTS.includes(normalized);
}

export function messageSnippet(message: BetaMessage | null | undefined): string {
  if (!message) return "";
  if (message.deleted) return translateCurrent("format.messageDeleted");
  if (message.kind === "call") {
    return translateCurrent(callMessageLabelKey(callMessageInfo(message)));
  }
  if (message.kind === "system") {
    if (!message.text) return "";
    if (isReactionOnlyText(message.text)) return "";
    return isWhatsAppPlaceholder(message.text)
      ? translateCurrent("format.messageNotArrived")
      : message.text;
  }
  if (message.text && isWhatsAppPlaceholder(message.text)) {
    return translateCurrent("format.messageNotArrived");
  }
  if (message.poll) {
    return translateCurrent("format.pollPrefix", {
      question: message.poll.question,
    });
  }
  const media = message.media ? mediaKindLabel(message.media.kind) : null;
  if (message.view_once) {
    return media
      ? translateCurrent("format.viewOnceMedia", { kind: media.toLowerCase() })
      : translateCurrent("format.viewOnceGeneric");
  }
  // Persisted mention names resolve the quote/preview even when the member
  // list is not loaded; an unknown token degrades to a short honest form.
  const mentions = message.mentions ?? [];
  if (message.text && media) {
    return `${media}: ${mentionSnippet(message.text, mentionIndexFromRefs(mentions))}`;
  }
  if (message.text) {
    return mentionSnippet(message.text, mentionIndexFromRefs(mentions));
  }
  return media ?? translateCurrent("format.messageFallback");
}

export function chatPreview(
  preview: string | null | undefined,
  lastMessage: BetaMessage | null | undefined,
): string {
  if (lastMessage) {
    const snippet = messageSnippet(lastMessage);
    if (snippet) return snippet;
  }
  return preview && !isReactionOnlyText(preview)
    ? preview
    : translateCurrent("format.noMessagesYet");
}

/**
 * Split text into links and plain runs without pulling in a link library.
 * Mentions go through `mentionSegments`, so a stored `@Jakub Sixta` stays one
 * accent-coloured run and an unknown token is shortened instead of printed as
 * a wall of digits. Links are cut out first so an `@` inside a URL path is
 * never mistaken for a mention.
 */
export function linkify(
  text: string,
  names?: ReadonlyMap<string, string>,
): Array<{ type: "text" | "link" | "mention"; value: string; href?: string }> {
  const pattern = /https?:\/\/[^\s<]+[^\s.,;:!?)\]]/gi;
  const parts: Array<{
    type: "text" | "link" | "mention";
    value: string;
    href?: string;
  }> = [];
  const addText = (value: string) => {
    for (const segment of mentionSegments(value, names)) {
      parts.push({ type: segment.type, value: segment.display });
    }
  };
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    const value = match[0] ?? "";
    addText(text.slice(cursor, index));
    parts.push({ type: "link", value, href: value });
    cursor = index + value.length;
  }
  addText(text.slice(cursor));
  return parts.length > 0 ? parts : [{ type: "text", value: text }];
}

export function deliveryLabel(status: BetaMessage["status"]): string {
  switch (status) {
    case "pending":
      return translateCurrent("format.sending");
    case "sent":
      return translateCurrent("format.sent");
    case "delivered":
      return translateCurrent("format.delivered");
    case "read":
      return translateCurrent("format.read");
    case "failed":
      return translateCurrent("format.notSent");
    default:
      return "";
  }
}
