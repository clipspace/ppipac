import { RateLimitedError } from "../errors.js";

export interface SendQueueOptions {
  minIntervalMs: number;
  maxQueue: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/**
 * Per-account FIFO send serialization with a minimum gap between send starts
 * and a bounded wait queue. Snapchat Web's native send path is rate-sensitive;
 * flooding it risks temporary blocks, so callers get a structured 429 instead
 * of an unbounded backlog.
 */
export class SendQueue {
  private readonly minIntervalMs: number;
  private readonly maxQueue: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  private lastStart = 0;

  constructor(options: SendQueueOptions) {
    this.minIntervalMs = Math.max(0, options.minIntervalMs);
    this.maxQueue = Math.max(1, options.maxQueue);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
  }

  get pending(): number {
    return this.waiting;
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (this.waiting >= this.maxQueue) {
      return Promise.reject(
        new RateLimitedError("Snapchat send queue is full; try again shortly"),
      );
    }
    this.waiting += 1;
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return (async () => {
      await previous;
      try {
        const current = this.now();
        if (this.minIntervalMs > 0 && this.lastStart > 0) {
          const wait = Math.max(0, this.lastStart + this.minIntervalMs - current);
          if (wait > 0) await this.sleep(wait);
        }
        this.lastStart = this.now();
        return await task();
      } finally {
        this.waiting -= 1;
        release();
      }
    })();
  }
}
