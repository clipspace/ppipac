/**
 * Single-worker outbox runner.
 *
 * One entry at a time, globally in creation order and FIFO within each chat:
 * upload each media file once (storing its server `media_id` before moving
 * on), then send the message with its stored `client_id`. Network/5xx failures
 * back off (2 s → 5 s → 15 s → 60 s cap) without losing the entry; permanent
 * failures mark the bubble failed; auth/vault locks pause the queue until
 * unlock. All dependencies are injected so every path is testable in Node.
 */

import type { MediaRef } from "@ppipac/contracts";

import {
  classifyOutboxFailure,
  markOutboxFailed,
  markOutboxPaused,
  markOutboxRetryable,
  markOutboxSending,
  markOutboxUploading,
  nextOutboxWakeAt,
  outboxErrorCode,
  outboxErrorText,
  outboxSendBody,
  outboxSendErrorMetadata,
  parseServerSendError,
  pauseOutboxEntries,
  requeueFailedOutboxEntry,
  retryDelayMs,
  resumePausedOutboxEntries,
  selectNextOutboxEntry,
  updateOutboxMedia,
  findOutboxEntryByClientId,
  findOutboxEntryById,
  isOutboxUncertainPending,
  type OutboxEntry,
  type OutboxMedia,
} from "./outbox";
import type { OutboxStore } from "./outbox-store";
import {
  isPrivateReplyFallbackError,
  privateReplyFallbackEntryBody,
} from "./private-reply";
import type { BetaMessage, BetaMessageCreate } from "./types";

export type OutboxResultEvent =
  | { kind: "sent"; entry: OutboxEntry; message: BetaMessage }
  | {
      kind: "downgraded";
      entry: OutboxEntry;
      reason: "private_reply";
    }
  | {
      kind: "failed";
      entry: OutboxEntry;
      error: unknown;
      code: string;
      metadata: Record<string, unknown>;
      message: string;
    }
  | {
      kind: "retrying";
      entry: OutboxEntry;
      error: unknown;
      nextAttemptAt: number;
      /** Server failed row returned by a 201 (e.g. bridge down), reconciled. */
      serverMessage?: BetaMessage;
    }
  | { kind: "paused"; entry: OutboxEntry; error?: unknown }
  | {
      kind: "media_uploaded";
      entry: OutboxEntry;
      mediaIndex: number;
      media: OutboxMedia;
    };

export interface OutboxTimerHandle {
  cancel(): void;
}

export type OutboxSchedule = (
  callback: () => void,
  delayMs: number,
) => OutboxTimerHandle;

export interface OutboxRunnerDeps {
  store: OutboxStore;
  getUser: () => string | null;
  isUnlocked: () => boolean;
  uploadMedia?: (
    media: OutboxMedia,
    entry: OutboxEntry,
  ) => Promise<MediaRef>;
  sendMessage: (
    chatId: string,
    body: BetaMessageCreate,
    entry: OutboxEntry,
  ) => Promise<BetaMessage>;
  onResult?: (event: OutboxResultEvent) => void;
  describeError?: (error: unknown) => string;
  now?: () => number;
  schedule?: OutboxSchedule;
}

function defaultSchedule(callback: () => void, delayMs: number): OutboxTimerHandle {
  const handle = setTimeout(callback, Math.max(0, delayMs)) as ReturnType<
    typeof setTimeout
  > & { unref?: () => void };
  handle.unref?.();
  return {
    cancel() {
      clearTimeout(handle);
    },
  };
}

type ProcessOutcome = "continue" | "return";

export interface OutboxRunner {
  /** Bind the active user (boot / unlock). Loads entries and resets stale ones. */
  start(userId: string): Promise<void>;
  /** Detach the active user (sign-out). Cancels timers and stops the loop. */
  stop(): void;
  /** Pause for vault lock: live entries become `paused_locked`, timer stops. */
  pause(): Promise<void>;
  /** Resume after unlock: `paused_locked` becomes queued and sending resumes. */
  resume(): Promise<void>;
  /** Wake the worker (enqueue, connectivity returned, foreground, banner tap). */
  kick(options?: { ignoreBackoff?: boolean }): Promise<void>;
  flush(options?: { ignoreBackoff?: boolean }): Promise<void>;
  /** Manual Try again for a failed/paused entry; same client id. */
  retryEntry(entryIdOrClientId: string): Promise<boolean>;
  /** Forget the scheduled wake (tests / teardown). */
  cancelTimer(): void;
  /** Scheduled wake time (epoch ms), or null when idle. */
  scheduledAt(): number | null;
  isPaused(): boolean;
}

