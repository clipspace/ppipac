/**
 * Pure retry policy and module-level retry coordination for avatar loads.
 *
 * The server resolves WhatsApp sender photos on demand, so the first request
 * after opening a chat can transiently fail or time out while the bridge is
 * still fetching. A small bounded burst of quick retries recovers without
 * pinning the avatar to initials, while exhausted attempts fall back to the
 * longer-lived failure cache in `lib/avatars.ts`.
 *
 * The tracker lives at module level so unmounting a row during backoff (list
 * scroll, chat reopen) neither restarts the burst nor loses track of how many
 * attempts were already spent for that avatar.
 */
export const AVATAR_MAX_ATTEMPTS = 3;
export const AVATAR_RETRY_DELAYS_MS = [1_000, 3_000] as const;
/** Upper bound on remembered per-avatar load states; oldest are evicted. */
export const AVATAR_LOAD_STATE_LIMIT = 500;

/**
 * Delay before retrying after `failedAttempt` (0-based) failed, or `null`
 * once the bounded attempt budget is exhausted.
 */
export function avatarRetryDelayMs(failedAttempt: number): number | null {
  if (!Number.isFinite(failedAttempt) || failedAttempt < 0) return null;
  const index = Math.floor(failedAttempt);
  if (index >= AVATAR_MAX_ATTEMPTS - 1) return null;
  return AVATAR_RETRY_DELAYS_MS[index] ?? null;
}

/** True when `failedAttempt` was the last attempt in this retry cycle. */
export function isFinalAvatarAttempt(failedAttempt: number): boolean {
  return avatarRetryDelayMs(failedAttempt) === null;
}

/**
 * Build the URL for a load attempt. The first attempt leaves the URI intact;
 * retries append a dedicated `r=N` cache-buster so a native image cache holding
 * the failed response cannot answer instead, without colliding with the group
 * `v=version` or size `s=` query parameters.
 */
export function avatarLoadUri(uri: string, attempt: number): string {
  const value = Number.isFinite(attempt) ? Math.floor(attempt) : 0;
  if (value <= 0) return uri;
  const separator = uri.includes("?") ? "&" : "?";
  return `${uri}${separator}r=${value}`;
}

export type AvatarLoadAction = "load" | "wait" | "exhausted";

export interface AvatarLoadPlan {
  action: AvatarLoadAction;
  /** Cache-busting attempt number to use for the next/current load. */
  attempt: number;
  /** Milliseconds to wait before asking the tracker again. */
  waitMs: number;
}

export interface AvatarBeginResult extends AvatarLoadPlan {
  /** True when this call started the attempt; false when joining one. */
  leader: boolean;
}

export interface AvatarFailureOutcome {
  /** True for a stale error from an attempt already superseded/reset. */
  ignored: boolean;
  /** True when another avatar already reported this same attempt burst. */
  duplicate: boolean;
  /** True when the bounded quick-attempt budget is now exhausted. */
  final: boolean;
  /** Delay before the next quick attempt, 0 when final/ignored. */
  retryInMs: number;
  /** Cache-busting attempt number reserved for the next load. */
  nextAttempt: number;
}

export interface AvatarLoadState {
  /** Quick attempts failed in the current cycle (0..AVATAR_MAX_ATTEMPTS). */
  failures: number;
  /** Cache-buster reserved for the next new attempt. */
  nextAttempt: number;
  /** Attempt currently loading/reused, or null while waiting/resting. */
  inFlight: number | null;
  /** Timestamp when the next quick retry may run, 0 when ready. */
  nextRetryAt: number;
  /** Attempt number of the most recent recorded failure. */
  lastFailedAttempt: number | null;
  /** Timestamp of the latest failure report (including duplicates). */
  lastFailureAt: number;
}

interface Entry {
  failures: number;
  nextAttempt: number;
  inFlight: number | null;
  nextRetryAt: number;
  lastFailedAttempt: number | null;
  lastFailureAt: number;
}

