/**
 * Synchronous per-message retry latch.
 *
 * A failed bubble can be tapped several times before React renders the
 * pending state. The latch is owned by the chat screen and checked before any
 * await, so a rapid double-tap only starts one retry request.
 */

import type { BetaMessage } from "./types";

/** Stable retry identity: prefer the idempotency key, fall back to row id. */
export function retryLatchKey(
  message: Pick<BetaMessage, "id" | "client_id">,
): string {
  const value = message.client_id;
  const clientId = typeof value === "string" ? value.trim() : "";
  return clientId.length > 0 ? clientId : message.id;
}

export class RetryLatch {
  private readonly active = new Set<string>();

  /** Claim a retry slot. Returns false when the same message is already active. */
  begin(key: string): boolean {
    if (this.active.has(key)) return false;
    this.active.add(key);
    return true;
  }

  /** Release a retry slot; safe to call more than once. */
  end(key: string): void {
    this.active.delete(key);
  }

  has(key: string): boolean {
    return this.active.has(key);
  }

  get size(): number {
    return this.active.size;
  }
}

/**
 * Run one task per key. A duplicate call while the first is still running is
 * ignored (after notifying the caller) and never invokes `task` twice.
 */
export async function runLatchedRetry<T>(
  latch: RetryLatch,
  key: string,
  task: () => Promise<T>,
  onDuplicate?: () => void,
): Promise<T | undefined> {
  if (!latch.begin(key)) {
    onDuplicate?.();
    return undefined;
  }
  try {
    return await task();
  } finally {
    latch.end(key);
  }
}
