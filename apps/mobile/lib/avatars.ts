import {
  clearAvatarLoadStates,
  invalidateAvatarLoadRetries,
} from "./avatar-load";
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

/** Server-side resized avatar variants accepted by the `?s=` parameter. */
export type AvatarVariantSize = 64 | 128 | 256;

/**
 * Pick the nearest server avatar variant for an avatar laid out at `size`
 * dp. Small sender avatars use 64px, directory/inbox 44-64dp avatars use
 * 128px, and larger headers use the 256px variant.
 */
export function avatarVariantSize(size: number): AvatarVariantSize {
  if (!Number.isFinite(size) || size <= 28) return 64;
  if (size <= 64) return 128;
  return 256;
}

/**
 * Query string for a chat/sender avatar URL. `v` busts the client cache for a
 * versioned group composite; `s` asks the server for a smaller resized copy.
 * The server ignores `v` and older servers ignore an unknown `s`.
 */
export function avatarQueryString(options: {
  version?: string | null;
  size?: number | null;
}): string {
  const parts: string[] = [];
  if (options.version) {
    parts.push(`v=${encodeURIComponent(options.version)}`);
  }
  if (typeof options.size === "number" && Number.isFinite(options.size)) {
    parts.push(`s=${avatarVariantSize(options.size)}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

const AVATAR_PATH =
  /^\/api\/v1\/chats\/[^/?#]+(?:\/senders\/[^/?#]+)?\/avatar(?:\?|$)/;

/** Whether a URL is one of this server's own avatar routes. */
export function isServerAvatarUri(uri: string, apiBaseUrl: string): boolean {
  const base = apiBaseUrl.replace(/\/+$/, "");
  return (
    base !== "" &&
    uri.startsWith(`${base}/`) &&
    AVATAR_PATH.test(uri.slice(base.length))
  );
}

/**
 * Full-quality variant of a list avatar, for the viewer only. The resize (`s`)
 * and retry (`r`) parameters belong to the thumbnail; the version stays, and
 * `size=full` keeps the two variants apart in every cache. Older servers ignore
 * it. Null for anything that is not an avatar route of this server.
 */
export function fullAvatarUri(uri: string, apiBaseUrl: string): string | null {
  if (!isServerAvatarUri(uri, apiBaseUrl)) return null;
  const [path = "", query = ""] = uri.split("?", 2);
  const kept = query
    .split("&")
    .filter((part) => part !== "" && !/^(?:s|r|size)=/.test(part));
  return `${path}?${[...kept, "size=full"].join("&")}`;
}

/** Canonical authenticated chat avatar route on this server. */
export function chatAvatarApiUri(
  apiBaseUrl: string,
  chatId: string,
  options: { version?: string | null; size?: number | null } = {},
): string {
  const base = apiBaseUrl.replace(/\/+$/, "");
  return `${base}/api/v1/chats/${encodeURIComponent(chatId)}/avatar${avatarQueryString(options)}`;
}

/** Canonical authenticated sender avatar route on this server. */
export function senderAvatarApiUri(
  apiBaseUrl: string,
  chatId: string,
  senderId: string,
  options: { size?: number | null } = {},
): string {
  const base = apiBaseUrl.replace(/\/+$/, "");
  return `${base}/api/v1/chats/${encodeURIComponent(chatId)}/senders/${encodeURIComponent(senderId)}/avatar${avatarQueryString({ size: options.size })}`;
}

function decodeHexUtf8(hex: string): string | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  let encoded = "";
  for (let index = 0; index < hex.length; index += 2) {
    encoded += `%${hex.slice(index, index + 2)}`;
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function notificationVersionQuery(query: string): string {
  const version = query
    .split("&")
    .find((part) => part.startsWith("v=") && part.length > 2);
  return version ? `?${version}` : "";
}

/**
 * Rewrite a push notification's session-free signed avatar URL
 * (`/api/v1/notify/avatar/...` or `/api/v1/notify/sender/...`) into the
 * canonical authenticated avatar route, keeping only the cache-busting `?v=`
 * token. Persisting a signed URL in the offline cache would keep its bearer
 * token around after it should have been scoped to one notification; the
 * canonical route is also what the avatar viewer and full-size variant expect.
 * Other URLs (bridge/CDN photos) pass through trimmed, and empty values become
 * null. `apiBaseUrl` overrides the URL origin when the app's server origin
 * differs from the public URL embedded in the push.
 */
export function canonicalAvatarUri(
  uri: string | null | undefined,
  apiBaseUrl?: string | null,
): string | null {
  if (typeof uri !== "string") return null;
  const trimmed = uri.trim();
  if (trimmed.length === 0) return null;
  const withoutHash = trimmed.split("#", 2)[0] ?? "";
  const queryIndex = withoutHash.indexOf("?");
  const pathWithOrigin =
    queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : "";
  const originMatch = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(pathWithOrigin);
  const origin = originMatch?.[1] ?? "";
  const path = originMatch?.[2] ?? pathWithOrigin;
  const base = (apiBaseUrl ?? "").trim().replace(/\/+$/, "") || origin;

  const chatMatch = /^\/api\/v1\/notify\/avatar\/[^/]+\/([^/]+)\/[^/]+$/.exec(
    path,
  );
  if (chatMatch) {
    const chatId = safeDecodeSegment(chatMatch[1]!);
    return `${base}/api/v1/chats/${encodeURIComponent(chatId)}/avatar${notificationVersionQuery(query)}`;
  }

  const senderMatch =
    /^\/api\/v1\/notify\/sender\/[^/]+\/([^/]+)\/([^/]+)\/[^/]+$/.exec(path);
  if (senderMatch) {
    const chatId = safeDecodeSegment(senderMatch[1]!);
    const senderId = decodeHexUtf8(senderMatch[2]!);
    if (!senderId) return trimmed;
    return `${base}/api/v1/chats/${encodeURIComponent(chatId)}/senders/${encodeURIComponent(senderId)}/avatar${notificationVersionQuery(query)}`;
  }

  return trimmed;
}

/** Use the first URL that loads; the last failure is reported when none does. */
export async function firstLoadable<T>(
  uris: readonly string[],
  load: (uri: string) => Promise<T>,
): Promise<T> {
  let failure: unknown = new Error("no url");
  for (const uri of uris) {
    try {
      return await load(uri);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/** Repeated failures back off exponentially up to this ceiling. */
export const AVATAR_FAILURE_MAX_TTL_MS = 30 * 60_000;
/** Upper bound on remembered failures; oldest entries are evicted first. */
export const AVATAR_FAILURE_LIMIT = 500;

/**
 * Bounded TTL memory of failed avatar fetches.
 *
 * A transient 404 (bridge not connected yet, server still showing its
 * `.none` marker, ...) must not pin an avatar to initials forever, but it
 * must also not retry on every remount. Each key is remembered for `ttlMs`,
 * doubled on every repeated failure up to `maxTtlMs`, so a photo that stays
 * absent is retried every 60 s, then 2 min, 4 min, ... instead of hammering
 * the bridge forever. The map is capped so a large group cannot grow it
 * without bound.
 */
export class AvatarFailureCache {
  private readonly entries = new Map<
    string,
    { at: number; failures: number }
  >();
  /**
   * Failure streaks survive TTL expiry (when the active entry is pruned) so a
   * retry that fails again escalates 60s -> 2min -> 4min ... instead of
   * resetting to 60s every cycle. Cleared by success/forget/account reset.
   */
  private readonly streaks = new Map<string, number>();

  constructor(
    private readonly ttlMs: number = AVATAR_FAILURE_TTL_MS,
    private readonly limit: number = AVATAR_FAILURE_LIMIT,
    private readonly maxTtlMs: number = AVATAR_FAILURE_MAX_TTL_MS,
  ) {}

  private trimStreaks(): void {
    const cap = Math.max(1, Math.floor(this.limit));
    while (this.streaks.size > cap) {
      const oldest = this.streaks.keys().next().value;
      if (oldest === undefined) break;
      this.streaks.delete(oldest);
    }
  }

  /** Remember that `key` just failed, refreshing its place in eviction order. */
  mark(key: string, now: number = Date.now()): void {
    const existing = this.entries.get(key);
    if (existing && now < existing.at + this.ttlFor(existing.failures)) {
      // Several mounted avatars may share one key (e.g. the same group sender
      // repeated in a message list) and report the same failure burst. Keep
      // the backoff level instead of escalating per duplicate, but refresh the
      // window to the latest report so the failure TTL never goes stale.
      this.entries.delete(key);
      this.entries.set(key, { at: now, failures: existing.failures });
      this.streaks.delete(key);
      this.streaks.set(key, existing.failures);
      this.trimStreaks();
      return;
    }
    const failures = (existing?.failures ?? this.streaks.get(key) ?? 0) + 1;
    this.entries.delete(key);
    this.entries.set(key, { at: now, failures });
    this.streaks.delete(key);
    this.streaks.set(key, failures);
    const cap = Math.max(1, Math.floor(this.limit));
    while (this.entries.size > cap) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.streaks.delete(oldest);
    }
    this.trimStreaks();
  }

  /** The current backoff for an entry: TTL doubled per repeat failure. */
  private ttlFor(failures: number): number {
    const exponent = Math.min(Math.max(0, failures - 1), 16);
    return Math.min(this.ttlMs * 2 ** exponent, Math.max(this.ttlMs, this.maxTtlMs));
  }

  /** True while the failure is still fresh. Expired entries are pruned. */
  isMissing(key: string, now: number = Date.now()): boolean {
    return this.retryAfter(key, now) > 0;
  }

  /** Milliseconds until `key` may be retried; 0 when it is not missing. */
  retryAfter(key: string, now: number = Date.now()): number {
    const entry = this.entries.get(key);
    if (entry === undefined) return 0;
    const remaining = entry.at + this.ttlFor(entry.failures) - now;
    if (remaining <= 0) {
      this.entries.delete(key);
      return 0;
    }
    return remaining;
  }

  /** A successful load makes the remembered failure obsolete. */
  forget(key: string): void {
    this.entries.delete(key);
    this.streaks.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.streaks.clear();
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

export function forgetAvatarFailure(key: string): void {
  failures.forget(key);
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
  const hadFailures = failures.size > 0;
  const hadRetries = invalidateAvatarLoadRetries() > 0;
  if (!hadFailures && !hadRetries) return;
  failures.clear();
  failureEpoch += 1;
  for (const listener of [...listeners]) listener();
}

/**
 * Wipe all avatar failure/backoff and load-tracker state on logout, account
 * switch or server change so one account's photo misses never suppress another
 * account's avatars and no retry state leaks across sessions.
 */
export function resetAvatarCaches(): void {
  const hadFailures = failures.size > 0;
  const hadLoads = clearAvatarLoadStates() > 0;
  failures.clear();
  if (!hadFailures && !hadLoads) return;
  failureEpoch += 1;
  for (const listener of [...listeners]) listener();
}

/**
 * Cache key for a group avatar that changes when the participant list does.
 * The server serves a composite JPEG for Instagram groups and invalidates its
 * copy on membership change; expo-image's disk cache needs a different URL to
 * refetch. Empty until participants are known (the plain URL stays). The
 * server ignores `v` except as a client cache key.
 */
export function chatAvatarVersion(
  chat: { kind?: string | null; avatar_url?: string | null } | null | undefined,
  participants:
    | readonly { id: string; name?: string | null }[]
    | null
    | undefined,
): string | null {
  if (!chat || chat.kind !== "group") return null;
  if (!participants || participants.length === 0) return null;
  const signature = participants
    .map((participant) => `${participant.id}\u0000${participant.name ?? ""}`)
    .sort()
    .join("\u0001");
  const seed = `${signature}\u0002${chat.avatar_url ?? ""}`;
  let hash = 2_166_136_261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Failure-cache key for a chat avatar. A versioned group avatar is a new URL
 * resource (membership/name/photo changed), so it gets its own failure key:
 * a failure on the old composite must not keep the new photo on initials.
 */
export function chatAvatarCacheKey(
  chatId: string,
  version?: string | null,
  size?: number | null,
): string {
  const base = `chat:${chatId}`;
  return avatarVariantKey(version ? `${base}:${version}` : base, size);
}

/**
 * Failure-cache key for a sender avatar, including the size variant so a
 * failed `?s=64` request does not suppress the `?s=128` one for the TTL.
 */
export function senderAvatarCacheKey(
  chatId: string,
  senderId: string,
  size?: number | null,
): string {
  return avatarVariantKey(`sender:${chatId}:${senderId}`, size);
}

/**
 * Append the server size variant to a failure/attempt key. Two rendered sizes
 * of the same avatar fetch different URLs (`?s=64` vs `?s=128`), so a failure
 * or retry counter must be tracked per variant.
 */
export function avatarVariantKey(
  baseKey: string,
  size?: number | null,
): string {
  if (typeof size !== "number" || !Number.isFinite(size)) return baseKey;
  return `${baseKey}:s=${avatarVariantSize(size)}`;
}

