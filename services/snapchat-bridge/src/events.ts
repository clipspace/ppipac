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

const DEFAULT_CONCURRENCY = 1;
const DEFAULT_QUEUE_LIMIT = 1000;
const DEFAULT_MAX_BYTES = 1_048_576;
const DEFAULT_RETRY_BASE_MS = 250;
const DEFAULT_MAX_RETRY_MS = 8_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** Statuses worth a retry: transient or explicitly "come back later". */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

/**
 * Deterministic event id for a Snapchat store message. Stable across reconnects
 * and observer restarts so the server (and this bridge) can deduplicate.
 */
export function snapchatMessageEventId(
  accountId: string,
  conversationId: string,
  messageId: string,
): string {
  const key = `${conversationId}:${messageId}`;
  const digest = createHash("sha256").update(key, "utf8").digest("hex");
  // Keep ids bounded and within the server's allowed [A-Za-z0-9._:-]{8,200}.
  return `snapchat:${accountId}:msg:${digest.slice(0, 40)}`;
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
  return null;
}

/**
 * Bounded, at-least-once event delivery queue.
 *
 * Enqueueing is synchronous so the store observer never waits on the server.
 * Events keep their `event_id` across retries so the server can deduplicate.
 * Only routing metadata is logged; never message content or credentials.
 */
export class EventDispatcher {
  private readonly token: string;
  private readonly retryAttempts: number;
  private readonly concurrency: number;
  private readonly queueLimit: number;
  private readonly maxBytes: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private logger: LoggerLike;

  private readonly pending: DeliveryTask[] = [];
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly activeControllers = new Set<AbortController>();
  private active = 0;
  private closed = false;

  constructor(options: EventDispatcherOptions) {
    this.token = options.token;
    this.retryAttempts = options.retryAttempts;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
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
    return this.pending.length + this.active;
  }

  /** Returns false when the queue is full, closed, or the envelope is invalid. */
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

  close(options: EventDispatcherCloseOptions = {}): void {
    this.closed = true;
    this.pending.length = 0;
    for (const timer of this.retryTimers) clearTimeout(timer);
    this.retryTimers.clear();
    if (options.abortInFlight === true) {
      for (const controller of this.activeControllers) controller.abort();
      this.activeControllers.clear();
    }
  }

  /**
   * Give already-enqueued events a bounded chance to finish before an
   * explicit stop closes the dispatcher (e.g. a final `connection:
   * disconnected` event). Never blocks shutdown for long.
   */
  async drain(timeoutMs = 250): Promise<void> {
    if (this.closed) return;
    const deadline = Date.now() + Math.max(0, timeoutMs);
    while (!this.closed && this.size > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5);
        timer.unref?.();
      });
    }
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
