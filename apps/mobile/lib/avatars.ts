import type { ChatSource } from "./types";

/**
 * Sources whose bridge delivers chat and participant profile photos.
 * WhatsApp fetches them on demand; Instagram carries them in every inbox
 * payload. Everything else falls back to coloured initials.
 */
export function sourceHasProfilePhotos(
  source: ChatSource | null | undefined,
): boolean {
  return source === "whatsapp" || source === "instagram";
}

/**
 * Whether a sender id can address `/chats/{id}/senders/{sender}/avatar`.
 * WhatsApp uses JIDs (`...@s.whatsapp.net`, `...@lid`); Instagram uses numeric
 * user pks. Local UUIDs and usernames stay initials.
 */
export function canFetchSenderAvatar(
  senderId: string,
  enabled = true,
): boolean {
  if (!enabled) return false;
  const id = senderId.trim();
  return id.includes("@") || /^\d+$/.test(id);
}

/** How long a failed avatar request is remembered before trying again. */
export const AVATAR_FAILURE_TTL_MS = 60_000;
/** Upper bound on remembered failures; oldest entries are evicted first. */
export const AVATAR_FAILURE_LIMIT = 500;

/**
 * Bounded TTL memory of failed avatar fetches.
 *
 * A transient 404 (bridge not connected yet, server still showing its
 * `.none` marker, ...) must not pin an avatar to initials forever, but it
 * must also not retry on every remount. Each key is remembered for `ttlMs`
 * and the map is capped so a large group cannot grow it without bound.
 */
export class AvatarFailureCache {
  private readonly entries = new Map<string, number>();

  constructor(
    private readonly ttlMs: number = AVATAR_FAILURE_TTL_MS,
    private readonly limit: number = AVATAR_FAILURE_LIMIT,
  ) {}

  /** Remember that `key` just failed, refreshing its place in eviction order. */
  mark(key: string, now: number = Date.now()): void {
    this.entries.delete(key);
    this.entries.set(key, now);
    const cap = Math.max(1, Math.floor(this.limit));
    while (this.entries.size > cap) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  /** True while the failure is still fresh. Expired entries are pruned. */
  isMissing(key: string, now: number = Date.now()): boolean {
    return this.retryAfter(key, now) > 0;
  }

  /** Milliseconds until `key` may be retried; 0 when it is not missing. */
  retryAfter(key: string, now: number = Date.now()): number {
    const at = this.entries.get(key);
    if (at === undefined) return 0;
    const remaining = at + this.ttlMs - now;
    if (remaining <= 0) {
      this.entries.delete(key);
      return 0;
    }
    return remaining;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

const failures = new AvatarFailureCache();
const listeners = new Set<() => void>();
let failureEpoch = 0;

export function markAvatarFailure(key: string, now: number = Date.now()): void {
  failures.mark(key, now);
}

export function avatarFailureRetryAfter(
  key: string,
  now: number = Date.now(),
): number {
  return failures.retryAfter(key, now);
}

export function isAvatarMissing(
  key: string,
  now: number = Date.now(),
): boolean {
  return failures.isMissing(key, now);
}

export function avatarFailureEpoch(): number {
  return failureEpoch;
}

/** Subscribe to retry invalidations (foreground, realtime ready, account update). */
export function subscribeAvatarFailures(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Forget every remembered failure and wake mounted avatars so they retry.
 * Called on app foreground, realtime ready/reconnect and `account.updated`,
 * so a photo that appeared after a transient 404 loads without a restart.
 */
export function clearAvatarFailures(): void {
  if (failures.size === 0) return;
  failures.clear();
  failureEpoch += 1;
  for (const listener of [...listeners]) listener();
}

/**
 * Only a retried avatar gets a cache-busting query parameter: the first
 * request keeps the plain URL, while a retry after a failed image adds `v=N`
 * so a native image cache holding the old failure does not answer instead.
 */
export function avatarRetryUri(uri: string, attempt: number): string {
  if (!Number.isFinite(attempt) || attempt <= 0) return uri;
  const separator = uri.includes("?") ? "&" : "?";
  return `${uri}${separator}v=${Math.floor(attempt)}`;
}
