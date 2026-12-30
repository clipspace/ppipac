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
  /**
   * Active pino level (`trace`, `debug`, `info`, `warn`, `error`, `fatal`).
   * Baileys hands this logger to its WASM Noise/Signal modules, which read
   * `.level` as a string; a missing getter crashes frame decoding.
   */
  readonly level?: string;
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
  /** A newer connection status superseded this task; never retry it. */
  superseded?: boolean;
}

interface ConnectionRank {
  timestamp: number;
  sequence: number;
}

function connectionRank(envelope: EventEnvelope): ConnectionRank | null {
  if (envelope.type !== "connection") return null;
  const data = envelope.data as unknown as {
    updated_at?: unknown;
    sequence?: unknown;
  };
  let timestamp = Date.parse(envelope.timestamp);
  if (typeof data.updated_at === "string") {
    const parsed = Date.parse(data.updated_at);
    if (Number.isFinite(parsed)) timestamp = parsed;
  }
  if (!Number.isFinite(timestamp)) timestamp = 0;
  const sequence =
    typeof data.sequence === "number" && Number.isFinite(data.sequence)
      ? data.sequence
      : 0;
  return { timestamp, sequence };
}

/**
 * Compare connection statuses. Zero sequences are legacy events that predate
 * bridge sequence numbers; equal legacy timestamps still compare equal.
 */
function isNewerConnectionRank(next: ConnectionRank, prev: ConnectionRank): boolean {
  if (next.timestamp !== prev.timestamp) return next.timestamp > prev.timestamp;
  if (next.sequence === 0 && prev.sequence === 0) return false;
  return next.sequence > prev.sequence;
}

function isStaleConnectionRank(next: ConnectionRank, latest: ConnectionRank): boolean {
  if (next.timestamp !== latest.timestamp) return next.timestamp < latest.timestamp;
  if (next.sequence === 0 && latest.sequence === 0) return false;
  return next.sequence <= latest.sequence;
}

const DEFAULT_CONCURRENCY = 1;
const DEFAULT_QUEUE_LIMIT = 5000;
/** Critical events may overrun a full queue by this many slots. */
const CRITICAL_QUEUE_RESERVE = 1000;
const DEFAULT_RETRY_BASE_MS = 250;
const DEFAULT_MAX_RETRY_MS = 8000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/** Statuses worth a retry: the request never reached the handler, or it asked us to come back. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

/**
 * Events that must never be sacrificed to a full queue: connection state,
 * receipts and live state changes. History chunks and media-unavailable
 * replays are the first to go under pressure.
 */
