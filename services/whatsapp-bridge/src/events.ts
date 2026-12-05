import { randomUUID } from "node:crypto";

import { safeErrorMessage } from "./errors.js";
import type {
  BridgeEventDataMap,
  BridgeEventType,
  EventEnvelope,
} from "./types.js";
import { isAllowedBridgeUrl } from "./urls.js";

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
  /** Exact non-loopback origins the sink may use. */
  allowedOrigins?: string[];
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
 * Build the beta event envelope.
 *
 * The server routes on `account_id` + `source`: account-scoped bridges send a
 * real `account_id`, while this WhatsApp bridge still serves user-level
 * (legacy) sessions, so `account_id` is `null` and `source` is `"whatsapp"`.
 * The server accepts exactly that combination for its WhatsApp bridge token
 * and rejects legacy events from any other source.
 */
export function createEventEnvelope<T extends BridgeEventType>(
  userId: string,
  type: T,
  data: BridgeEventDataMap[T],
  eventId: string = randomUUID(),
  timestamp: string = new Date().toISOString(),
): EventEnvelope<T> {
  return {
    type,
    user_id: userId,
    account_id: null,
    source: "whatsapp",
    event_id: eventId,
    timestamp,
    data,
  };
}

/**
 * Bounded, at-least-once event delivery queue.
 *
 * Enqueueing is synchronous so Baileys event handlers never wait on the
 * server. Each event keeps its `event_id` across retries so the server can
 * deduplicate. Only routing metadata is logged; never event data.
 */
export class EventDispatcher {
  private readonly token: string;
  private readonly retryAttempts: number;
  private readonly allowedOrigins: string[];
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
    this.allowedOrigins = options.allowedOrigins ?? [];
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
    if (!isAllowedBridgeUrl(url, this.allowedOrigins)) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          userId: envelope.user_id,
        },
        "refusing to deliver an event to a non-allowlisted URL",
      );
      return false;
    }
    if (this.size >= this.queueLimit) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          userId: envelope.user_id,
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
          userId: task.envelope.user_id,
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
          userId: task.envelope.user_id,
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
          userId: task.envelope.user_id,
          status,
          failures: task.failures,
          error: error === null ? null : safeErrorMessage(error),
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
        userId: task.envelope.user_id,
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
