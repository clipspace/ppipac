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

const RECEIPT_STATUS_RANK: Record<string, number> = {
  failed: -1,
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

/**
 * Fold two receipt statuses with the same forward-only + failed rules the
 * message cache and server use (`promoteReceiptStatus`). Coalescing must not
 * pick arrival-last blindly: `read → delivered` stays read, while
 * `read → failed → sent` ends as sent.
 */
function foldReceiptStatus(current: string | null, next: string): string {
  if (current === null) return next;
  if (current === next) return current;
  if (next === "failed") return next;
  if (current === "failed") {
    if (next === "pending") return current;
    return next;
  }
  if ((RECEIPT_STATUS_RANK[next] ?? 0) <= (RECEIPT_STATUS_RANK[current] ?? 0)) {
    return current;
  }
  return next;
}

function receiptStatus(data: unknown): string | null {
  const status = (data as { status?: unknown } | null)?.status;
  return typeof status === "string" && status.length > 0 ? status : null;
}

/**
 * Collapse repeated `message.updated` per message id, `chat.updated` per chat
 * id, and `receipt` batches per message id to one event at the position of
 * that message's last occurrence, so ordering relative to `message.new` /
 * `message.deleted` stays faithful. Statuses are folded with the forward-only
 * receipt rule, a multi-message receipt keeps its uncovered ids (split by
 * status when needed), and reader rows from earlier receipts are carried
 * to the surviving event — including partial group reads whose status stays
 * `delivered`/`sent` — so no "Seen by" name is lost. Everything else —
 * including repeated `message.new`/`message.deleted` — is kept in arrival
 * order.
 */
/**
 * What a `ready` socket event needs. Something can arrive after the bootstrap
 * snapshot but before the socket listens (messages that waited for the unlock,
 * for example), so the first connection needs a delta as well; while the
 * bootstrap is still running it has to wait for its cursor.
 */
export function deltaOnReady(
  readyCount: number,
  bootstrapped: boolean,
): "now" | "after-bootstrap" {
  return readyCount > 1 || bootstrapped ? "now" : "after-bootstrap";
}

export function coalesceRealtimeEvents(
  events: readonly RealtimeEvent[],
): RealtimeEvent[] {
  const slots: Array<RealtimeEvent | null> = [];
  const messageSlots = new Map<string, number>();
  const chatSlots = new Map<string, number>();

  const receiptLast = new Map<string, number>();
  const receiptFinalStatus = new Map<string, string>();
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    if (event.type !== "receipt") continue;
    const shape = receiptShape(event.data);
    if (!shape) continue;
    const status = receiptStatus(event.data);
    const seen = new Set<string>();
    for (const id of shape.messageIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const key = receiptKey(shape.chatId, id);
      receiptLast.set(key, index);
      if (status !== null) {
        receiptFinalStatus.set(
          key,
          foldReceiptStatus(receiptFinalStatus.get(key) ?? null, status),
        );
      }
    }
  }
  const carriedReads = new Map<string, unknown[]>();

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
        const record = event.data as Record<string, unknown>;
        const existingReads = Array.isArray(record.reads) ? record.reads : [];
        const keptIds: string[] = [];
        const keptSet = new Set<string>();
        for (const id of shape.messageIds) {
          if (keptSet.has(id)) continue;
          const key = receiptKey(shape.chatId, id);
          if (receiptLast.get(key) === index) {
            keptIds.push(id);
            keptSet.add(id);
          }
        }
        const currentReads = new Map<string, unknown[]>();
        const untypedReads: unknown[] = [];
        for (const read of existingReads) {
          const messageId = readMessageId(read);
          if (messageId === null) {
            untypedReads.push(read);
            continue;
          }
          const key = receiptKey(shape.chatId, messageId);
          if (receiptLast.get(key) === index && keptSet.has(messageId)) {
            const list = currentReads.get(messageId) ?? [];
            list.push(read);
            currentReads.set(messageId, list);
          } else {
            const list = carriedReads.get(key) ?? [];
            list.push(read);
            carriedReads.set(key, list);
          }
        }
        if (keptIds.length === 0) continue;

        const eventStatus = receiptStatus(event.data);
        const groups = new Map<
          string,
          { status: string | null; ids: string[]; reads: unknown[] }
        >();
        for (const id of keptIds) {
          const key = receiptKey(shape.chatId, id);
          const status = receiptFinalStatus.get(key) ?? eventStatus;
          const groupKey = status ?? "\u0000no-status";
          let group = groups.get(groupKey);
          if (!group) {
            group = { status, ids: [], reads: [] };
            groups.set(groupKey, group);
          }
          group.ids.push(id);
          const current = currentReads.get(id) ?? [];
          const carried = carriedReads.get(key) ?? [];
          carriedReads.delete(key);
          group.reads.push(...current, ...carried);
        }
        if (untypedReads.length > 0) {
          const first = groups.values().next().value;
          if (first) first.reads.push(...untypedReads);
        }

        for (const group of groups.values()) {
          const sameShape =
            groups.size === 1 &&
            group.ids.length === shape.messageIds.length &&
            group.ids.every((id, at) => id === shape.messageIds[at]) &&
            group.status === eventStatus &&
            group.reads.length === existingReads.length &&
            group.reads.every((read, at) => read === existingReads[at]);
          if (sameShape) {
            slots.push(event);
            continue;
          }
          const nextData: Record<string, unknown> = {
            ...record,
            message_ids: group.ids,
          };
          if (group.status !== null) nextData.status = group.status;
          if (group.reads.length > 0 || Array.isArray(record.reads)) {
            nextData.reads = group.reads;
          }
          slots.push({ ...event, data: nextData });
        }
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