export function createOutboxRunner(deps: OutboxRunnerDeps): OutboxRunner {
  const store = deps.store;
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.schedule ?? defaultSchedule;
  const describeError =
    deps.describeError ?? ((error: unknown) => outboxErrorText(error));

  let activeUser: string | null = null;
  let paused = false;
  let generation = 0;
  let flushing: Promise<void> | null = null;
  let rerun = false;
  let ignoreBackoffPending = false;
  let timer: OutboxTimerHandle | null = null;
  let timerAt: number | null = null;
  let persistFailureAttempts = 0;

  function emit(event: OutboxResultEvent): void {
    try {
      deps.onResult?.(event);
    } catch {
      // A UI/reconcile listener must never break the queue.
    }
  }

  function cancelTimer(): void {
    if (timer) {
      try {
        timer.cancel();
      } catch {
        // Ignore timer cancellation failures.
      }
    }
    timer = null;
    timerAt = null;
  }

  function scheduleWake(userId: string): void {
    const entries = store.getEntries(userId);
    const at = nextOutboxWakeAt(entries, now(), { skipFailed: true });
    if (at === null) {
      cancelTimer();
      return;
    }
    if (timer && timerAt !== null && timerAt <= at) return;
    cancelTimer();
    const delay = Math.max(0, at - now());
    timerAt = at;
    const currentGen = generation;
    timer = schedule(() => {
      timer = null;
      timerAt = null;
      if (currentGen !== generation) return;
      if (activeUser !== userId) return;
      void flush().catch(() => undefined);
    }, delay);
  }

  async function failPermanent(
    userId: string,
    entry: OutboxEntry,
    error: unknown,
  ): Promise<ProcessOutcome> {
    await store.mutate(userId, (current) =>
      markOutboxFailed(current, entry.id, error),
    );
    const failed = store.getEntry(userId, entry.id);
    // Keep the persisted media copy for failed entries so a failed-bubble
    // retry can re-enqueue/retry the exact same local file. Local media is
    // cleaned only on sent, cancel/delete, sign-out/clear or orphan GC.
    if (failed) {
      const message = describeError(error);
      emit({
        kind: "failed",
        entry: failed,
        error,
        code: outboxErrorCode(error),
        metadata: outboxSendErrorMetadata(error, now()),
        message,
      });
    }
    return "continue";
  }

  async function failRetryable(
    userId: string,
    entry: OutboxEntry,
    error: unknown,
  ): Promise<ProcessOutcome> {
    const stamp = now();
    await store.mutate(userId, (current) =>
      markOutboxRetryable(current, entry.id, error, stamp),
    );
    const updated = store.getEntry(userId, entry.id);
    if (updated) {
      emit({
        kind: "retrying",
        entry: updated,
        error,
        nextAttemptAt: updated.next_attempt_at ?? stamp,
      });
    }
    scheduleWake(userId);
    return "return";
  }

  async function failPaused(
    userId: string,
    entry: OutboxEntry,
    error: unknown,
  ): Promise<ProcessOutcome> {
    await store.mutate(userId, (current) =>
      markOutboxPaused(current, entry.id, error),
    );
    cancelTimer();
    // Auth/vault pause: stop the worker and wait for an explicit trigger
    // (unlock/auth state change calling resume(), or a manual retry). Never
    // auto-retry unauthorized/locked rows on a timer while locally unlocked.
    paused = true;
    const updated = store.getEntry(userId, entry.id);
    if (updated) emit({ kind: "paused", entry: updated, error });
    return "return";
  }

  async function processEntry(
    userId: string,
    entryId: string,
    entryGen: number,
  ): Promise<ProcessOutcome> {
    let entry = store.getEntry(userId, entryId);
    if (!entry) return "continue";
    const stillActive = () =>
      entryGen === generation &&
      activeUser === userId &&
      !paused &&
      deps.isUnlocked();

    const pendingMedia = entry.media.some(
      (media) => !media.uploaded_media_id && !media.media_ref?.id,
    );
    await store.mutate(userId, (current) =>
      pendingMedia
        ? markOutboxUploading(current, entryId)
        : markOutboxSending(current, entryId),
    );

    // (a) Upload each attachment once, persisting the media id immediately.
    for (let index = 0; index < entry.media.length; index += 1) {
      const fresh = store.getEntry(userId, entryId);
      if (!fresh) return "continue";
      entry = fresh;
      const media = entry.media[index];
      if (!media) continue;
      if (media.uploaded_media_id || media.media_ref?.id) continue;
      if (!stillActive()) {
        await store.mutate(userId, (current) =>
          markOutboxPaused(current, entryId),
        );
        const pausedEntry = store.getEntry(userId, entryId);
        if (pausedEntry) emit({ kind: "paused", entry: pausedEntry });
        return "return";
      }
      const exists = await store
        .mediaFileExists(media)
        .catch(() => false);
      if (!exists) {
        const missing = new Error(
          "The attachment is no longer on this device.",
        );
        (missing as Error & { code?: string }).code = "outbox_media_missing";
        return failPermanent(userId, entry, missing);
      }
      if (!deps.uploadMedia) {
        return failPermanent(
          userId,
          entry,
          new Error("Media upload is not configured."),
        );
      }
      let ref: MediaRef;
      try {
        ref = await deps.uploadMedia(media, entry);
      } catch (cause) {
        if (!store.getEntry(userId, entryId)) return "continue";
        const failureClass = classifyOutboxFailure(cause);
        if (failureClass === "paused" || paused || !deps.isUnlocked()) {
          return failPaused(userId, entry, cause);
        }
        if (failureClass === "retryable") {
          return failRetryable(userId, entry, cause);
        }
        return failPermanent(userId, entry, cause);
      }
      // Cancelled while the upload was in flight: never send the message.
      if (!store.getEntry(userId, entryId)) return "continue";
      const patch: Partial<OutboxMedia> = {
        uploaded_media_id: ref.id,
        media_ref: ref,
        ...(typeof ref.size_bytes === "number" ? { size_bytes: ref.size_bytes } : {}),
      };
      await store.mutate(userId, (current) =>
        updateOutboxMedia(current, entryId, index, patch),
      );
      const updated = store.getEntry(userId, entryId);
      if (!updated) return "continue";
      entry = updated;
      const savedMedia = entry.media[index];
      if (savedMedia) {
        emit({
          kind: "media_uploaded",
          entry,
          mediaIndex: index,
          media: savedMedia,
        });
      }
    }

    // (b) Send with the stored client id and the uploaded media ids.
    entry = store.getEntry(userId, entryId) ?? entry;
    if (!store.getEntry(userId, entryId)) return "continue";
    if (!stillActive()) {
      await store.mutate(userId, (current) =>
        markOutboxPaused(current, entryId),
      );
      const pausedEntry = store.getEntry(userId, entryId);
      if (pausedEntry) emit({ kind: "paused", entry: pausedEntry });
      return "return";
    }
    await store.mutate(userId, (current) =>
      markOutboxSending(current, entryId),
    );
    let latest = store.getEntry(userId, entryId);
    if (!latest) return "continue";
    let body = outboxSendBody(latest);
    let saved: BetaMessage | null = null;
    try {
      saved = await deps.sendMessage(latest.chat_id, body, latest);
    } catch (cause) {
      if (!store.getEntry(userId, entryId)) return "continue";
      let activeCause = cause;
      // A legacy server / unsupported source refuses the native cross-chat
      // private reply. Downgrade exactly once to the clean formatted text
      // fallback (same client_id and media, no duplicate on retry) and persist
      // the rewritten body so every later retry stays consistent.
      const fallbackBody = isPrivateReplyFallbackError(cause)
        ? privateReplyFallbackEntryBody(latest.body)
        : null;
      if (fallbackBody) {
        await store.mutate(userId, (current) =>
          current.map((item) =>
            item.id === entryId ? { ...item, body: fallbackBody } : item,
          ),
        );
        const updated = store.getEntry(userId, entryId);
        if (!updated) return "continue";
        latest = updated;
        emit({
          kind: "downgraded",
          entry: latest,
          reason: "private_reply",
        });
        body = outboxSendBody(updated);
        try {
          saved = await deps.sendMessage(updated.chat_id, body, updated);
        } catch (fallbackCause) {
          if (!store.getEntry(userId, entryId)) return "continue";
          activeCause = fallbackCause;
          saved = null;
        }
      }
      if (saved === null) {
        const failureClass = classifyOutboxFailure(activeCause);
        if (failureClass === "paused" || paused || !deps.isUnlocked()) {
          return failPaused(userId, latest, activeCause);
        }
        if (failureClass === "retryable") {
          return failRetryable(userId, latest, activeCause);
        }
        return failPermanent(userId, latest, activeCause);
      }
    }
    if (!saved) return "continue";
    // Cancelled while the HTTP request was in flight: do not resurrect the
    // row or emit a reconciliation.
    if (!store.getEntry(userId, entryId)) return "continue";

    // The server always answers 201 Created. A 201 row with status "failed"
    // carries raw_metadata.send_error (e.g. bridge_unavailable/not_connected):
    // for retryable source failures without a remote id, keep the outbox entry
    // queued so the next attempt claims/resends the same client_id row.
    if (saved.status === "failed") {
      const info = parseServerSendError(saved) ?? {
        code: "send_failed",
        message: outboxErrorText(new Error("Send failed")),
      };
      const retryError = new Error(info.message) as Error & { code: string };
      retryError.code = info.code;
      const remoteId =
        typeof saved.remote_id === "string" && saved.remote_id.trim().length > 0;
      if (remoteId) {
        // The bridge already dispatched it (remote id exists): reconcile the
        // failed row once instead of resending a possible duplicate.
        await store.removeEntry(userId, entryId, { deleteMedia: true });
        emit({ kind: "sent", entry: latest, message: saved });
        return "continue";
      }
      const failureClass = classifyOutboxFailure(retryError);
      if (failureClass === "paused" || paused || !deps.isUnlocked()) {
        return failPaused(userId, latest, retryError);
      }
      if (failureClass === "retryable") {
        const stamp = now();
        await store.mutate(userId, (current) =>
          markOutboxRetryable(current, entryId, retryError, stamp),
        );
        const updated = store.getEntry(userId, entryId);
        if (updated) {
          emit({
            kind: "retrying",
            entry: updated,
            error: retryError,
            nextAttemptAt: updated.next_attempt_at ?? stamp,
            serverMessage: saved,
          });
        }
        scheduleWake(userId);
        return "return";
      }
      // Permanent source rejection (unsupported format, too large, bad
      // request, reconnect needed): keep the entry failed and visible.
      return failPermanent(userId, latest, retryError);
    }

    // A 201 `pending` row without a remote id (or explicitly flagged
    // `dispatch_uncertain`) is uncertain, not sent: the server claimed the
    // optimistic row before the bridge confirmed it. Keep the entry queued
    // with backoff; every retry carries the same client_id so the server can
    // reconcile the existing row or reclaim/resend it.
    if (isOutboxUncertainPending(saved)) {
      const pendingError = new Error("pending") as Error & { code: string };
      pendingError.code = "pending";
      const stamp = now();
      await store.mutate(userId, (current) =>
        markOutboxRetryable(current, entryId, pendingError, stamp),
      );
      const updated = store.getEntry(userId, entryId);
      if (updated) {
        emit({
          kind: "retrying",
          entry: updated,
          error: pendingError,
          nextAttemptAt: updated.next_attempt_at ?? stamp,
          serverMessage: saved,
        });
      }
      scheduleWake(userId);
      return "return";
    }

    // Accepted: a 201 pending row that carries a remote/bridge id already left
    // the app (the server will promote its tick later), so treat it as sent
    // right away instead of holding the outbox open for a delivery receipt.
    const accepted: BetaMessage =
      saved.status === "pending" ? { ...saved, status: "sent" } : saved;
    await store.removeEntry(userId, entryId, { deleteMedia: true });
    emit({ kind: "sent", entry: latest, message: accepted });
    return "continue";
  }

  async function runFlush(ignoreBackoff: boolean): Promise<void> {
    let useIgnoreBackoff = ignoreBackoff;
    while (true) {
      const user = activeUser;
      if (!user || paused || !deps.isUnlocked() || deps.getUser() !== user) {
        return;
      }
      const entryGen = generation;
      const entries = store.getEntries(user);
      const entry = selectNextOutboxEntry(entries, now(), {
        ignoreBackoff: useIgnoreBackoff,
        skipFailed: true,
      });
      if (!entry) {
        scheduleWake(user);
        return;
      }
      if (useIgnoreBackoff) cancelTimer();
      let outcome: ProcessOutcome;
      try {
        outcome = await processEntry(user, entry.id, entryGen);
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (entryGen !== generation || activeUser !== user) return;
        if (code === "persist_failed" || code === "read_failed") {
          // Store rolled the failing transition back to a safe queued state.
          // Retry later with bounded backoff instead of spinning or leaving a
          // wedged FIFO head; no immediate scheduleWake while storage is down.
          persistFailureAttempts += 1;
          cancelTimer();
          const delay = retryDelayMs(persistFailureAttempts);
          const currentGen = generation;
          timerAt = now() + delay;
          timer = schedule(() => {
            timer = null;
            timerAt = null;
            if (currentGen !== generation || activeUser !== user) return;
            void flush().catch(() => undefined);
          }, delay);
          return;
        }
        return;
      }
      persistFailureAttempts = 0;
      if (entryGen !== generation) return;
      if (outcome === "return") return;
      // A successful/locally-failed entry consumed ignoreBackoff only for its
      // own backoff; following entries may still use the same trigger.
    }
  }

  function flush(options: { ignoreBackoff?: boolean } = {}): Promise<void> {
    if (options.ignoreBackoff) ignoreBackoffPending = true;
    if (flushing) {
      rerun = true;
      return flushing;
    }
    const ignore = ignoreBackoffPending;
    ignoreBackoffPending = false;
    const run = runFlush(ignore).finally(() => {
      flushing = null;
      if (rerun) {
        rerun = false;
        const nextIgnore = ignoreBackoffPending;
        ignoreBackoffPending = false;
        void flush({ ignoreBackoff: nextIgnore }).catch(() => undefined);
      }
    });
    flushing = run;
    return run;
  }

  async function start(userId: string): Promise<void> {
    activeUser = userId;
    paused = false;
    persistFailureAttempts = 0;
    generation += 1;
    cancelTimer();
    await store.loadUser(userId);
  }

  function stop(): void {
    activeUser = null;
    paused = false;
    persistFailureAttempts = 0;
    generation += 1;
    cancelTimer();
  }

  async function pause(): Promise<void> {
    paused = true;
    cancelTimer();
    const user = activeUser;
    if (!user) return;
    await store.mutate(user, (current) => pauseOutboxEntries(current));
  }

  async function resume(): Promise<void> {
    cancelTimer();
    const user = activeUser;
    if (!user) {
      paused = false;
      persistFailureAttempts = 0;
      return;
    }
    try {
      await store.mutate(user, (current) => resumePausedOutboxEntries(current));
    } catch (error) {
      // Persist failed while requeueing paused rows: stay paused so
      // foreground/banner/auth triggers call resume() again instead of kick().
      paused = true;
      throw error;
    }
    if (activeUser !== user) return;
    paused = false;
    persistFailureAttempts = 0;
    await flush({ ignoreBackoff: true });
  }

  async function retryEntry(entryIdOrClientId: string): Promise<boolean> {
    const user = activeUser ?? deps.getUser();
    if (!user) return false;
    if (!store.isLoaded(user)) await store.loadUser(user);
    const entries = store.getEntries(user);
    const entry =
      findOutboxEntryById(entries, entryIdOrClientId) ??
      findOutboxEntryByClientId(entries, entryIdOrClientId);
    if (!entry) return false;
    if (entry.status !== "failed" && entry.status !== "paused_locked") {
      // Already queued/sending: just wake the worker (manual retry counts as
      // an explicit trigger when unlocked).
      if (deps.isUnlocked()) {
        paused = false;
        await flush({ ignoreBackoff: true });
      }
      return true;
    }
    await store.mutate(user, (current) =>
      requeueFailedOutboxEntry(current, entry.id),
    );
    if (deps.isUnlocked()) {
      // Manual retry is an explicit auth/trigger action: unfreeze the worker
      // for this requeued entry without resuming other paused entries.
      paused = false;
      persistFailureAttempts = 0;
      await flush({ ignoreBackoff: true });
    }
    return true;
  }

  return {
    start,
    stop,
    pause,
    resume,
    kick(options) {
      return flush(options);
    },
    flush,
    retryEntry,
    cancelTimer,
    scheduledAt(): number | null {
      return timerAt;
    },
    isPaused(): boolean {
      return paused;
    },
  };
}