function freshEntry(): Entry {
  return {
    failures: 0,
    nextAttempt: 0,
    inFlight: null,
    nextRetryAt: 0,
    lastFailedAttempt: null,
    lastFailureAt: 0,
  };
}

/**
 * Pure, synchronous per-avatar load state. Components call `begin` before
 * showing an image and report `recordFailure`/`recordSuccess`; timestamps are
 * injected so tests stay deterministic.
 */
export class AvatarLoadTracker {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly limit: number = AVATAR_LOAD_STATE_LIMIT) {}

  private trim(): void {
    const cap = Math.max(1, Math.floor(this.limit));
    while (this.entries.size > cap) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  private touch(key: string, entry: Entry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.trim();
  }

  /** What a newly rendered/mounted avatar should show, without mutating state. */
  peek(key: string, now: number = Date.now()): AvatarLoadPlan {
    const entry = this.entries.get(key);
    if (!entry) return { action: "load", attempt: 0, waitMs: 0 };
    if (entry.inFlight !== null) {
      return { action: "load", attempt: entry.inFlight, waitMs: 0 };
    }
    if (entry.failures >= AVATAR_MAX_ATTEMPTS) {
      return { action: "exhausted", attempt: entry.nextAttempt, waitMs: 0 };
    }
    if (entry.nextRetryAt > now) {
      return {
        action: "wait",
        attempt: entry.nextAttempt,
        waitMs: entry.nextRetryAt - now,
      };
    }
    return { action: "load", attempt: entry.nextAttempt, waitMs: 0 };
  }

  /**
   * Advance/join the attempt for `key`. While another avatar has the same URL
   * in flight this returns the same attempt without spending another try;
   * while a backoff window is active it returns `wait` with the remaining time.
   */
  begin(key: string, now: number = Date.now()): AvatarBeginResult {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = freshEntry();
      this.entries.set(key, entry);
      this.trim();
    }
    if (entry.inFlight !== null) {
      return {
        action: "load",
        attempt: entry.inFlight,
        waitMs: 0,
        leader: false,
      };
    }
    if (entry.failures >= AVATAR_MAX_ATTEMPTS) {
      return {
        action: "exhausted",
        attempt: entry.nextAttempt,
        waitMs: 0,
        leader: false,
      };
    }
    if (entry.nextRetryAt > now) {
      return {
        action: "wait",
        attempt: entry.nextAttempt,
        waitMs: entry.nextRetryAt - now,
        leader: false,
      };
    }
    const attempt = entry.nextAttempt;
    entry.nextAttempt = attempt + 1;
    entry.inFlight = attempt;
    entry.nextRetryAt = 0;
    return { action: "load", attempt, waitMs: 0, leader: true };
  }

  /**
   * Record an image error for `attempt`. A duplicate report for the same
   * attempt burst is coalesced (no extra attempt spent) but refreshes the
   * failure timestamp and retry window to the latest report. Stale errors from
   * superseded attempts are ignored.
   */
  recordFailure(
    key: string,
    attempt: number,
    now: number = Date.now(),
  ): AvatarFailureOutcome {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = freshEntry();
      entry.inFlight = attempt;
      entry.nextAttempt = Math.max(0, Math.floor(attempt)) + 1;
      this.entries.set(key, entry);
      this.trim();
    }
    const isCurrent = entry.inFlight === attempt;
    const isDuplicate =
      !isCurrent && entry.inFlight === null && entry.lastFailedAttempt === attempt;
    if (!isCurrent && !isDuplicate) {
      return {
        ignored: true,
        duplicate: false,
        final: entry.failures >= AVATAR_MAX_ATTEMPTS,
        retryInMs: 0,
        nextAttempt: entry.nextAttempt,
      };
    }
    if (isCurrent) {
      entry.inFlight = null;
      entry.failures += 1;
      entry.lastFailedAttempt = attempt;
    }
    entry.lastFailureAt = now;
    const delay = avatarRetryDelayMs(entry.failures - 1);
    if (delay === null) {
      entry.nextRetryAt = 0;
      return {
        ignored: false,
        duplicate: isDuplicate,
        final: true,
        retryInMs: 0,
        nextAttempt: entry.nextAttempt,
      };
    }
    entry.nextRetryAt = now + delay;
    return {
      ignored: false,
      duplicate: isDuplicate,
      final: false,
      retryInMs: delay,
      nextAttempt: entry.nextAttempt,
    };
  }

  /**
   * A load succeeded: clear failures/backoff for the next cycle, while keeping
   * the successful attempt URL so remounts reuse the cached image instead of
   * falling back to the failed base URL, and keeping the next cache-buster
   * monotonic in case a later load fails.
   */
  recordSuccess(key: string, attempt?: number): void {
    const existing = this.entries.get(key);
    if (
      existing &&
      attempt !== undefined &&
      existing.inFlight !== null &&
      existing.inFlight !== attempt
    ) {
      // A late success from a superseded attempt must not reset the attempt
      // that is currently loading.
      return;
    }
    const raw = attempt ?? existing?.inFlight ?? existing?.lastFailedAttempt;
    if (raw === undefined || raw === null || !Number.isFinite(raw)) {
      this.entries.delete(key);
      return;
    }
    const completed = Math.max(0, Math.floor(raw));
    const entry = freshEntry();
    entry.inFlight = completed;
    entry.nextAttempt = completed + 1;
    this.touch(key, entry);
  }

  /**
   * Start a fresh quick-retry cycle after the long failure TTL expired (or on
   * explicit invalidation), preserving the cache-busting attempt counter.
   */
  resetCycle(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.failures = 0;
    entry.inFlight = null;
    entry.nextRetryAt = 0;
    entry.lastFailedAttempt = null;
    entry.lastFailureAt = 0;
    return true;
  }

  /**
   * Foreground/realtime invalidation: reset failure/backoff state for every
   * entry while preserving healthy in-flight/successful attempt tokens. Waiting
   * and exhausted entries become ready to make one cache-busted retry.
   */
  invalidateRetries(): number {
    let changed = 0;
    for (const entry of this.entries.values()) {
      const dirty =
        entry.failures > 0 ||
        entry.nextRetryAt > 0 ||
        entry.lastFailedAttempt !== null;
      if (!dirty) continue;
      entry.failures = 0;
      entry.nextRetryAt = 0;
      entry.lastFailedAttempt = null;
      entry.lastFailureAt = 0;
      changed += 1;
    }
    return changed;
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  clear(): number {
    const count = this.entries.size;
    this.entries.clear();
    return count;
  }

  /** Read-only copy of one entry, for diagnostics and tests. */
  state(key: string): AvatarLoadState | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    return {
      failures: entry.failures,
      nextAttempt: entry.nextAttempt,
      inFlight: entry.inFlight,
      nextRetryAt: entry.nextRetryAt,
      lastFailedAttempt: entry.lastFailedAttempt,
      lastFailureAt: entry.lastFailureAt,
    };
  }

  get size(): number {
    return this.entries.size;
  }
}

const avatarLoads = new AvatarLoadTracker();

export function peekAvatarLoad(
  key: string,
  now: number = Date.now(),
): AvatarLoadPlan {
  return avatarLoads.peek(key, now);
}

export function beginAvatarLoad(
  key: string,
  now: number = Date.now(),
): AvatarBeginResult {
  return avatarLoads.begin(key, now);
}

export function recordAvatarFailure(
  key: string,
  attempt: number,
  now: number = Date.now(),
): AvatarFailureOutcome {
  return avatarLoads.recordFailure(key, attempt, now);
}

export function recordAvatarSuccess(key: string, attempt?: number): void {
  avatarLoads.recordSuccess(key, attempt);
}

export function resetAvatarLoadCycle(key: string): boolean {
  return avatarLoads.resetCycle(key);
}

export function resetAvatarLoad(key: string): void {
  avatarLoads.reset(key);
}

export function invalidateAvatarLoadRetries(): number {
  return avatarLoads.invalidateRetries();
}

export function clearAvatarLoadStates(): number {
  return avatarLoads.clear();
}
