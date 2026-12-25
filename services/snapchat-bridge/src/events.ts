import { createHash, randomUUID } from "node:crypto";

import { safeErrorMessage } from "./errors.js";
import type {
  BridgeEventDataMap,
  BridgeEventType,
  EventEnvelope,
  Source,
} from "./types.js";

/** Minimal pino-compatible logger surface used by the bridge internals. */
export interface LoggerLike {
  debug(obj: Record<string, unknown>, message?: string): void;
  info(obj: Record<string, unknown>, message?: string): void;
  warn(obj: Record<string, unknown>, message?: string): void;
  error(obj: Record<string, unknown>, message?: string): void;
  child?(bindings: Record<string, unknown>): LoggerLike;
}

export interface EventDispatcherCloseOptions {
  abortInFlight?: boolean;
}

export interface EventDispatcherOptions {
  token: string;
  retryAttempts: number;
  /** Accepted for config compatibility; delivery is strictly serialized per dispatcher. */
  concurrency?: number;
  queueLimit?: number;
  maxBytes?: number;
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

const DEFAULT_QUEUE_LIMIT = 1000;
const CRITICAL_QUEUE_RESERVE = 16;
const DEFAULT_MAX_BYTES = 1_048_576;
const DEFAULT_RETRY_BASE_MS = 250;
const DEFAULT_MAX_RETRY_MS = 8_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** Statuses worth a retry: transient or explicitly "come back later". */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

function digest(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join(":"), "utf8").digest("hex").slice(0, 40);
}

/**
 * Deterministic event id for a Snapchat store message. Stable across reconnects
 * and observer restarts so the server (and this bridge) can deduplicate.
 */
export function snapchatMessageEventId(
  accountId: string,
  conversationId: string,
  messageId: string,
): string {
  return `snapchat:${accountId}:msg:${digest([conversationId, messageId])}`;
}

/** Deterministic event id for a locally generated delivery receipt. */
export function snapchatReceiptEventId(
  accountId: string,
  chatRemoteId: string,
  messageRemoteId: string,
  status: string,
): string {
  return `snapchat:${accountId}:receipt:${digest([chatRemoteId, messageRemoteId, status])}`;
}

export function createEventEnvelope<T extends BridgeEventType>(params: {
  userId: string;
  accountId: string;
  source: Source;
  type: T;
  data: BridgeEventDataMap[T];
  eventId?: string;
  timestamp?: string;
}): EventEnvelope<T> {
  return {
    type: params.type,
    user_id: params.userId,
    account_id: params.accountId,
    source: params.source,
    event_id: params.eventId ?? randomUUID(),
    timestamp: params.timestamp ?? new Date().toISOString(),
    data: params.data,
  };
}

const MAX_ENVELOPE_TEXT = 65_536;

function validateEnvelope(
  envelope: EventEnvelope,
  maxBytes: number,
): string | null {
  if (envelope.source !== "snapchat") return "source must be snapchat";
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(envelope.event_id)) {
    return "event_id is invalid";
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(envelope);
  } catch {
    return "envelope is not serializable";
  }
  if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
    return "envelope exceeds EVENT_MAX_BYTES";
  }
  if (envelope.type === "message") {
    const data = envelope.data as BridgeEventDataMap["message"];
    if (!data || typeof data !== "object") return "message data is missing";
    if (typeof data.chat?.remote_id !== "string" || data.chat.remote_id.length === 0) {
      return "chat.remote_id is missing";
    }
    if (typeof data.message?.remote_id !== "string" || data.message.remote_id.length === 0) {
      return "message.remote_id is missing";
    }
    if (typeof data.message?.sender_remote_id !== "string") {
      return "message.sender_remote_id is missing";
    }
    if (typeof data.message?.timestamp !== "string") {
      return "message.timestamp is missing";
    }
    if (data.message.text != null && data.message.text.length > MAX_ENVELOPE_TEXT) {
      return "message.text is too long";
    }
    if (data.message.direction !== "incoming" && data.message.direction !== "outgoing") {
      return "message.direction is invalid";
    }
  }
  if (envelope.type === "receipt") {
    const data = envelope.data as BridgeEventDataMap["receipt"];
    if (!data || typeof data !== "object") return "receipt data is missing";
    if (typeof data.chat_remote_id !== "string" || data.chat_remote_id.length === 0) {
      return "receipt.chat_remote_id is missing";
    }
    if (
      !Array.isArray(data.message_remote_ids) ||
      data.message_remote_ids.length === 0 ||
      data.message_remote_ids.length > 1_000 ||
      data.message_remote_ids.some(
        (id) => typeof id !== "string" || id.length === 0 || id.length > 512,
      )
    ) {
      return "receipt.message_remote_ids is invalid";
    }
    if (data.status !== "sent" && data.status !== "delivered" && data.status !== "read") {
      return "receipt.status is invalid";
    }
    if (typeof data.timestamp !== "string") return "receipt.timestamp is missing";
  }
  return null;
}

