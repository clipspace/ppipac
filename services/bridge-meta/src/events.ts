import { createHash, randomUUID } from "node:crypto";

import type {
  BridgeEventDataMap,
  BridgeEventType,
  EventEnvelope,
  MetaSource,
} from "./types.js";

/** Minimal pino-compatible logger surface used by the bridge internals. */
export interface LoggerLike {
  debug(obj: Record<string, unknown>, message?: string): void;
  info(obj: Record<string, unknown>, message?: string): void;
  warn(obj: Record<string, unknown>, message?: string): void;
  error(obj: Record<string, unknown>, message?: string): void;
  child?(bindings: Record<string, unknown>): LoggerLike;
}

export interface EventDispatcherOptions {
  token: string;
  retryAttempts: number;
  concurrency?: number;
  queueLimit?: number;
  retryBaseDelayMs?: number;
  maxRetryDelayMs?: number;
  requestTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  logger: LoggerLike;
}

interface DeliveryTask {
  url: string;
  envelope: EventEnvelope;
  failures: number;
}

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_QUEUE_LIMIT = 1000;
const DEFAULT_RETRY_BASE_MS = 250;
const DEFAULT_MAX_RETRY_MS = 8000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Deterministic event ids let the server deduplicate webhook redeliveries.
 * The payload key is hashed so event ids stay bounded even for long Meta ids.
 */
export function makeEventId(
  accountId: string,
  type: BridgeEventType,
  key: string,
): string {
  const digest = createHash("sha256").update(key, "utf8").digest("hex");
  return `meta:${accountId}:${type}:${digest.slice(0, 40)}`;
}

export function createEventEnvelope<T extends BridgeEventType>(
  accountId: string,
  userId: string,
  source: MetaSource,
  type: T,
  data: BridgeEventDataMap[T],
  eventId: string = randomUUID(),
  timestamp: string = new Date().toISOString(),
): EventEnvelope<T> {
  return {
    type,
    user_id: userId,
    account_id: accountId,
    source,
    event_id: eventId,
    timestamp,
    data,
  };
}

/**
 * Bounded, at-least-once event delivery queue.
 *
 * Enqueueing is synchronous so webhook handlers never wait on the server.
 * Each event keeps its `event_id` across retries so the server can
 * deduplicate. Only routing metadata is logged; never event data.
 */
export class EventDispatcher {
  private readonly token: string;
  private readonly retryAttempts: number;
  private readonly concurrency: number;
  private readonly queueLimit: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private logger: LoggerLike;

  private readonly pending: DeliveryTask[] = [];
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private active = 0;
  private closed = false;

  constructor(options: EventDispatcherOptions) {
    this.token = options.token;
    this.retryAttempts = options.retryAttempts;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    this.queueLimit = options.queueLimit ?? DEFAULT_QUEUE_LIMIT;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_MS;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.logger = options.logger;
  }

  setLogger(logger: LoggerLike): void {
    this.logger = logger;
  }

  get size(): number {
    return this.pending.length + this.active;
  }

  /** Returns false when the bounded queue is full or the dispatcher is closed. */
  enqueue(url: string, envelope: EventEnvelope): boolean {
    if (this.closed) return false;
    if (this.size >= this.queueLimit) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          accountId: envelope.account_id,
        },
        "event queue is full; dropping event",
      );
      return false;
    }
    this.pending.push({ url, envelope, failures: 0 });
    this.pump();
    return true;
  }

  close(): void {
    this.closed = true;
    this.pending.length = 0;
    for (const timer of this.retryTimers) clearTimeout(timer);
    this.retryTimers.clear();
  }

  private pump(): void {
    if (this.closed) return;
    while (this.active < this.concurrency && this.pending.length > 0) {
      const task = this.pending.shift();
      if (task === undefined) return;
      this.active += 1;
      void this.deliver(task).finally(() => {
        this.active -= 1;
        this.pump();
      });
    }
  }

  private async deliver(task: DeliveryTask): Promise<void> {
    let response: Response | null = null;
    let error: unknown = null;
    try {
      response = await this.fetchImpl(task.url, {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(task.envelope),
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (caught) {
      error = caught;
    }

    if (response !== null && response.ok) {
      this.logger.debug(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          accountId: task.envelope.account_id,
        },
        "event delivered",
      );
      return;
    }

    const status = response?.status ?? null;
    const retryable =
      response === null ||
      status === 408 ||
      status === 429 ||
      (status !== null && status >= 500);

    if (!retryable) {
      this.logger.warn(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          accountId: task.envelope.account_id,
          status,
        },
        "event rejected by server; dropping",
      );
      return;
    }

    task.failures += 1;
    if (task.failures > this.retryAttempts) {
      this.logger.error(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          accountId: task.envelope.account_id,
          status,
          failures: task.failures,
          errorType:
            error === null
              ? null
              : error instanceof Error
                ? error.name
                : "unknown",
        },
        "event delivery failed permanently",
      );
      return;
    }

    const delay = Math.min(
      this.retryBaseDelayMs * 2 ** (task.failures - 1),
      this.maxRetryDelayMs,
    );
    this.logger.warn(
      {
        eventType: task.envelope.type,
        eventId: task.envelope.event_id,
        accountId: task.envelope.account_id,
        status,
        attempt: task.failures,
        retryInMs: delay,
      },
      "event delivery failed; retrying",
    );

    const timer = setTimeout(() => {
      this.retryTimers.delete(timer);
      if (this.closed) return;
      this.pending.push(task);
      this.pump();
    }, delay);
    timer.unref?.();
    this.retryTimers.add(timer);
  }
}
