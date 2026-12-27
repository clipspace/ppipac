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
const MAX_PENDING = 20;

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
