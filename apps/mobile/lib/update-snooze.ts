//Co-created by ai DeepSeek V4.1 Flash 1017

/** How long "Later" hides a voluntary update before it asks again. */
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

export interface SnoozeRecord {
  /** versionCode the user postponed. */
  code: number;
  /** Epoch ms when Later was tapped. */
  at: number;
}

/**
 * Read the stored "Later" marker. Anything unreadable means "not snoozed", so
 * a corrupt row can only cause one extra prompt, never hide an update.
 */
export function parseSnooze(raw: string | null): SnoozeRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.code !== "number" || typeof parsed.at !== "number") {
      return null;
    }
    if (!Number.isFinite(parsed.code) || !Number.isFinite(parsed.at)) {
      return null;
    }
    return { code: parsed.code, at: parsed.at };
  } catch {
    return null;
  }
}

/**
 * A voluntary update stays hidden only for the exact build that was postponed,
 * and only inside the snooze window. A newer build is offered immediately.
 */
export function isSnoozed(
  raw: string | null,
  code: number,
  now: number,
): boolean {
  const saved = parseSnooze(raw);
  if (!saved) return false;
  if (saved.code !== code) return false;
  return now - saved.at < SNOOZE_MS;
}

export function snoozeRecord(code: number, now: number): string {
  return JSON.stringify({ code, at: now } satisfies SnoozeRecord);
}
