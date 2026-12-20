/**
 * Time presets shared by the composer clock action, snooze menu, and the
 * scheduled/reminder screens. All times are device-local wall clock; the
 * server receives RFC 3339 and stays authoritative.
 */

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

/** Monday 09:00 in the device timezone, always in the future. */
export function nextMonday(now: Date): Date {
  const next = new Date(now);
  const day = next.getDay();
  let delta = (1 - day + 7) % 7;
  if (delta === 0) delta = 7;
  next.setDate(next.getDate() + delta);
  return atTime(next, 9);
}

/** Saturday 09:00 in the device timezone, always in the future. */
export function nextSaturday(now: Date): Date {
  const next = new Date(now);
  const day = next.getDay();
  let delta = (6 - day + 7) % 7;
  if (delta === 0) delta = 7;
  next.setDate(next.getDate() + delta);
  return atTime(next, 9);
}

import { translateCurrent } from "./i18n/locales";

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

export function isSnoozed(
  chat: { snoozed_until?: string | null },
  nowMs: number,
): boolean {
  if (!chat.snoozed_until) return false;
  const until = new Date(chat.snoozed_until).getTime();
  return Number.isFinite(until) && until > nowMs;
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
  if (sameDay) return translateCurrent("schedule.dueToday", { time });
  if (date.toDateString() === tomorrow.toDateString()) {
    return translateCurrent("schedule.dueTomorrow", { time });
  }
  const day = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
  return translateCurrent("schedule.dueAt", { day, time });
}

/** Relative minute label used by the scheduled list and reminders. */
export function relativeDueTime(
  value: string | Date,
  now = new Date(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diffMinutes = Math.round((date.getTime() - now.getTime()) / 60_000);
  if (diffMinutes <= 0) return translateCurrent("schedule.dueNow");
  if (diffMinutes < 60) {
    return translateCurrent("schedule.inMinutes", { minutes: diffMinutes });
  }
  if (diffMinutes < 24 * 60) {
    const hours = Math.round(diffMinutes / 60);
    return translateCurrent(
      hours === 1 ? "schedule.inHoursOne" : "schedule.inHoursOther",
      { hours },
    );
  }
  const days = Math.round(diffMinutes / (24 * 60));
  return translateCurrent(
    days === 1 ? "schedule.inDaysOne" : "schedule.inDaysOther",
    { days },
  );
}
