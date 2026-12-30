import type { Chat } from "@ppipac/contracts";

/** How far ahead `later today` lands. */
const LATER_TODAY_MS = 3 * 60 * 60 * 1000;

export interface SchedulePreset {
  id: string;
  label: string;
  /** Local wall-clock time the preset resolves to, relative to `now`. */
  resolve: (now: Date) => Date;
}

function atTime(day: Date, hours: number, minutes = 0): Date {
  const next = new Date(day);
  next.setHours(hours, minutes, 0, 0);
  return next;
}

/** Monday 09:00 in the viewer's timezone, always in the future. */
export function nextMonday(now: Date): Date {
  const next = new Date(now);
  const day = next.getDay();
  let delta = (1 - day + 7) % 7;
  if (delta === 0) delta = 7;
  next.setDate(next.getDate() + delta);
  return atTime(next, 9);
}

/** Saturday 09:00 in the viewer's timezone, always in the future. */
export function nextSaturday(now: Date): Date {
  const next = new Date(now);
  const day = next.getDay();
  let delta = (6 - day + 7) % 7;
  if (delta === 0) delta = 7;
  next.setDate(next.getDate() + delta);
  return atTime(next, 9);
}

export const SCHEDULE_PRESETS: SchedulePreset[] = [
  {
    id: "later-today",
    label: "In 3 hours",
    resolve: (now) => new Date(now.getTime() + LATER_TODAY_MS),
  },
  {
    id: "tomorrow",
    label: "Tomorrow, 9:00",
    resolve: (now) => {
      const next = new Date(now);
      next.setDate(next.getDate() + 1);
      return atTime(next, 9);
    },
  },
  { id: "weekend", label: "Saturday, 9:00", resolve: nextSaturday },
  { id: "next-week", label: "Monday, 9:00", resolve: nextMonday },
];

/** RFC 3339 payload the server expects. */
export function toWireTime(date: Date): string {
  return date.toISOString();
}

/** `datetime-local` needs local wall-clock text, not UTC. */
export function toDateTimeLocalValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

const DATETIME_LOCAL_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/** Parse a `datetime-local` value as local time; null when invalid. */
export function fromDateTimeLocalValue(value: string): Date | null {
  const match = DATETIME_LOCAL_PATTERN.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  const seconds = match[6] ? Number(match[6]) : 0;
  const milliseconds = match[7] ? Number(match[7].padEnd(3, "0")) : 0;
  const date = new Date(year, month - 1, day, hours, minutes, seconds, milliseconds);
  if (Number.isNaN(date.getTime())) return null;
  // Reject rolled-over dates such as 2027-02-31 instead of silently shifting.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hours ||
    date.getMinutes() !== minutes ||
    date.getSeconds() !== seconds ||
    date.getMilliseconds() !== milliseconds
  ) {
    return null;
  }
  return date;
}

export function isSnoozed(chat: Pick<Chat, "snoozed_until">, nowMs: number): boolean {
  if (!chat.snoozed_until) return false;
  const until = new Date(chat.snoozed_until).getTime();
  return Number.isFinite(until) && until > nowMs;
}

export function activeSnoozeCount(chats: Chat[], nowMs: number): number {
  return chats.reduce((count, chat) => count + (isSnoozed(chat, nowMs) ? 1 : 0), 0);
}

/** Short label for a scheduled or snoozed timestamp. */
export function formatDueTime(value: string | Date, now = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay = date.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  if (sameDay) return `Today at ${time}`;
  if (date.toDateString() === tomorrow.toDateString()) return `Tomorrow at ${time}`;
  const day = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
  return `${day} at ${time}`;
}

/** Relative minute label used by the scheduled list and reminders. */
export function relativeDueTime(value: string | Date, now = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diffMinutes = Math.round((date.getTime() - now.getTime()) / 60_000);
  if (diffMinutes <= 0) return "Due now";
  if (diffMinutes < 60) return `In ${diffMinutes} min`;
  if (diffMinutes < 24 * 60) {
    const hours = Math.round(diffMinutes / 60);
    return `In ${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const days = Math.round(diffMinutes / (24 * 60));
  return `In ${days} ${days === 1 ? "day" : "days"}`;
}
