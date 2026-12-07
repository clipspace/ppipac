//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * Idle-lock arithmetic for the phone, kept free of React Native imports so it
 * can run in Node tests.
 *
 * `system.auto_lock_minutes` is a whole number of minutes in `0..=1440`
 * (`0` disables auto-lock). Anything else is treated as disabled.
 */

const MAX_MINUTES = 24 * 60;

let lastActivityAt = Date.now();

export function autoLockDelayMs(minutes: unknown): number | null {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) return null;
  if (minutes <= 0) return null;
  return Math.min(Math.floor(minutes), MAX_MINUTES) * 60_000;
}

export function isAutoLockDue(
  lastActivityMs: number,
  nowMs: number,
  minutes: unknown,
): boolean {
  const delay = autoLockDelayMs(minutes);
  if (delay === null) return false;
  return nowMs - lastActivityMs >= delay;
}

/** Record a touch, scroll or other sign that someone is using the app. */
export function markActivity(now = Date.now()): void {
  lastActivityAt = now;
}

/** Timestamp of the last recorded activity, for the interval check. */
export function lastActivity(): number {
  return lastActivityAt;
}
