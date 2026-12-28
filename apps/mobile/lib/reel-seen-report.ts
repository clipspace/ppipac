/**
 * Batches "this reel was watched" reports for Instagram.
 *
 * Best effort by design: a failed report is dropped, never retried and never
 * shown, and an answer that says the server or the account cannot do this turns
 * the account's reports off until the app starts again. Stories never go through here.
 */

import { classifyFeedActionError } from "./feed-actions";
import { canonicalSeenKey } from "./feed-seen";
import { isCommentsRouteMissing } from "./instagram-comments";

export const SEEN_REPORT_BATCH = 10;
/** Server limit for one request. */
export const SEEN_REPORT_MAX = 50;
export const SEEN_REPORT_DELAY_MS = 15_000;

export type SeenReportSend = (
  accountId: string,
  mediaIds: readonly string[],
) => Promise<void>;

export interface ReelSeenReporter {
  add: (accountId: string, mediaId: string) => void;
  /** Send whatever is waiting now, e.g. before the app is suspended. */
  flush: () => void;
}

export function createReelSeenReporter(send: SeenReportSend): ReelSeenReporter {
  const reported = new Set<string>();
  const waiting = new Map<string, string[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsupported = new Set<string>();

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const batches = [...waiting];
    waiting.clear();
    for (const [accountId, ids] of batches) {
      for (let index = 0; index < ids.length; index += SEEN_REPORT_MAX) {
        void send(accountId, ids.slice(index, index + SEEN_REPORT_MAX)).catch(
          (error: unknown) => {
            if (
              isCommentsRouteMissing(error) ||
              classifyFeedActionError(error) === "unsupported"
            ) {
              unsupported.add(accountId);
            }
          },
        );
      }
    }
  };

  return {
    add(accountId, mediaId) {
      if (!accountId || !mediaId || unsupported.has(accountId)) return;
      const key = `${accountId}|${canonicalSeenKey(`instagram:${mediaId}`)}`;
      if (reported.has(key)) return;
      reported.add(key);
      const ids = waiting.get(accountId) ?? [];
      ids.push(mediaId);
      waiting.set(accountId, ids);
      if (ids.length >= SEEN_REPORT_BATCH) flush();
      else timer ??= setTimeout(flush, SEEN_REPORT_DELAY_MS);
    },
    flush,
  };
}
