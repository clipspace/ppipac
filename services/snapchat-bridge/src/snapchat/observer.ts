import { safeErrorMessage } from "../errors.js";
import type { LoggerLike } from "../events.js";
import type {
  RawSnapConversation,
  RawSnapMessage,
  SnapSnapshot,
} from "../mapper.js";

export interface ObserverMessageContext {
  conversation: RawSnapConversation;
  message: RawSnapMessage;
  snapshot: SnapSnapshot;
}

export interface SnapchatObserverOptions {
  poll: () => Promise<SnapSnapshot>;
  onMessage: (context: ObserverMessageContext) => Promise<void> | void;
  onPollError?: (error: unknown) => void;
  pollIntervalMs: number;
  logger: LoggerLike;
  /** Timer factory for tests (defaults to setTimeout). */
  schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * Polls the page snapshot and emits only messages that have not been seen
 * before. The first snapshot after start establishes a baseline so existing
 * history is not replayed as fresh messages (the server already has its own
 * history and deduplicates by event_id across reconnects).
 */
export class SnapchatObserver {
  private readonly poll: () => Promise<SnapSnapshot>;
  private readonly onMessage: (context: ObserverMessageContext) => Promise<void> | void;
  private readonly onPollError: ((error: unknown) => void) | undefined;
  private readonly pollIntervalMs: number;
  private readonly logger: LoggerLike;
  private readonly schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void;

  private readonly seen = new Set<string>();
  private readonly handlerAttempts = new Map<string, number>();
  private started = false;
  private stopped = false;
  private inFlight = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshot: SnapSnapshot | null = null;

  constructor(options: SnapchatObserverOptions) {
    this.poll = options.poll;
    this.onMessage = options.onMessage;
    this.onPollError = options.onPollError;
    this.pollIntervalMs = Math.max(100, options.pollIntervalMs);
    this.logger = options.logger;
    this.schedule =
      options.schedule ??
      ((fn, ms) => {
        const timer = setTimeout(fn, ms);
        timer.unref?.();
        return timer;
      });
    this.cancel = options.cancel ?? ((timer) => clearTimeout(timer));
  }

  get snapshot(): SnapSnapshot | null {
    return this.lastSnapshot;
  }

  get seenCount(): number {
    return this.seen.size;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  static key(conversationId: string, messageId: string): string {
    return `${conversationId}:${messageId}`;
  }

  /** Establish the baseline; throws if the first read fails. */
  async start(): Promise<void> {
    if (this.started || this.stopped) return;
    const snapshot = await this.poll();
    if (this.stopped) return;
    this.lastSnapshot = snapshot;
    this.markBaseline(snapshot);
    this.started = true;
    this.armTimer();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      this.cancel(this.timer);
      this.timer = null;
    }
  }

  markBaseline(snapshot: SnapSnapshot): void {
    for (const conversation of snapshot.conversations) {
      for (const message of conversation.messages) {
        this.seen.add(SnapchatObserver.key(conversation.id, message.id));
      }
    }
  }

  private armTimer(): void {
    if (this.stopped || !this.started) return;
    this.timer = this.schedule(() => {
      this.timer = null;
      void this.pollOnce().finally(() => this.armTimer());
    }, this.pollIntervalMs);
  }

  async pollOnce(): Promise<void> {
    if (this.stopped || !this.started || this.inFlight) return;
    this.inFlight = true;
    try {
      const snapshot = await this.poll();
      if (this.stopped) return;
      this.lastSnapshot = snapshot;
      await this.processSnapshot(snapshot);
    } catch (error) {
      if (this.stopped) return;
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "Snapchat store poll failed",
      );
      this.onPollError?.(error);
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Emit unseen messages from a snapshot one at a time. A message is marked
   * seen only after the handler resolves (or after three failed attempts), so
   * a stop mid-batch never advances the cursor past unhandled messages.
   */
  async processSnapshot(snapshot: SnapSnapshot): Promise<number> {
    if (!snapshot.ok || this.stopped) return 0;
    const pending: Array<{ conversation: RawSnapConversation; message: RawSnapMessage }> = [];
    for (const conversation of snapshot.conversations) {
      for (const message of conversation.messages) {
        const key = SnapchatObserver.key(conversation.id, message.id);
        if (this.seen.has(key)) continue;
        pending.push({ conversation, message });
      }
    }
    pending.sort(
      (left, right) =>
        left.message.createdAt - right.message.createdAt ||
        left.message.id.localeCompare(right.message.id),
    );
    let emitted = 0;
    for (const item of pending) {
      if (this.stopped) break;
      const key = SnapchatObserver.key(item.conversation.id, item.message.id);
      if (this.seen.has(key)) continue;
      try {
        await this.onMessage({
          conversation: item.conversation,
          message: item.message,
          snapshot,
        });
        this.seen.add(key);
        this.handlerAttempts.delete(key);
        emitted += 1;
      } catch (error) {
        if (this.stopped) break;
        const attempts = (this.handlerAttempts.get(key) ?? 0) + 1;
        if (attempts < 3) {
          // Retry transient handler failures on a later snapshot rather than
          // permanently dropping the message.
          this.handlerAttempts.set(key, attempts);
        } else {
          this.handlerAttempts.delete(key);
          this.seen.add(key);
        }
        this.logger.warn(
          {
            conversationId: item.conversation.id,
            messageId: item.message.id,
            attempts,
            error: safeErrorMessage(error),
          },
          "Snapchat message handling failed",
        );
      }
    }
    return emitted;
  }
}
