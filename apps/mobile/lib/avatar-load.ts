/**
 * Pure retry policy for avatar image loads.
 *
 * The server resolves WhatsApp sender photos on demand, so the first request
 * after opening a chat can transiently fail or time out while the bridge is
 * still fetching. A small bounded burst of quick retries recovers without
 * pinning the avatar to initials, while exhausted attempts fall back to the
 * longer-lived failure cache in `lib/avatars.ts`.
 */
export const AVATAR_MAX_ATTEMPTS = 3;
export const AVATAR_RETRY_DELAYS_MS = [1_000, 3_000] as const;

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
