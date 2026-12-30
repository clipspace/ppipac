/**
 * Tiny persistent queue for notification actions that must wait for the vault.
 *
 * The live listener queues such steps in memory while the locked app stays
 * open. A headless background action (app killed) cannot keep React state, so
 * it writes the queued steps here and `push-bridge` replays them on unlock.
 */

import { kv } from "./kv";
import type { NotificationStep } from "./notification-actions";

const PENDING_KEY = "ppipac.notification.pending";
const PENDING_PAYLOADS_KEY = "ppipac.notification.payloads";
const MAX_PENDING = 20;
const MAX_PENDING_PAYLOADS = 50;

export type PendingNotificationPayload = Record<string, unknown>;

export type PendingNotificationStep = Extract<
  NotificationStep,
  {
    type:
      | "queue-open-chat"
      | "queue-chat-action"
      | "queue-route"
      | "queue-mark-all-read";
  }
>;

function isPendingStep(value: unknown): value is PendingNotificationStep {
  if (!value || typeof value !== "object") return false;
  const step = value as { type?: unknown; chatId?: unknown; action?: unknown; route?: unknown };
  if (step.type === "queue-open-chat") return typeof step.chatId === "string";
  if (step.type === "queue-chat-action") {
    return typeof step.chatId === "string" && typeof step.action === "string";
  }
  if (step.type === "queue-route") return step.route === "updates";
  if (step.type === "queue-mark-all-read") return true;
  return false;
}

async function readPending(): Promise<PendingNotificationStep[]> {
  try {
    const raw = await kv.getItem(PENDING_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPendingStep) : [];
  } catch {
    return [];
  }
}

function isPendingPayload(value: unknown): value is PendingNotificationPayload {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function payloadRecord(
  value: unknown,
): PendingNotificationPayload | null {
  if (typeof value === "string") {
    try {
      return payloadRecord(JSON.parse(value) as unknown);
    } catch {
      return null;
    }
  }
  if (!isPendingPayload(value)) return null;
  const copy: PendingNotificationPayload = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || typeof entry === "function") continue;
    copy[key] = entry;
  }
  return Object.keys(copy).length > 0 ? copy : null;
}

function payloadText(
  payload: PendingNotificationPayload,
  key: string,
): string {
  const value = payload[key];
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** Identity of one queued payload for dedupe across taps and replays. */
export function pendingPayloadKey(payload: PendingNotificationPayload): string {
  const chat = payloadText(payload, "chat_id") || payloadText(payload, "chat_ref");
  const messageId = payloadText(payload, "message_id");
  if (messageId) return `${chat}:${messageId}`;
  const timestamp = payloadText(payload, "timestamp");
  const sender = payloadText(payload, "sender_id");
  const text = payloadText(payload, "text") || payloadText(payload, "body");
  return `${chat}:${timestamp}:${sender}:${text}`;
}

async function readPendingPayloads(): Promise<PendingNotificationPayload[]> {
  try {
    const raw = await kv.getItem(PENDING_PAYLOADS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => payloadRecord(entry))
      .filter((entry): entry is PendingNotificationPayload => entry !== null);
  } catch {
    return [];
  }
}

/** Serialize read-modify-write cycles so concurrent actions cannot drop steps. */
let pendingQueue: Promise<void> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = pendingQueue.then(task, task);
  pendingQueue = run.then(
    () => {},
    () => {},
  );
  return run;
}

export function rememberPendingStep(
  step: PendingNotificationStep,
): Promise<void> {
  return enqueue(async () => {
    try {
      const pending = await readPending();
      const next =
        step.type === "queue-open-chat"
          ? pending.filter(
              (item) =>
                !(item.type === "queue-open-chat" && item.chatId === step.chatId),
            )
          : step.type === "queue-route"
            ? pending.filter((item) => item.type !== "queue-route")
            : pending;
      next.push(step);
      await kv.setItem(PENDING_KEY, JSON.stringify(next.slice(-MAX_PENDING)));
    } catch {
      // Storage gone: the live response replay still covers an app that is open.
    }
  });
}

export function takePendingSteps(): Promise<PendingNotificationStep[]> {
  return enqueue(async () => {
    const pending = await readPending();
    if (pending.length > 0) {
      try {
        await kv.removeItem(PENDING_KEY);
      } catch {
        // A failed clear only risks replaying an idempotent action.
      }
    }
    return pending;
  });
}

/** Remember full FCM payloads while the vault is locked / user unauthenticated. */
export function rememberPendingPayloads(
  payloads: readonly unknown[],
): Promise<void> {
  return enqueue(async () => {
    try {
      const incoming = payloads
        .map((entry) => payloadRecord(entry))
        .filter((entry): entry is PendingNotificationPayload => entry !== null);
      if (incoming.length === 0) return;
      const next = await readPendingPayloads();
      for (const payload of incoming) {
        const key = pendingPayloadKey(payload);
        const index = next.findIndex((item) => pendingPayloadKey(item) === key);
        if (index >= 0) next[index] = payload;
        else next.push(payload);
      }
      await kv.setItem(
        PENDING_PAYLOADS_KEY,
        JSON.stringify(next.slice(-MAX_PENDING_PAYLOADS)),
      );
    } catch {
      // Storage gone: the live/in-memory flow still seeds what it can.
    }
  });
}

export function peekPendingPayloads(): Promise<PendingNotificationPayload[]> {
  return enqueue(async () => readPendingPayloads());
}

export function takePendingPayloads(): Promise<PendingNotificationPayload[]> {
  return enqueue(async () => {
    const pending = await readPendingPayloads();
    if (pending.length > 0) {
      try {
        await kv.removeItem(PENDING_PAYLOADS_KEY);
      } catch {
        // A failed clear only risks replaying an idempotent seed.
      }
    }
    return pending;
  });
}

/**
 * Drop every queued notification step and full push payload. Used on logout
 * and account/server switch so no plaintext notification content or action
 * survives for the next account.
 */
export function clearPendingNotifications(): Promise<void> {
  return enqueue(async () => {
    try {
      await kv.removeItem(PENDING_KEY);
      await kv.removeItem(PENDING_PAYLOADS_KEY);
    } catch {
      // Storage gone: there is nothing persisted left to clear.
    }
  });
}
