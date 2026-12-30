//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * Idle-lock arithmetic, split from the component so the boundary is testable.
 *
 * `system.auto_lock_minutes` is a whole number of minutes in `0..=1440`
 * (`0` disables auto-lock). Anything else is treated as disabled rather than
 * guessing a value.
 */

const MAX_MINUTES = 24 * 60;

export function autoLockDelayMs(minutes: unknown): number | null {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) return null;
  if (minutes <= 0) return null;
  const whole = Math.min(Math.floor(minutes), MAX_MINUTES);
  if (whole <= 0) return null;
  return whole * 60_000;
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
