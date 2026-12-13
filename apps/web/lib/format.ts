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

function asDate(value: string | number | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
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
  return new Intl.DateTimeFormat(locale, {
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
  return new Intl.DateTimeFormat(locale, {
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

  const days = Math.floor(
    (now.getTime() - date.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (days >= 0 && days < 7) {
    return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date);
  }

  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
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
  return new Intl.DateTimeFormat(locale, {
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

const LINK_PATTERN = /https?:\/\/[^\s<>"']+/giu;
const TRAILING_PUNCTUATION = /[.,:;!?)\]}]+$/;

/** Split text into safe text and http(s) link parts. No HTML is produced. */
export function linkify(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    const raw = match[0];
    const index = match.index ?? 0;
    const trailing = raw.match(TRAILING_PUNCTUATION)?.[0] ?? "";
    const link = trailing ? raw.slice(0, -trailing.length) : raw;
    if (!link) continue;

    if (index > cursor) {
      parts.push({ type: "text", value: text.slice(cursor, index) });
    }
    parts.push({ type: "link", value: link, href: link });
    if (trailing) {
      parts.push({ type: "text", value: trailing });
    }
    cursor = index + raw.length;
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
 * period after it does not. An email address is not a mention because the `@`
 * must start a word.
 */
const MENTION_PATTERN = /(^|[^\w@])@([A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*)/g;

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
