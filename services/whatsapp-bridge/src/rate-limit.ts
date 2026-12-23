/**
 * Small in-memory sliding-window limiter for bridge calls that hit the
 * upstream network (contact lookups). Keeps a session from hammering WhatsApp
 * or Instagram with repeated directory/direct requests.
 */
export interface SlidingWindowRateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

export class SlidingWindowRateLimiter {
  private hits: number[] = [];
  private readonly now: () => number;

  constructor(private readonly options: SlidingWindowRateLimiterOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  /** Record one call when under the limit; false means the caller is limited. */
  tryAcquire(): boolean {
    const now = this.now();
    const cutoff = now - this.options.windowMs;
    while (this.hits.length > 0 && (this.hits[0] ?? 0) <= cutoff) {
      this.hits.shift();
    }
    if (this.hits.length >= this.options.limit) return false;
    this.hits.push(now);
    return true;
  }
}
