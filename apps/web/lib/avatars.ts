import type { ChatSource } from "@/lib/beta";

/**
 * Sources whose bridge delivers chat and participant profile photos.
 * WhatsApp fetches them on demand; Instagram carries them in every inbox
 * payload. Everything else falls back to initials.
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

/** API-relative path for a chat's cached profile photo. */
export function chatAvatarPath(chatId: string): string {
  return `/chats/${encodeURIComponent(chatId)}/avatar`;
}

/** API-relative path for one sender's cached profile photo in a chat. */
export function senderAvatarPath(chatId: string, senderId: string): string {
  return `/chats/${encodeURIComponent(chatId)}/senders/${encodeURIComponent(senderId)}/avatar`;
}

/**
 * Only a retried avatar gets a cache-busting query parameter: the first
 * request keeps the plain URL, while a retry after a failed image adds `v=N`
 * so a browser cache holding the old failure does not answer instead.
 */
export function avatarRetryUrl(url: string, attempt: number): string {
  if (!Number.isFinite(attempt) || attempt <= 0) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}v=${Math.floor(attempt)}`;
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

  /** A successful load makes the remembered failure obsolete. */
  forget(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

const avatarFailures = new AvatarFailureCache();

export function markAvatarFailure(key: string, now: number = Date.now()): void {
  avatarFailures.mark(key, now);
}

export function avatarFailureRetryAfter(
  key: string,
  now: number = Date.now(),
): number {
  return avatarFailures.retryAfter(key, now);
}

export function isAvatarMissing(
  key: string,
  now: number = Date.now(),
): boolean {
  return avatarFailures.isMissing(key, now);
}

export function forgetAvatarFailure(key: string): void {
  avatarFailures.forget(key);
}

export function clearAvatarFailures(): void {
  avatarFailures.clear();
}

/** How long a successfully fetched object URL is kept in memory. */
export const AVATAR_URL_TTL_MS = 5 * 60 * 1000;
/** Upper bound on cached object URLs; unreferenced entries go first. */
export const AVATAR_URL_LIMIT = 200;
/** Upper bound on simultaneous avatar downloads. */
export const AVATAR_MAX_CONCURRENT = 4;

export interface AvatarUrlHandle {
  url: string;
  /**
   * Give up this component's reference. The URL stays cached for its TTL so a
   * quick remount (scroll back, reopen a chat) does not refetch; it is revoked
   * on expiry, eviction or {@link AvatarUrlCache.clear}.
   */
  release: () => void;
}

export interface AvatarUrlCacheOptions {
  ttlMs?: number;
  maxConcurrent?: number;
  maxEntries?: number;
  createUrl?: (blob: Blob) => string;
  revokeUrl?: (url: string) => void;
  now?: () => number;
}

interface AvatarCacheEntry {
  key: string;
  url: string;
  expiresAt: number;
  refs: number;
}

interface InFlightLoad {
  promise: Promise<AvatarCacheEntry>;
  controller: AbortController;
  consumers: number;
}

function abortError(): DOMException {
  return new DOMException("Avatar load aborted", "AbortError");
}

/**
 * Authenticated avatars are fetched as blobs and shown through object URLs,
 * so the bearer token never appears in an `<img src>` URL. This cache keeps
 * one object URL per path across rerenders, deduplicates concurrent loads
 * (list row + header), caps parallel network requests and cached entries, and
 * revokes a URL once it expires and nobody references it any more.
 */
export class AvatarUrlCache {
  private readonly entries = new Map<string, AvatarCacheEntry>();
  private readonly inFlight = new Map<string, InFlightLoad>();
  private readonly queue: Array<() => void> = [];
  private readonly ttlMs: number;
  private readonly maxConcurrent: number;
  private readonly maxEntries: number;
  private readonly createUrl: (blob: Blob) => string;
  private readonly revokeUrl: (url: string) => void;
  private readonly now: () => number;
  private active = 0;

  constructor(options: AvatarUrlCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? AVATAR_URL_TTL_MS;
    this.maxConcurrent = Math.max(
      1,
      Math.floor(options.maxConcurrent ?? AVATAR_MAX_CONCURRENT),
    );
    this.maxEntries = Math.max(
      1,
      Math.floor(options.maxEntries ?? AVATAR_URL_LIMIT),
    );
    this.createUrl =
      options.createUrl ?? ((blob) => URL.createObjectURL(blob));
    this.revokeUrl =
      options.revokeUrl ?? ((url) => URL.revokeObjectURL(url));
    this.now = options.now ?? (() => Date.now());
  }

  private schedule<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        if (signal.aborted) {
          reject(abortError());
          // The slot that woke this task is free again; let the next one in.
          this.queue.shift()?.();
          return;
        }
        this.active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            this.active -= 1;
            this.queue.shift()?.();
          });
      };
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      if (this.active < this.maxConcurrent) start();
      else this.queue.push(start);
    });
  }

  private validEntry(key: string, now: number): AvatarCacheEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt > now) return entry;
    this.entries.delete(key);
    // A mounted avatar may still show it; its release revokes the URL.
    if (entry.refs === 0) this.revokeUrl(entry.url);
    return null;
  }

  private evict(): void {
    if (this.entries.size <= this.maxEntries) return;
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.maxEntries) break;
      if (entry.refs > 0) continue;
      this.entries.delete(key);
      this.revokeUrl(entry.url);
    }
  }

  private startLoad(
    key: string,
    loader: (signal: AbortSignal) => Promise<Blob>,
  ): InFlightLoad {
    const controller = new AbortController();
    const promise = this.schedule(
      () => loader(controller.signal),
      controller.signal,
    )
      .then((blob) => {
        const entry: AvatarCacheEntry = {
          key,
          url: this.createUrl(blob),
          expiresAt: this.now() + this.ttlMs,
          refs: 0,
        };
        this.entries.set(key, entry);
        this.evict();
        return entry;
      })
      .finally(() => {
        const current = this.inFlight.get(key);
        if (current?.controller === controller) this.inFlight.delete(key);
      });
    const record: InFlightLoad = { promise, controller, consumers: 0 };
    this.inFlight.set(key, record);
    return record;
  }

  /**
   * Join a shared load. The per-consumer `signal` cancels only this consumer;
   * the underlying request is aborted once nobody is waiting for it.
   */
  private join(
    record: InFlightLoad,
    signal?: AbortSignal,
  ): Promise<AvatarCacheEntry> {
    if (signal?.aborted) {
      if (record.consumers <= 0) record.controller.abort();
      return Promise.reject(abortError());
    }
    record.consumers += 1;
    return new Promise<AvatarCacheEntry>((resolve, reject) => {
      let finished = false;
      const finish = () => {
        if (finished) return false;
        finished = true;
        signal?.removeEventListener("abort", onAbort);
        record.consumers -= 1;
        return true;
      };
      const onAbort = () => {
        if (!finish()) return;
        if (record.consumers <= 0) record.controller.abort();
        reject(abortError());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      record.promise.then(
        (entry) => {
          if (finish()) resolve(entry);
        },
        (error) => {
          if (finish()) reject(error);
        },
      );
    });
  }

  private handle(entry: AvatarCacheEntry): AvatarUrlHandle {
    let released = false;
    return {
      url: entry.url,
      release: () => {
        if (released) return;
        released = true;
        entry.refs = Math.max(0, entry.refs - 1);
        if (entry.refs > 0) return;
        if (this.entries.get(entry.key) !== entry) {
          // Evicted or invalidated while mounted; nobody can find it again.
          this.revokeUrl(entry.url);
          return;
        }
        if (entry.expiresAt <= this.now()) {
          this.entries.delete(entry.key);
          this.revokeUrl(entry.url);
        }
      },
    };
  }

  /**
   * Retain the object URL for `key`, loading it on first use. The returned
   * handle must be released when the component unmounts, leaves the viewport
   * or changes avatar.
   */
  acquire(
    key: string,
    loader: (signal: AbortSignal) => Promise<Blob>,
    signal?: AbortSignal,
  ): Promise<AvatarUrlHandle> {
    if (signal?.aborted) return Promise.reject(abortError());
    const existing = this.validEntry(key, this.now());
    if (existing) {
      existing.refs += 1;
      return Promise.resolve(this.handle(existing));
    }
    const record = this.inFlight.get(key) ?? this.startLoad(key, loader);
    return this.join(record, signal).then((entry) => {
      // A burst of new entries can evict this one before the microtask runs.
      if (this.entries.get(entry.key) !== entry && entry.refs === 0) {
        return this.acquire(key, loader, signal);
      }
      entry.refs += 1;
      return this.handle(entry);
    });
  }

  /** Drop the cached URL for `key`; mounted holders keep it until release. */
  invalidate(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (entry.refs === 0) this.revokeUrl(entry.url);
  }

  /**
   * Drop every cached URL. Referenced entries are marked expired so their
   * final release revokes them; unreferenced ones are revoked right away.
   */
  clear(): void {
    for (const [key, entry] of [...this.entries]) {
      if (entry.refs === 0) {
        this.entries.delete(key);
        this.revokeUrl(entry.url);
      } else {
        entry.expiresAt = 0;
      }
    }
  }

  get size(): number {
    return this.entries.size;
  }

  get pending(): number {
    return this.inFlight.size;
  }
}

export const avatarUrlCache = new AvatarUrlCache();
