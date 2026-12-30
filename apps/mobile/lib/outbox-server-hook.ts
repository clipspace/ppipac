/**
 * Tiny dependency-free bridge between wire/sync code and the outbox runtime.
 *
 * `sync.ts` and `realtime.tsx` are unit-tested in Node without React Native
 * mocks; importing the full outbox runtime there would pull in Expo modules.
 * They only report canonical server rows here, and `outbox-runtime.ts`
 * registers the real reconciliation/auto-requeue handler at app boot.
 */

import type { BetaMessage } from "./types";

type ServerMessageHandler = (messages: readonly BetaMessage[]) => unknown;

let handler: ServerMessageHandler | null = null;

export function setOutboxServerMessageHandler(
  next: ServerMessageHandler | null,
): void {
  handler = next;
}

export function noteServerMessagesForOutbox(
  messages: readonly BetaMessage[],
): void {
  if (!handler || messages.length === 0) return;
  try {
    void Promise.resolve(handler(messages)).catch(() => undefined);
  } catch {
    // A queue hook failure must never break sync/realtime delivery.
  }
}
