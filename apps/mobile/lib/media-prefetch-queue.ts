/**
 * Small bounded-concurrency queue for background chat-photo downloads.
 *
 * Thumbnails are served by expo-image's own cache, but the full-resolution
 * originals are prefetched with `downloadMedia`. A chat can mount a window of
 * many photos at once, so scheduling them through one queue keeps mobile data
 * and disk writes bounded instead of starting every download simultaneously.
 */

export class TaskQueueCancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "TaskQueueCancelledError";
  }
}

export interface BoundedTaskQueue {
  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  readonly active: number;
  readonly waiting: number;
}

export function createBoundedTaskQueue(limit = 3): BoundedTaskQueue {
  const max = Math.max(
    1,
    Math.floor(Number.isFinite(limit) && limit > 0 ? limit : 1),
  );
  let active = 0;
  const waiting: Array<() => void> = [];

  const pump = () => {
    while (active < max && waiting.length > 0) {
      const start = waiting.shift()!;
      active += 1;
      start();
    }
  };

  return {
    get active() {
      return active;
    },
    get waiting() {
      return waiting.length;
    },
    run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new TaskQueueCancelledError());
          return;
        }
        let settled = false;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          const index = waiting.indexOf(start);
          if (index >= 0) waiting.splice(index, 1);
          signal?.removeEventListener("abort", onAbort);
          reject(new TaskQueueCancelledError());
        };
        const start = () => {
          signal?.removeEventListener("abort", onAbort);
          if (settled) {
            active -= 1;
            pump();
            return;
          }
          Promise.resolve()
            .then(task)
            .then(
              (value) => {
                if (settled) return;
                settled = true;
                signal?.removeEventListener("abort", onAbort);
                resolve(value);
              },
              (error: unknown) => {
                if (settled) return;
                settled = true;
                signal?.removeEventListener("abort", onAbort);
                reject(error);
              },
            )
            .finally(() => {
              active -= 1;
              pump();
            });
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        if (active < max && waiting.length === 0) {
          active += 1;
          start();
        } else {
          waiting.push(start);
        }
      });
    },
  };
}

export const CHAT_PHOTO_DOWNLOAD_CONCURRENCY = 3;

const chatPhotoQueue = createBoundedTaskQueue(CHAT_PHOTO_DOWNLOAD_CONCURRENCY);

/** Schedule one chat-photo full-resolution prefetch in the shared queue. */
export function enqueueChatPhotoDownload<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return chatPhotoQueue.run(task, signal);
}
