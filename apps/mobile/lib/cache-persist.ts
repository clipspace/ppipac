/**
 * Trailing-debounced persistence with a max wait.
 *
 * The query cache becomes dirty on every write, but serialising and storing
 * the whole cache on each burst event freezes the JS thread. This scheduler
 * collapses changes into one trailing write after `delayMs`, while `maxWaitMs`
 * guarantees a long stream of events still persists periodically instead of
 * being postponed forever. Backgrounding flushes any pending write at once.
 */

export interface CachePersistSchedulerOptions {
  /** Quiet period after the last schedule call before persisting. */
  delayMs?: number;
  /** Maximum time a dirty cache may wait from its first change. */
  maxWaitMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

export class CachePersistScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private firstDirtyAt = 0;
  private readonly delayMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;

  constructor(
    private readonly persist: () => void,
    options: CachePersistSchedulerOptions = {},
  ) {
    this.delayMs = Math.max(0, options.delayMs ?? 1_000);
    this.maxWaitMs = Math.max(this.delayMs, options.maxWaitMs ?? 5_000);
    this.now = options.now ?? Date.now;
  }

  /** Mark the cache dirty and (re)arm the trailing write. */
  schedule(delayMs: number = this.delayMs): void {
    const now = this.now();
    if (!this.dirty) {
      this.dirty = true;
      this.firstDirtyAt = now;
    }
    const trailing = Math.max(0, delayMs);
    const untilMax = Math.max(0, this.firstDirtyAt + this.maxWaitMs - now);
    const wait = Math.min(trailing, untilMax);
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.run();
    }, wait);
  }

  /** Write immediately if anything changed since the last write. */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.run();
  }

  /** Drop any pending write without persisting (e.g. sign-out). */
  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.dirty = false;
    this.firstDirtyAt = 0;
  }

  /** True while changes are waiting for a write. */
  get pending(): boolean {
    return this.dirty;
  }

  private run(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.firstDirtyAt = 0;
    this.persist();
  }
}
