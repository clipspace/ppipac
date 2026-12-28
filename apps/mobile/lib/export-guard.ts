/**
 * Pure concurrency guards for media export actions.
 *
 * `createExclusiveLock` is the synchronous re-entry gate a button handler
 * needs: React state updates are asynchronous, so two taps in the same frame
 * both see the old `exporting === null` value. The lock flips synchronously on
 * the first tap and releases in `finally`.
 *
 * `createShareMutex` serializes platform share-sheet calls: expo-sharing
 * rejects a second `shareAsync` that starts while a sheet is still presented
 * (`SharingInProgressException`). The mutex queues the second call instead of
 * letting it throw.
 */

export interface ExclusiveLock {
  readonly locked: boolean;
  /** Returns true only for the caller that took the lock. */
  tryAcquire(): boolean;
  release(): void;
}

export function createExclusiveLock(): ExclusiveLock {
  let locked = false;
  return {
    get locked() {
      return locked;
    },
    tryAcquire() {
      if (locked) return false;
      locked = true;
      return true;
    },
    release() {
      locked = false;
    },
  };
}

export interface ShareMutex {
  /** Run `task` after every earlier queued task has settled. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** True while a task is queued or running. */
  readonly busy: boolean;
}

export function createShareMutex(): ShareMutex {
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  return {
    get busy() {
      return pending > 0;
    },
    run<T>(task: () => Promise<T>): Promise<T> {
      pending += 1;
      const result = tail.then(task, task);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      const cleanup = () => {
        pending -= 1;
      };
      void result.then(cleanup, cleanup);
      return result;
    },
  };
}
