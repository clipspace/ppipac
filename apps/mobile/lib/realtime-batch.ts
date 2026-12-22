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

interface ReceiptShape {
  chatId: string;
  messageIds: string[];
}

function receiptShape(data: unknown): ReceiptShape | null {
  const record = data as { chat_id?: unknown; message_ids?: unknown } | null;
  if (!record || typeof record.chat_id !== "string" || record.chat_id === "") {
    return null;
  }
  if (!Array.isArray(record.message_ids)) return null;
  const messageIds = record.message_ids.filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  if (messageIds.length === 0) return null;
  return { chatId: record.chat_id, messageIds };
}

function receiptKey(chatId: string, messageId: string): string {
  return `${chatId}\u0000${messageId}`;
}

function readMessageId(read: unknown): string | null {
  const value = (read as { message_id?: unknown } | null)?.message_id;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Collapse repeated `message.updated` per message id, `chat.updated` per chat
 * id, and `receipt` batches per message id to their latest payload, at the
 * position of that last occurrence so ordering relative to
 * `message.new` / `message.deleted` stays faithful. An earlier receipt for a
 * message that a later receipt in the same batch covers is dropped; a
 * multi-message receipt keeps its uncovered ids, and reader rows from a
 * dropped read receipt are carried to the surviving one so no "Seen by" name
 * is lost. Everything else — including repeated
 * `message.new`/`message.deleted` — is kept in arrival order.
 */
export function coalesceRealtimeEvents(
  events: readonly RealtimeEvent[],
): RealtimeEvent[] {
  const slots: Array<RealtimeEvent | null> = [];
  const messageSlots = new Map<string, number>();
  const chatSlots = new Map<string, number>();

  const receiptLast = new Map<string, number>();
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    if (event.type !== "receipt") continue;
    const shape = receiptShape(event.data);
    if (!shape) continue;
    for (const id of shape.messageIds) {
      receiptLast.set(receiptKey(shape.chatId, id), index);
    }
  }
  const carriedReads = new Map<number, unknown[]>();

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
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
    } else if (event.type === "receipt") {
      const shape = receiptShape(event.data);
      if (shape) {
        const kept = shape.messageIds.filter(
          (id) => receiptLast.get(receiptKey(shape.chatId, id)) === index,
        );
        const keptSet = new Set(kept);
        const record = event.data as Record<string, unknown>;
        const existingReads = Array.isArray(record.reads) ? record.reads : [];
        const retainedReads: unknown[] = [];
        for (const read of existingReads) {
          const messageId = readMessageId(read);
          if (messageId === null) {
            retainedReads.push(read);
            continue;
          }
          if (keptSet.has(messageId)) {
            retainedReads.push(read);
            continue;
          }
          const target = receiptLast.get(
            receiptKey(shape.chatId, messageId),
          );
          if (target === undefined || target === index) continue;
          const list = carriedReads.get(target) ?? [];
          list.push(read);
          carriedReads.set(target, list);
        }
        const extraReads = carriedReads.get(index) ?? [];
        if (extraReads.length > 0) carriedReads.delete(index);
        const mergedReads = [...retainedReads, ...extraReads];
        if (kept.length === 0) continue;
        if (
          kept.length === shape.messageIds.length &&
          mergedReads.length === existingReads.length &&
          extraReads.length === 0
        ) {
          slots.push(event);
          continue;
        }
        const nextData: Record<string, unknown> = {
          ...record,
          message_ids: kept,
        };
        if (Array.isArray(record.reads)) {
          nextData.reads = mergedReads;
        } else if (mergedReads.length > 0) {
          nextData.reads = mergedReads;
        }
        slots.push({ ...event, data: nextData });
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
