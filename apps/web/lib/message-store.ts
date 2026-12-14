import type {
  DeliveryStatus,
  Message,
  MessageDeletedEvent,
  ReceiptEvent,
} from "@ppipac/contracts";

export const OPTIMISTIC_PREFIX = "local:";

export function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

function timeValue(message: Message): number {
  const value = new Date(message.timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

/** Oldest first, with id as a stable tiebreaker. */
export function sortMessages(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => {
    const delta = timeValue(a) - timeValue(b);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
}

/** Replace a message by id, or insert it in timestamp order. */
export function upsertMessage(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((item) => item.id === message.id);
  if (index === -1) return sortMessages([...messages, message]);
  const next = [...messages];
  next[index] = message;
  return next;
}

/**
 * Swap a local optimistic message for the stored one. If the WebSocket beat
 * the HTTP response, the stored message is already present, so the temp row is
 * simply dropped.
 */
export function replaceOptimistic(
  messages: Message[],
  temporaryId: string,
  saved: Message,
): Message[] {
  const withoutTemp = messages.filter((item) => item.id !== temporaryId);
  if (withoutTemp.some((item) => item.id === saved.id)) return withoutTemp;
  return sortMessages([...withoutTemp, saved]);
}

export function markOptimisticFailed(
  messages: Message[],
  temporaryId: string,
): Message[] {
  return messages.map((message) =>
    message.id === temporaryId ? { ...message, status: "failed" } : message,
  );
}

export function markOptimisticPending(
  messages: Message[],
  temporaryId: string,
): Message[] {
  return messages.map((message) =>
    message.id === temporaryId ? { ...message, status: "pending" } : message,
  );
}

export function applyDeleted(
  messages: Message[],
  event: MessageDeletedEvent["data"],
): Message[] {
  return messages.map((message) => {
    if (message.id !== event.message_id) return message;
    return {
      ...message,
      deleted: true,
      deleted_at: event.deleted_at,
      deleted_reason: event.deleted_reason,
      text: null,
      media: null,
      status: "sent",
    };
  });
}

const STATUS_RANK: Record<DeliveryStatus, number> = {
  failed: -1,
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

export function applyReceipt(
  messages: Message[],
  ids: string[],
  status: ReceiptEvent["data"]["status"],
): Message[] {
  const wanted = new Set(ids);
  return messages.map((message) => {
    if (!wanted.has(message.id)) return message;
    if (message.status === status) return message;
    // Mirror the server's `promote_status` (and the mobile cache): ticks move
    // forward, except that `failed` overrides an optimistic state — our own
    // echo may already say `read` while WhatsApp rejected the send. A later
    // `sent`/`delivered`/`read` means a resend landed, so it recovers the
    // bubble. A receipt never carries `pending`, so there is no stale echo to
    // hide "Not sent" here.
    if (status === "failed") return { ...message, status };
    if (message.status === "failed") return { ...message, status };
    const current = STATUS_RANK[message.status] ?? 0;
    const next = STATUS_RANK[status] ?? 0;
    if (next <= current) return message;
    return { ...message, status };
  });
}

/** Remove a local optimistic row that never reached the server. */
export function removeMessage(messages: Message[], id: string): Message[] {
  return messages.filter((message) => message.id !== id);
}

/**
 * Merge a page fetched with `before`. The response is newest-first; callers
 * normally pass the whole accumulated list. Existing ids win so a live event
 * is not overwritten by a stale page.
 */
export function mergeOlderMessages(
  current: Message[],
  page: Message[],
): Message[] {
  const seen = new Set(current.map((message) => message.id));
  const additions = page.filter((message) => !seen.has(message.id));
  return sortMessages([...additions, ...current]);
}

export function newestMessage(messages: Message[]): Message | null {
  if (messages.length === 0) return null;
  return sortMessages(messages).at(-1) ?? null;
}
