/**
 * Client-side paging hints for the bootstrap and delta-sync endpoints.
 *
 * The current server ignores these optional query parameters (it caps
 * bootstrap at 500 chats and `/sync` at 500 full messages per call), so the
 * client still works unchanged against it. The builders keep the desired
 * smaller first payload and compact message shape in one place so the server
 * can honour them without another mobile release:
 *
 * - `/bootstrap?chat_limit=100&compact=1` — inbox essentials only; `compact`
 *   asks for the newest message without `raw_metadata` and without the
 *   provider-payload extras.
 * - `/sync?since=...&limit=200&compact=1` — smaller batches and compact rows.
 */

export const BOOTSTRAP_CHAT_LIMIT = 100;
export const SYNC_PAGE_LIMIT = 200;
/** Stop one sync burst after this many messages even if the backlog is huge. */
export const SYNC_MESSAGE_BUDGET = 2_500;
/** Hard safety stop for a server that keeps answering `has_more` with no rows. */
export const SYNC_MAX_PAGES = 20;

export interface BootstrapQuery extends Record<string, string | number> {
  chat_limit: number;
  compact: number;
}

export interface SyncQuery extends Record<string, string | number> {
  since: string;
  limit: number;
  compact: number;
}

export function bootstrapQuery(): BootstrapQuery {
  return { chat_limit: BOOTSTRAP_CHAT_LIMIT, compact: 1 };
}

export function syncQuery(since: string): SyncQuery {
  return { since, limit: SYNC_PAGE_LIMIT, compact: 1 };
}
