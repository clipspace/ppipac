import type { MediaKind, MediaRef } from "@ppipac/contracts";

import {
  classifySendFailure,
  findOutboxEntry,
  isConnectionFailure,
  markOutboxFailed,
  markOutboxPaused,
  markOutboxRetry,
  markOutboxUploaded,
  outboxFailureDisposition,
  sendFailureCode,
  type OutboxEntry,
} from "@/lib/outbox";

/**
 * Attachment uploads for queued messages.
 *
 * An upload belongs to its outbox entry, not to the composer or to the screen
 * that started it: opening another chat mounts a new workspace, which joins the
 * running upload instead of starting a second one.
 */

const EMPTY: ReadonlyMap<string, number> = new Map();

export class UploadRegistry {
  private readonly uploads = new Map<string, Promise<MediaRef>>();
  private readonly listeners = new Set<() => void>();
  private percents: ReadonlyMap<string, number> = EMPTY;

  /** Join the upload for `id`, or start it. Failures can be started again. */
  run(
    id: string,
    start: (onProgress: (percent: number) => void) => Promise<MediaRef>,
  ): Promise<MediaRef> {
    const running = this.uploads.get(id);
    if (running) return running;
    this.setPercent(id, 0);
    const promise = start((percent) => {
      if (this.uploads.has(id)) this.setPercent(id, percent);
    }).then(
      (media) => {
        // Kept until `forget`, so a workspace that takes over reuses it.
        this.setPercent(id, null);
        return media;
      },
      (error: unknown) => {
        this.forget(id);
        throw error;
      },
    );
    this.uploads.set(id, promise);
    return promise;
  }

  /** The media id is stored with the entry (or the entry is gone). */
  forget(id: string): void {
    this.uploads.delete(id);
    this.setPercent(id, null);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  clear(): void {
    this.uploads.clear();
    if (this.percents.size === 0) return;
    this.percents = EMPTY;
    for (const listener of this.listeners) listener();
  }

  /** Percent per client id of the uploads still in flight. */
  readonly progress = (): ReadonlyMap<string, number> => this.percents;

  private setPercent(id: string, percent: number | null): void {
    if ((this.percents.get(id) ?? null) === percent) return;
    const next = new Map(this.percents);
    if (percent === null) next.delete(id);
    else next.set(id, percent);
    this.percents = next;
    for (const listener of this.listeners) listener();
  }
}

export const outboxUploads = new UploadRegistry();

/**
 * Only the workspace mounted last writes the outbox. The previous one keeps
 * working while nothing replaced it (for example on the settings page), and
 * steps aside once a new one has loaded the stored queue.
 */
let outboxOwner: object | null = null;

export function claimOutbox(owner: object): void {
  outboxOwner = owner;
}

/** Signed out: what is still running must not go on in the next session. */
export function releaseOutbox(): void {
  outboxOwner = null;
  outboxUploads.clear();
}

export function ownsOutbox(owner: object): boolean {
  return outboxOwner === owner;
}

/**
 * The file of an entry queued in another tab may still be on its way to disk
 * when this tab picks the entry up.
 */
export async function waitForBlob(
  load: () => Promise<Blob | null>,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Blob | null> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const blob = await load();
    if (blob) return blob;
    await sleep(250);
  }
  return load();
}

export interface OutboxUploadHost {
  entries: () => readonly OutboxEntry[];
  commit: (entries: OutboxEntry[]) => void;
  /** False once another workspace took over the queue. */
  active: () => boolean;
  loadBlob: (clientId: string) => Promise<Blob | null>;
  upload: (
    file: File,
    options: {
      kind: MediaKind;
      viewOnce: boolean;
      voiceNote?: boolean;
      durationMs?: number;
      waveform?: number[];
      onProgress: (percent: number) => void;
    },
  ) => Promise<MediaRef>;
}

export type OutboxUploadOutcome =
  | { result: "uploaded"; entry: OutboxEntry; media: MediaRef }
  | { result: "missing"; entry: OutboxEntry }
  | {
      result: "retry" | "pause" | "fail";
      entry: OutboxEntry;
      code: string;
      error: unknown;
    }
  /** Discarded meanwhile, or handed over. Nothing was changed. */
  | { result: "dropped" };

/**
 * Upload the file of an entry already marked as sending and record the result.
 * The entry keeps its client id throughout, so whatever happens it is sent at
 * most once, and always to the chat it was written in.
 */
export async function uploadOutboxFile(
  host: OutboxUploadHost,
  clientId: string,
  registry: UploadRegistry = outboxUploads,
): Promise<OutboxUploadOutcome> {
  const current = () =>
    host.active() ? findOutboxEntry(host.entries(), clientId) : null;
  const pending = current()?.pending_file;
  if (!pending) return { result: "dropped" };

  try {
    const media = await registry.run(clientId, async (onProgress) => {
      const blob = await host.loadBlob(clientId);
      if (!blob) throw new MissingFileError();
      const file = new File([blob], pending.name, {
        type: pending.mime_type || blob.type || "application/octet-stream",
      });
      return host.upload(file, {
        kind: pending.kind,
        viewOnce: pending.view_once,
        ...(pending.voice_note ? { voiceNote: true } : {}),
        ...(typeof pending.duration_ms === "number"
          ? { durationMs: pending.duration_ms }
          : {}),
        ...(pending.waveform && pending.waveform.length > 0
          ? { waveform: pending.waveform }
          : {}),
        onProgress,
      });
    });
    const entry = current();
    if (!entry) {
      // Discarded for good; a workspace that took over still needs the result.
      if (host.active()) registry.forget(clientId);
      return { result: "dropped" };
    }
    host.commit(markOutboxUploaded(host.entries(), clientId, media));
    registry.forget(clientId);
    return { result: "uploaded", entry, media };
  } catch (error) {
    const entry = current();
    if (!entry) return { result: "dropped" };
    if (error instanceof MissingFileError) {
      host.commit(markOutboxFailed(host.entries(), clientId, "media_missing"));
      return { result: "missing", entry };
    }
    const code = sendFailureCode(error);
    const result = outboxFailureDisposition(
      classifySendFailure(error),
      entry.attempts,
    );
    const mark =
      result === "fail"
        ? markOutboxFailed
        : result === "pause"
          ? markOutboxPaused
          : markOutboxRetry;
    host.commit(mark(host.entries(), clientId, code));
    return { result, entry, code, error };
  }
}

class MissingFileError extends Error {}

/** Discard unsent entries for good, and let what waited behind them go out. */
export function discardOutboxEntries(
  host: Pick<OutboxUploadHost, "entries" | "commit"> & {
    deleteBlob: (clientId: string) => void;
    flush: () => void;
  },
  message: { id: string; client_id?: string | null },
): boolean {
  const clientId = message.client_id || message.id;
  const doomed = host
    .entries()
    .filter(
      (entry) => entry.temporary_id === message.id || entry.client_id === clientId,
    );
  if (doomed.length === 0) return false;
  const ids = new Set(doomed.map((entry) => entry.client_id));
  host.commit(host.entries().filter((entry) => !ids.has(entry.client_id)));
  for (const id of ids) host.deleteBlob(id);
  host.flush();
  return true;
}

/** What to say when an upload will be tried again later. */
export function uploadRetryNotice(
  error: unknown,
  online: boolean,
): "outbox.noConnection" | "outbox.uploadRetry" {
  return !online || isConnectionFailure(error)
    ? "outbox.noConnection"
    : "outbox.uploadRetry";
}
