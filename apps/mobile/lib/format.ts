/**
 * Formatting helpers tuned for correspondence: day separators carry the date,
 * metadata stays quiet, and nothing depends on a third-party date library.
 */

import type { MediaKind } from "@ppipac/contracts";

import type { BetaMessage } from "./types";

const LOCALE = "en-GB";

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
  return new Intl.DateTimeFormat(LOCALE, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatDayLabel(value: string | number | Date, now = new Date()): string {
  const date = toDate(value);
  if (!date) return "";
  if (isSameDay(date, now)) return "Today";

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, yesterday)) return "Yesterday";

  return new Intl.DateTimeFormat(LOCALE, {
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
  if (isSameDay(date, yesterday)) return "Yesterday";

  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (days >= 0 && days < 7) {
    return new Intl.DateTimeFormat(LOCALE, { weekday: "short" }).format(date);
  }

  return new Intl.DateTimeFormat(LOCALE, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatFullTimestamp(value: string | number | Date): string {
  const date = toDate(value);
  if (!date) return "";
  return new Intl.DateTimeFormat(LOCALE, {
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
      return "Audio";
    case "document":
      return "Document";
    case "sticker":
      return "Sticker";
    default:
      return "Media";
  }
}

export function messageSnippet(message: BetaMessage | null | undefined): string {
  if (!message) return "";
  if (message.deleted) return "Message deleted";
  if (message.kind === "system") return message.text ?? "System notice";
  if (message.poll) return `Poll: ${message.poll.question}`;
  const media = message.media ? mediaKindLabel(message.media.kind) : null;
  if (message.view_once && media) return `View-once ${media.toLowerCase()}`;
  if (message.text && media) return `${media}: ${message.text}`;
  if (message.text) return message.text;
  return media ?? "Message";
}

export function chatPreview(
  preview: string | null | undefined,
  lastMessage: BetaMessage | null | undefined,
): string {
  if (lastMessage) return messageSnippet(lastMessage);
  return preview ?? "No messages yet";
}

/** Split text into links and plain runs without pulling in a link library. */
export function linkify(text: string): Array<{ type: "text" | "link"; value: string; href?: string }> {
  const pattern = /(https?:\/\/[^\s<]+[^\s.,;:!?)\]])/gi;
  const parts: Array<{ type: "text" | "link"; value: string; href?: string }> = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ type: "text", value: text.slice(cursor, index) });
    const value = match[0] ?? "";
    parts.push({ type: "link", value, href: value });
    cursor = index + value.length;
  }
  if (cursor < text.length) parts.push({ type: "text", value: text.slice(cursor) });
  return parts.length > 0 ? parts : [{ type: "text", value: text }];
}

export function deliveryLabel(status: BetaMessage["status"]): string {
  switch (status) {
    case "pending":
      return "Sending";
    case "sent":
      return "Sent";
    case "delivered":
      return "Delivered";
    case "read":
      return "Read";
    case "failed":
      return "Not sent";
    default:
      return "";
  }
}
