/**
 * One tab at a time sends the outbox.
 *
 * All tabs of a user share one queue, so only the holder of this lock may
 * upload or send. The others wait in line: when the holder is done, closed or
 * crashed, the next one takes over and finds in storage whatever is left.
 */

export type AcquireOutbox = (userId: string) => Promise<() => void>;

export interface OutboxSession {
  /**
   * The lock was just taken: entries still marked as sending were left behind
   * by a tab that is gone. Whoever recovers them clears this.
   */
  fresh: boolean;
}

interface Held {
  users: number;
  session: OutboxSession;
  acquired: boolean;
  release: Promise<() => void>;
}

/** Re-entrant within a tab: uploads run beside the sending loop. */
export class OutboxLock {
  private readonly held = new Map<string, Held>();

  constructor(private readonly acquire: AcquireOutbox) {}

  /** Whether this tab is the one sending right now. */
  holds(userId: string): boolean {
    return this.held.get(userId)?.acquired ?? false;
  }

  async run<T>(
    userId: string,
    task: (session: OutboxSession) => Promise<T>,
  ): Promise<T> {
    let held = this.held.get(userId);
    if (!held) {
      held = {
        users: 0,
        session: { fresh: true },
        acquired: false,
        release: this.acquire(userId),
      };
      this.held.set(userId, held);
    }
    held.users += 1;
    try {
      await held.release;
      held.acquired = true;
      return await task(held.session);
    } finally {
      held.users -= 1;
      if (held.users === 0) {
        this.held.delete(userId);
        void held.release.then((release) => release()).catch(() => undefined);
      }
    }
  }
}

const LOCK_PREFIX = "ppipac.outbox.lock.v1.";
/** Pending `/auth/unlock` confirmation shares the same tab-lock machinery. */
export const SERVER_CHECK_LOCK_PREFIX = "ppipac.serverCheck.lock.v1.";
/** Cache writes/merges are serialized per user across tabs. */
export const CHAT_CACHE_LOCK_PREFIX = "ppipac.chatCache.lock.v1.";

type Locks = Pick<LockManager, "request">;

export function webLockAcquire(
  locks: Locks,
  prefix: string = LOCK_PREFIX,
): AcquireOutbox {
  return (userId) =>
    new Promise((resolve, reject) => {
      locks
        .request(
          `${prefix}${userId}`,
          () => new Promise<void>((release) => resolve(release)),
        )
        .catch(reject);
    });
}

export interface LeaseHost {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Unique per tab. */
  tabId: string;
  /** Called when the page goes away; returns how to stop listening. */
  onLeave: (listener: () => void) => () => void;
  /** Storage key namespace; defaults to the outbox lock prefix. */
  prefix?: string;
}

/** Longer than the once-a-minute timers of a hidden tab. */
const LEASE_MS = 90_000;
const RENEW_MS = 10_000;
/** Time for two tabs that wrote at once to see who came last. */
const SETTLE_MS = 60;
const POLL_MS = 500;

/**
 * For browsers without Web Locks and for plain-http instances, where the API
 * is not offered: a lease in localStorage. It is not airtight, but the server
 * ignores a repeated client id, so an overlap can only cost a second upload.
 */
export function leaseAcquire(host: LeaseHost): AcquireOutbox {
  return async (userId) => {
    const key = `${host.prefix ?? LOCK_PREFIX}${userId}`;
    const read = (): { tab: string; until: number } | null => {
      try {
        const value: unknown = JSON.parse(host.storage.getItem(key) ?? "null");
        if (!value || typeof value !== "object") return null;
        const { tab, until } = value as Record<string, unknown>;
        return typeof tab === "string" && typeof until === "number"
          ? { tab, until }
          : null;
      } catch {
        return null;
      }
    };
    const write = (): boolean => {
      try {
        host.storage.setItem(
          key,
          JSON.stringify({ tab: host.tabId, until: host.now() + LEASE_MS }),
        );
        return true;
      } catch {
        return false;
      }
    };

    for (;;) {
      const current = read();
      const now = host.now();
      const free =
        !current ||
        current.tab === host.tabId ||
        current.until <= now ||
        // The clock was set back; nobody leases for longer than this.
        current.until > now + LEASE_MS;
      if (free) {
        // Storage that cannot be written is not shared with other tabs either.
        if (!write()) return () => undefined;
        await host.sleep(SETTLE_MS);
        if (read()?.tab === host.tabId) break;
      }
      await host.sleep(POLL_MS);
    }

    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      stopListening();
      if (read()?.tab !== host.tabId) return;
      try {
        host.storage.removeItem(key);
      } catch {
        // It expires by itself.
      }
    };
    const stopListening = host.onLeave(release);
    void (async () => {
      while (active) {
        await host.sleep(RENEW_MS);
        if (!active) break;
        // After a long sleep the lease may have passed to another tab.
        if (read()?.tab === host.tabId) write();
        else active = false;
      }
    })();
    return release;
  };
}

/** Prefer Web Locks; use the lease when they are missing or refused. */
export function acquireWithFallback(
  preferred: AcquireOutbox | null,
  fallback: AcquireOutbox,
): AcquireOutbox {
  return async (userId) => {
    if (preferred) {
      try {
        return await preferred(userId);
      } catch {
        // For example an opaque origin.
      }
    }
    return fallback(userId);
  };
}

function browserAcquire(prefix: string = LOCK_PREFIX): AcquireOutbox {
  let acquire: AcquireOutbox | null = null;
  return (userId) => {
    if (!acquire) {
      if (typeof window === "undefined") return Promise.resolve(() => undefined);
      let storage: LeaseHost["storage"];
      try {
        storage = window.localStorage;
      } catch {
        // Blocked storage: this tab's queue lives in its own memory.
        return Promise.resolve(() => undefined);
      }
      acquire = acquireWithFallback(
        typeof navigator !== "undefined" && navigator.locks
          ? webLockAcquire(navigator.locks, prefix)
          : null,
        leaseAcquire({
          storage,
          prefix,
          now: Date.now,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          tabId: `${Date.now()}-${Math.random()}`,
          onLeave: (listener) => {
            window.addEventListener("pagehide", listener);
            return () => window.removeEventListener("pagehide", listener);
          },
        }),
      );
    }
    return acquire(userId);
  };
}

/** One tab at a time for a named per-user task. */
export function createTabLock(prefix: string = LOCK_PREFIX): OutboxLock {
  return new OutboxLock(browserAcquire(prefix));
}

export const outboxLock = createTabLock(LOCK_PREFIX);
/** Only one tab confirms a locally-opened vault with the server at a time. */
export const serverCheckLock = createTabLock(SERVER_CHECK_LOCK_PREFIX);
/** Serializes cache writes/merges across tabs of the same user. */
export const chatCacheLock = createTabLock(CHAT_CACHE_LOCK_PREFIX);
