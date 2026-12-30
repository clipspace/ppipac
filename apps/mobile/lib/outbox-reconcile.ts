/**
 * Pure query-cache reconciliation for outbox results.
 *
 * Keeps the optimistic `local:*` bubble and the server row one row: a send
 * outcome replaces it by `client_id`, a permanent failure patches its status
 * and error metadata, and an upload only updates the pending media id. Safe to
 * run twice (a WS echo plus the HTTP response) without creating duplicates.
 */

import {
  applyMessageToChats,
  insertMessage,
  patchMessageInPlace,
  replaceOptimistic,
  type MessagePages,
} from "./message-cache";
import {
  isOutboxUncertainPending,
  type OutboxEntry,
} from "./outbox";
import type { BetaMessage, ChatRow } from "./types";

export interface OutboxFailureReconcile {
  code: string;
  metadata: Record<string, unknown>;
}

function savedWithClientId(entry: OutboxEntry, saved: BetaMessage): BetaMessage {
  // A 201 pending row that already carries a bridge/remote id is accepted:
  // show the sent tick now; a later delivered/read receipt still promotes it.
  const acceptedPending =
    saved.status === "pending" && !isOutboxUncertainPending(saved);
  return {
    ...saved,
    ...(acceptedPending ? { status: "sent" as const } : {}),
    client_id: saved.client_id ?? entry.client_id,
  };
}

/** Replace/patch the optimistic row with the server's accepted row. */
export function applyOutboxSentToPages(
  data: MessagePages,
  entry: OutboxEntry,
  saved: BetaMessage,
): MessagePages {
  const reconciled = savedWithClientId(entry, saved);
  if (entry.optimistic_id) {
    return replaceOptimistic(data, entry.optimistic_id, reconciled);
  }
  return insertMessage(data, reconciled);
}

/** Mark the still-pending optimistic row failed with retryable error copy. */
export function applyOutboxFailedToPages(
  data: MessagePages,
  entry: OutboxEntry,
  failure: OutboxFailureReconcile,
): MessagePages {
  const target = {
    id: entry.optimistic_id ?? "",
    client_id: entry.client_id,
  };
  return patchMessageInPlace(
    data,
    target,
    {
      status: "failed",
      raw_metadata: failure.metadata,
    },
    // A retryable 201 failed row is already status "failed" on screen; a later
    // permanent failure must replace its stale send_error metadata too.
    ["pending", "failed"],
  );
}

/**
 * After one media upload lands, show the server media id on the pending bubble
 * (keeps placeholder copy honest without creating a second row).
 */
export function applyOutboxMediaUploadedToPages(
  data: MessagePages,
  entry: OutboxEntry,
  mediaId: string,
): MessagePages {
  const target = {
    id: entry.optimistic_id ?? "",
    client_id: entry.client_id,
  };
  return patchMessageInPlace(
    data,
    target,
    { pending_media_id: mediaId },
    ["pending"],
  );
}

/** Update the inbox preview row for a reconciled outgoing message. */
export function applyOutboxSentToChatRows(
  rows: ChatRow[],
  entry: OutboxEntry,
  saved: BetaMessage,
): ChatRow[] {
  return applyMessageToChats(rows, savedWithClientId(entry, saved), null);
}