export function isCriticalEvent(envelope: EventEnvelope): boolean {
  switch (envelope.type) {
    case "history":
    case "status":
    case "newsletter":
    case "typing":
    case "presence":
      return false;
    case "message": {
      const data = envelope.data as unknown as {
        message?: { historical?: boolean };
      };
      // Only historical media-unavailable messages may be dropped. A live
      // failed-media message is a real user-visible row and stays critical;
      // history batches arrive as `history` (or carry `historical: true`).
      if (data.message?.historical === true) return false;
      if (envelope.event_id.startsWith("hist-")) return false;
      return true;
    }
    default:
      return true;
  }
}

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
 *
 * Delivery is ordered per session by default (`concurrency: 1`). A receipt or
 * reaction can only be applied after the message event that created its row,
 * and with concurrent requests a receipt could overtake it and be rejected as
 * "unknown message". Raise `EVENT_CONCURRENCY` only if that trade-off is
 * acceptable. A `425 Too Early` answer means the target row is not there yet;
 * it is retried like a transient failure.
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
  private readonly retryTimers = new Map<ReturnType<typeof setTimeout>, DeliveryTask>();
  private readonly activeTasks = new Set<DeliveryTask>();
  /** Latest connection rank accepted per destination user. */
  private readonly latestConnectionRank = new Map<string, ConnectionRank>();
  private active = 0;
  private closed = false;
  private lastDropWarnAt = 0;
  private droppedSinceWarn = 0;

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
    // Retry timers hold admitted tasks waiting to be reinserted, so they must
    // count against the queue limit; otherwise sustained failures could grow
    // the pending queue past `queueLimit` when the timers fire.
    return this.pending.length + this.active + this.retryTimers.size;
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
    const rank = connectionRank(envelope);
    if (rank !== null) {
      const key = `${url}\n${envelope.user_id}`;
      const latest = this.latestConnectionRank.get(key);
      if (latest !== undefined && isStaleConnectionRank(rank, latest)) {
        // An older status (for example a retried reconnect behind a newer
        // connected) must never overtake the newer state.
        return true;
      }
      this.latestConnectionRank.set(key, rank);
      if (latest !== undefined) {
        this.supersedeConnectionTasks(url, envelope.user_id, latest, rank);
      }
    }
    if (this.size >= this.queueLimit) {
      if (isCriticalEvent(envelope)) {
        // Make room by evicting the oldest low-priority task (history/media
        // failure/typing), never a connection or receipt.
        const evictIndex = this.pending.findIndex(
          (task) => !isCriticalEvent(task.envelope),
        );
        if (evictIndex >= 0) {
          const [evicted] = this.pending.splice(evictIndex, 1);
          if (evicted !== undefined) {
            this.noteDropped("low-priority", evicted.envelope);
          }
        } else if (
          this.size >=
          this.queueLimit + CRITICAL_QUEUE_RESERVE
        ) {
          this.noteDropped("critical-overflow", envelope);
          return false;
        }
      } else {
        this.noteDropped("low-priority", envelope);
        return false;
      }
    }
    this.pending.push({ url, envelope, failures: 0 });
    this.pump();
    return true;
  }

  /**
   * Drop pending/retrying connection tasks that the just-enqueued status
   * supersedes. An in-flight task is only marked superseded: if it fails, it
   * will not schedule a retry that could land after the newer status.
   */
  private supersedeConnectionTasks(
    url: string,
    userId: string,
    latest: ConnectionRank,
    next: ConnectionRank,
  ): void {
    if (!isNewerConnectionRank(next, latest)) return;
    const matches = (task: DeliveryTask): boolean => {
      if (task.envelope.type !== "connection") return false;
      if (task.url !== url || task.envelope.user_id !== userId) return false;
      const rank = connectionRank(task.envelope);
      return rank !== null && isNewerConnectionRank(next, rank);
    };
    for (let index = this.pending.length - 1; index >= 0; index -= 1) {
      const task = this.pending[index];
      if (task !== undefined && matches(task)) {
        task.superseded = true;
        this.pending.splice(index, 1);
      }
    }
    for (const [timer, task] of this.retryTimers) {
      if (!matches(task)) continue;
      task.superseded = true;
      clearTimeout(timer);
      this.retryTimers.delete(timer);
    }
    for (const task of this.activeTasks) {
      if (matches(task)) task.superseded = true;
    }
  }

  /** Rate-limit queue-drop warnings during a history storm. */
  private noteDropped(reason: string, envelope: EventEnvelope): void {
    this.droppedSinceWarn += 1;
    const now = Date.now();
    if (this.lastDropWarnAt === 0 || now - this.lastDropWarnAt >= 1_000) {
      this.logger.warn(
        {
          eventType: envelope.type,
          eventId: envelope.event_id,
          userId: envelope.user_id,
          reason,
          dropped: this.droppedSinceWarn,
        },
        "event queue is full; dropping event",
      );
      this.lastDropWarnAt = now;
      this.droppedSinceWarn = 0;
    }
  }

  close(): void {
    this.closed = true;
    this.pending.length = 0;
    for (const timer of this.retryTimers.keys()) clearTimeout(timer);
    this.retryTimers.clear();
    for (const task of this.activeTasks) task.superseded = true;
  }

  private pump(): void {
    if (this.closed) return;
    while (this.active < this.concurrency && this.pending.length > 0) {
      const task = this.pending.shift();
      if (task === undefined) return;
      this.active += 1;
      this.activeTasks.add(task);
      void this.deliver(task).finally(() => {
        this.activeTasks.delete(task);
        this.active -= 1;
        this.pump();
      });
    }
  }

  private async deliver(task: DeliveryTask): Promise<void> {
    if (task.superseded) return;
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
    // The server names why it refused (`{"error":{"code","message"}}`). Keep it
    // in the log: a bare 404 cannot be diagnosed after the fact.
    const rejection =
      response === null || (status !== null && status < 400)
        ? null
        : await readRejectionReason(response);

    const retryable =
      response === null ||
      status === null ||
      (status !== null && RETRYABLE_STATUSES.has(status)) ||
      (status !== null && status >= 500);

    if (!retryable) {
      this.logger.warn(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          userId: task.envelope.user_id,
          status,
          errorCode: rejection?.code ?? null,
          reason: rejection?.message ?? null,
        },
        "event rejected by server; dropping",
      );
      return;
    }

    if (task.superseded) return;
    task.failures += 1;
    if (task.failures > this.retryAttempts) {
      this.logger.error(
        {
          eventType: task.envelope.type,
          eventId: task.envelope.event_id,
          userId: task.envelope.user_id,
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
        userId: task.envelope.user_id,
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
      if (task.superseded) return;
      // Counting the timer in `size` keeps this reinsertion within the same
      // bound; the guard is defence-in-depth against an external race.
      if (this.pending.length + this.active >= this.queueLimit + CRITICAL_QUEUE_RESERVE) {
        this.noteDropped("retry-overflow", task.envelope);
        return;
      }
      this.pending.push(task);
      this.pump();
    }, delay);
    timer.unref?.();
    this.retryTimers.set(timer, task);
  }
}

interface RejectionReason {
  code: string | null;
  message: string | null;
}

/** Read the server's error envelope; never let a broken body mask the status. */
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
      message:
        typeof message === "string" ? message.slice(0, 300) : null,
    };
  } catch {
    return null;
  }
}
