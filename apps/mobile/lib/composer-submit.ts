/**
 * Pure composer handoff summary. The composer only waits for the local outbox
 * enqueue (persisting the entry + media copies) before clearing the draft and
 * unlocking Send; the actual network send/retry runs in the background runner.
 */

export interface DraftHandoffResult {
  ok: boolean;
  reason?: unknown;
}

export interface DraftHandoffSummary {
  /** Every body was persisted locally and can leave the composer. */
  allSaved: boolean;
  /** The first body (which carries the text/caption/reply) was persisted. */
  firstSaved: boolean;
  /** Text to clear, or null when the text-bearing body failed to persist. */
  clearText: string | null;
  clearedKeys: string[];
  keptKeys: string[];
  error: unknown | null;
}

export function summarizeDraftHandoff(
  results: readonly DraftHandoffResult[],
  sentKeys: readonly string[],
  sentText: string,
): DraftHandoffSummary {
  const failure = results.find((result) => !result.ok);
  const firstSaved = results[0]?.ok === true;
  const clearedKeys: string[] = [];
  const keptKeys: string[] = [];
  for (let index = 0; index < sentKeys.length; index += 1) {
    const key = sentKeys[index]!;
    if (results[index]?.ok === true) clearedKeys.push(key);
    else keptKeys.push(key);
  }
  return {
    allSaved: results.length > 0 && failure === undefined,
    firstSaved,
    clearText: firstSaved ? sentText : null,
    clearedKeys,
    keptKeys,
    error: failure?.reason ?? null,
  };
}
