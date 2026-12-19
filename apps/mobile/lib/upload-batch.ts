/**
 * Pure helpers for the composer's attachment uploads.
 *
 * The composer allows ten photos per message and can receive new photos from
 * several entry points while an upload is already running (gallery, camera,
 * share sheet, clipboard tile, native keyboard paste). These helpers keep the
 * cap decision and the serialized queue independent of React state so the
 * behaviour can be unit-tested.
 */

/** The same ceiling WhatsApp uses for one photo message. */
export const MAX_PHOTO_ATTACHMENTS = 10;

/** Free photo slots left for a batch given how many items are already staged. */
export function photoBatchRoom(
  stagedCount: number,
  max = MAX_PHOTO_ATTACHMENTS,
): number {
  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
  const used = Number.isFinite(stagedCount)
    ? Math.max(0, Math.floor(stagedCount))
    : limit;
  return Math.max(0, limit - used);
}

/** The prefix of `assets` that actually fits in the remaining photo slots. */
export function planPhotoBatch<T>(
  assets: readonly T[],
  stagedCount: number,
  max = MAX_PHOTO_ATTACHMENTS,
): T[] {
  return assets.slice(0, photoBatchRoom(stagedCount, max));
}

/**
 * Runs async tasks one at a time in enqueue order. A rejected task never
 * blocks the queue for later ones; the caller still receives the task's own
 * rejection.
 */
export class SerialTaskQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
