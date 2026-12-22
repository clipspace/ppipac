/**
 * Pure helpers for batching realtime websocket hints.
 *
 * A bridge backlog arrives as one event per message (`message.new`) plus one
 * `chat.updated` per row. Feeding every frame straight into React state and
 * the query cache makes the JS thread stutter, so the provider buffers events
 * for one short tick and applies them together. Only their ordering and last
 * value matter here; the provider owns the timer and the socket.
 */

export interface RealtimeEvent {
  type: string;
  data: unknown;
}

/** One frame-ish window: live single messages still feel immediate. */
export const REALTIME_BATCH_MS = 60;
/** Under a very large backlog, stop waiting and flush this batch now. */
export const REALTIME_BATCH_MAX = 200;

/**
 * Events that must not sit in the queue: a new connection or lock has to be
 * observed at once, before anything that follows it.
 */
export const REALTIME_IMMEDIATE_TYPES: ReadonlySet<string> = new Set([
  "ready",
  "vault.locked",
  "error",
]);

function messageUpdateId(data: unknown): string | null {
  const message = (data as { message?: { id?: unknown } } | null)?.message;
  return typeof message?.id === "string" && message.id.length > 0
    ? message.id
    : null;
}

function chatUpdateId(data: unknown): string | null {
  const chat = (data as { chat?: { id?: unknown } } | null)?.chat;
  return typeof chat?.id === "string" && chat.id.length > 0 ? chat.id : null;
}

/**
 * Collapse repeated `message.updated` per message id and `chat.updated` per
 * chat id to their latest payload, at the position of that last occurrence so
 * ordering relative to `message.new` / `message.deleted` stays faithful.
 * Everything else — including repeated `message.new`/`message.deleted` — is
 * kept in arrival order.
 */
export function coalesceRealtimeEvents(
  events: readonly RealtimeEvent[],
): RealtimeEvent[] {
  const slots: Array<RealtimeEvent | null> = [];
  const messageSlots = new Map<string, number>();
  const chatSlots = new Map<string, number>();

  for (const event of events) {
    if (event.type === "message.updated") {
      const id = messageUpdateId(event.data);
      if (id) {
        const previous = messageSlots.get(id);
        if (previous !== undefined) slots[previous] = null;
        slots.push(event);
        messageSlots.set(id, slots.length - 1);
        continue;
      }
    } else if (event.type === "chat.updated") {
      const id = chatUpdateId(event.data);
      if (id) {
        const previous = chatSlots.get(id);
        if (previous !== undefined) slots[previous] = null;
        slots.push(event);
        chatSlots.set(id, slots.length - 1);
        continue;
      }
    }
    slots.push(event);
  }

  return slots.filter((event): event is RealtimeEvent => event !== null);
}

/**
 * Run a flushed batch through `handle`, isolating a throwing handler: one
 * malformed payload must not drop the events after it. Errors are reported to
 * `onError` (the provider logs them) and never rethrown.
 */
export function runRealtimeEvents(
  events: readonly RealtimeEvent[],
  handle: (event: RealtimeEvent) => void,
  onError?: (error: unknown, event: RealtimeEvent) => void,
): void {
  for (const event of events) {
    try {
      handle(event);
    } catch (error) {
      onError?.(error, event);
    }
  }
}

/** Whether an incoming event should flush the queue synchronously. */
export function shouldFlushRealtimeEvent(
  type: string,
  pendingCount: number,
): boolean {
  return (
    REALTIME_IMMEDIATE_TYPES.has(type) || pendingCount >= REALTIME_BATCH_MAX
  );
}

/** One ordered in-app notice operation produced while draining a batch. */
export type NoticeOp<T extends { chatId: string }> =
  | { kind: "set"; notice: T }
  | { kind: "clear"; chatId: string };

/**
 * Apply a batch's notice operations to the current notice in order, so a
 * burst of incoming messages ends with only the latest notice rendered and a
 * muted-chat update still clears the right one.
 */
export function applyNoticeOps<T extends { chatId: string }>(
  current: T | null,
  ops: readonly NoticeOp<T>[],
): T | null {
  let next = current;
  for (const op of ops) {
    if (op.kind === "set") next = op.notice;
    else if (next?.chatId === op.chatId) next = null;
  }
  return next;
}