/**
 * Bounded, at-least-once event delivery queue with strict per-account order.
 *
 * Events are delivered one at a time. A retryable failure blocks the head of
 * the queue (with exponential backoff up to `retryAttempts`) so a newer event
 * can never overtake an older one; the queue itself stays bounded. Connection
 * and receipt events get priority when the queue is full: an older queued
 * message is evicted rather than losing a final connection/receipt update.
 * Only routing metadata is logged; never message content or credentials.
 */
export class EventDispatcher {
  private readonly token: string;
  private readonly retryAttempts: number;
  private readonly queueLimit: number;
  private readonly maxBytes: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private logger: LoggerLike;

  private readonly pending: DeliveryTask[] = [];
  private readonly retryWaiters = new Map<ReturnType<typeof setTimeout>, () => void>();
  private readonly activeControllers = new Set<AbortController>();
  private current: DeliveryTask | null = null;
  private running = false;
  private closed = false;

  constructor(options: EventDispatcherOptions) {
    this.token = options.token;
    this.retryAttempts = options.retryAttempts;
    this.queueLimit = options.queueLimit ?? DEFAULT_QUEUE_LIMIT;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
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
    return this.pending.length + (this.current === null ? 0 : 1);
  }

  /** Returns false when the queue is full or closed, or the envelope is invalid. */
  enqueue(url: string, envelope: EventEnvelope): boolean {
    if (this.closed) return false;
    const invalid = validateEnvelope(envelope, this.maxBytes);
    if (invalid !== null) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          accountId: envelope.account_id,
          reason: invalid,
        },
        "invalid event envelope rejected before delivery",
      );
      return false;
    }
    if (this.size >= this.queueLimit) {
      const critical = envelope.type === "connection" || envelope.type === "receipt";
      const evictIndex = critical
        ? this.pending.findIndex(
            (task) =>
              task.envelope.type !== "connection" && task.envelope.type !== "receipt",
          )
        : -1;
      if (evictIndex >= 0) {
        const [evicted] = this.pending.splice(evictIndex, 1);
        if (evicted !== undefined) {
          this.logger.warn(
            {
              eventType: evicted.envelope.type,
              eventId: evicted.envelope.event_id,
              accountId: evicted.envelope.account_id,
            },
            "event queue full; evicted older non-critical event for a critical event",
          );
        }
      } else if (
        critical &&
        this.pending.length < this.queueLimit + CRITICAL_QUEUE_RESERVE
      ) {
        this.logger.warn(
          {
            eventType: envelope.type,
            eventId: envelope.event_id,
            accountId: envelope.account_id,
            pending: this.pending.length,
          },
          "event queue full; using bounded critical-event reserve",
        );
      } else {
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
    }
    this.pending.push({ url, envelope, failures: 0 });
    this.pump();
    return true;
  }

  close(options: EventDispatcherCloseOptions = {}): void {
    const droppingCritical =
      !this.closed &&
      (this.hasPendingCritical() ||
        this.pending.some((task) => this.isCritical(task)));
    if (droppingCritical) {
      this.logger.warn(
        {
          pending: this.pending.length,
          active: this.current !== null,
        },
        "closing event dispatcher with critical events still queued",
      );
    }
    this.closed = true;
    this.pending.length = 0;
    for (const [timer, finish] of [...this.retryWaiters.entries()]) {
      clearTimeout(timer);
      finish();
    }
    this.retryWaiters.clear();
    if (options.abortInFlight === true) {
      for (const controller of this.activeControllers) controller.abort();
      this.activeControllers.clear();
    }
  }

  /**
   * Flush already-enqueued events (including retry backoff waits) for a
   * bounded time before an explicit stop closes the dispatcher. Logs when the
   * budget expires with work still queued.
   */
  async drain(timeoutMs = 500, criticalTimeoutMs = timeoutMs): Promise<void> {
    if (this.closed) return;
    const started = Date.now();
    const deadline = started + Math.max(0, timeoutMs);
    const criticalDeadline = started + Math.max(timeoutMs, criticalTimeoutMs);
    while (!this.closed && this.size > 0) {
      const current = Date.now();
      const limit = this.hasPendingCritical() ? criticalDeadline : deadline;
      if (current >= limit) break;
      await new Promise<void>((resolve) => {
        const remaining = Math.min(5, limit - current);
        const timer = setTimeout(resolve, Math.max(1, remaining));
        timer.unref?.();
      });
    }
    if (!this.closed && this.size > 0) {
      this.logger.warn(
        {
          pending: this.pending.length,
          active: this.current !== null,
          criticalPending: this.hasPendingCritical(),
          timeoutMs,
          criticalTimeoutMs,
        },
        "event drain timed out with events still queued",
      );
    }
  }

  private isCritical(task: DeliveryTask | null): boolean {
    if (task === null) return false;
    return (
      task.envelope.type === "connection" || task.envelope.type === "receipt"
    );
  }

  private hasPendingCritical(): boolean {
    if (this.isCritical(this.current)) return true;
    return this.pending.some((task) => this.isCritical(task));
  }

  private pump(): void {
    if (this.closed || this.running) return;
    const task = this.pending.shift();
    if (task === undefined) return;
    this.running = true;
    this.current = task;
    void this.deliver(task).finally(() => {
      this.running = false;
      this.current = null;
      this.pump();
    });
  }

  private async deliver(task: DeliveryTask): Promise<void> {
    while (!this.closed) {
      let response: Response | null = null;
      let error: unknown = null;
      const controller = new AbortController();
      this.activeControllers.add(controller);
      try {
        response = await this.fetchImpl(task.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.token}`,
            "x-bridge-token": this.token,
          },
          body: JSON.stringify(task.envelope),
          // Never let a redirect carry the bridge token to another origin.
          redirect: "error",
          signal: AbortSignal.any([
            AbortSignal.timeout(this.requestTimeoutMs),
            controller.signal,
          ]),
        });
      } catch (caught) {
        error = caught;
      } finally {
        this.activeControllers.delete(controller);
      }
      if (this.closed) return;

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
      const rejection =
        response === null || (status !== null && status < 400)
          ? null
          : await readRejectionReason(response);
      if (this.closed) return;

      const retryable =
        response === null ||
        status === null ||
        RETRYABLE_STATUSES.has(status) ||
        status >= 500;

      if (!retryable) {
        this.logger.warn(
          {
            eventType: task.envelope.type,
            eventId: task.envelope.event_id,
            accountId: task.envelope.account_id,
            status,
            errorCode: rejection?.code ?? null,
            reason: rejection?.message ?? null,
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
            errorCode: rejection?.code ?? null,
            reason: rejection?.message ?? null,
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
          accountId: task.envelope.account_id,
          status,
          errorCode: rejection?.code ?? null,
          attempt: task.failures,
          retryInMs: delay,
        },
        "event delivery failed; retrying in order",
      );
      await this.waitForRetry(delay);
    }
  }

  private waitForRetry(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      let timer!: ReturnType<typeof setTimeout>;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.retryWaiters.delete(timer);
        resolve();
      };
      timer = setTimeout(finish, ms);
      timer.unref?.();
      this.retryWaiters.set(timer, finish);
    });
  }
}

interface RejectionReason {
  code: string | null;
  message: string | null;
}

async function readRejectionReason(
  response: Response,
): Promise<RejectionReason | null> {
  try {
    const text = (await response.text()).slice(0, 2_000);
    if (text === "") return null;
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const envelope = parsed as { error?: { code?: unknown; message?: unknown } };
    const code = envelope.error?.code;
    const message = envelope.error?.message;
    return {
      code: typeof code === "string" ? code : null,
      message: typeof message === "string" ? message.slice(0, 300) : null,
    };
  } catch {
    return null;
  }
}

/** Re-exported for tests that build envelopes by hand. */
export { validateEnvelope };
