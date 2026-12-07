/**
 * Load-once memoisation for async values.
 *
 * The naive version of this (a boolean flag set before the first `await`)
 * has a nasty race: a second caller sees the flag and returns the still-empty
 * value. That is exactly how the app used to forget its server address — the
 * update gate read it first, then the auth restore got `null` and showed the
 * setup screen on every cold start.
 *
 * Concurrent callers share one in-flight promise; a failed load is forgotten
 * so a later retry can succeed.
 */
export interface CachedAsync<T> {
  get: () => Promise<T>;
  /** Overwrite the cached value without another load. */
  set: (value: T) => void;
  /** Forget the cached value and the in-flight promise. */
  reset: () => void;
  /** The value if the first load already settled, otherwise undefined. */
  peek: () => T | undefined;
}

export function createCachedAsync<T>(load: () => Promise<T>): CachedAsync<T> {
  let settled = false;
  let value: T;
  let pending: Promise<T> | null = null;

  function get(): Promise<T> {
    if (settled) return Promise.resolve(value);
    if (!pending) {
      pending = load().then(
        (result) => {
          value = result;
          settled = true;
          pending = null;
          return result;
        },
        (error: unknown) => {
          pending = null;
          throw error;
        },
      );
    }
    return pending;
  }

  return {
    get,
    set: (next: T) => {
      value = next;
      settled = true;
      pending = null;
    },
    reset: () => {
      settled = false;
      pending = null;
      value = undefined as T;
    },
    peek: () => (settled ? value : undefined),
  };
}
