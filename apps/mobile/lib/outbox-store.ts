/**
 * Persistent, user-scoped outbox store.
 *
 * Entries live as one JSON document per account under
 * `ppipac.outbox.v1:<userId>` in the SQLite-backed kv store, and each entry's
 * media bytes are copied into the document directory under
 * `outbox/<entryId>/<fileName>` before the composer clears its draft. Every
 * mutation (enqueue, runner updates, removals, clearUser, clearAll, orphan GC)
 * is serialized through one write queue, so an in-flight persist can never
 * resurrect a queue that was just cleared. Persistence retries transient write
 * failures and exposes the last error instead of swallowing it silently.
 *
 * Pure module: the kv store, filesystem and clock are injected, so tests can
 * run it in Node without Expo native modules.
 */

import type { MediaKind, MediaRef } from "@ppipac/contracts";

import { translateCurrent } from "./i18n/locales";
import { createClientId } from "./message-cache";
import { normalizeWaveformPeaks } from "./recording";
import {
  enqueueOutboxEntry,
  outboxCounts,
  removeOutboxEntry,
  resetStaleOutboxEntries,
  type EnqueueOptions,
  type OutboxCounts,
  type OutboxEntry,
  type OutboxEntryInput,
  type OutboxEnqueueResult,
  type OutboxMedia,
  type OutboxMediaInput,
} from "./outbox";

export const OUTBOX_KEY_PREFIX = "ppipac.outbox.v1:";
export const OUTBOX_STORAGE_VERSION = 1;

export function outboxStorageKey(userId: string): string {
  return `${OUTBOX_KEY_PREFIX}${userId}`;
}

export interface OutboxKv {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys?(): Promise<readonly string[]>;
}

export interface OutboxFs {
  ensureDir(path: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  exists(uri: string): Promise<boolean>;
  remove(uri: string): Promise<void>;
  /** Optional byte size lookup; falls back to asset metadata. */
  size?(uri: string): Promise<number | null>;
  /** Optional directory listing (names) used by the startup orphan GC. */
  list?(uri: string): Promise<readonly string[]>;
}

export class OutboxStoreError extends Error {
  readonly code:
    | "media_missing"
    | "media_copy_failed"
    | "quota_entries"
    | "quota_bytes"
    | "persist_failed"
    | "read_failed";

  constructor(
    code: OutboxStoreError["code"],
    message: string,
  ) {
    super(message);
    this.name = "OutboxStoreError";
    this.code = code;
  }
}

export interface OutboxStoreOptions {
  kv: OutboxKv;
  fs: OutboxFs;
  /** Document-directory base (`.../outbox/`), or null on web/cache-only. */
  outboxDir: string | null;
  now?: () => number;
  /** Called on a non-recoverable storage write failure (never with content). */
  logError?: (error: unknown) => void;
}

export interface OutboxStateSnapshot {
  version: number;
  entries: OutboxEntry[];
}

export interface OutboxOrphanGcResult {
  removedDirs: number;
  removedFiles: number;
}

export interface OutboxStore {
  readonly outboxDir: string | null;
  loadUser(userId: string): Promise<OutboxEntry[]>;
  isLoaded(userId: string): boolean;
  getEntries(userId: string): OutboxEntry[];
  getEntry(userId: string, entryId: string): OutboxEntry | null;
  getCounts(userId: string): OutboxCounts;
  subscribe(listener: () => void): () => void;
  subscribeCount(listener: () => void): () => void;
  enqueueEntry(
    userId: string,
    input: Omit<OutboxEntryInput, "id" | "user_id" | "media"> & {
      id?: string;
      media?: OutboxMedia[];
    },
    mediaInputs?: readonly OutboxMediaInput[],
    options?: EnqueueOptions,
  ): Promise<OutboxEnqueueResult>;
  mutate(
    userId: string,
    transform: (entries: readonly OutboxEntry[]) => OutboxEntry[],
  ): Promise<OutboxEntry[]>;
  replaceEntry(userId: string, entry: OutboxEntry): Promise<OutboxEntry[]>;
  removeEntry(
    userId: string,
    entryId: string,
    options?: { deleteMedia?: boolean },
  ): Promise<OutboxEntry[]>;
  clearUser(userId: string): Promise<void>;
  clearAll(): Promise<void>;
  /** Last storage write error for a user, or null when writes succeeded. */
  getPersistError(userId: string): unknown | null;
  /** Retry the last failed write (or pending clear) for one user. */
  retryPersist(userId: string): Promise<boolean>;
  /** Remove outbox directories/files not referenced by any stored entry. */
  cleanupOrphans(): Promise<OutboxOrphanGcResult>;
  mediaFileExists(media: OutboxMedia): Promise<boolean>;
  deleteEntryMedia(entryId: string): Promise<void>;
  knownUserIds(): string[];
}

function parseStored(raw: string | null): OutboxEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter(isOutboxEntryShape).map(cloneEntry);
    }
    if (parsed && typeof parsed === "object") {
      const entries = (parsed as { entries?: unknown }).entries;
      if (Array.isArray(entries)) {
        return entries.filter(isOutboxEntryShape).map(cloneEntry);
      }
    }
  } catch {
    // A corrupt outbox document is not worth crashing the app over.
  }
  return [];
}

function isOutboxEntryShape(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<OutboxEntry>;
  return (
    typeof entry.id === "string" &&
    typeof entry.client_id === "string" &&
    typeof entry.user_id === "string" &&
    typeof entry.chat_id === "string" &&
    typeof entry.created_at === "number" &&
    typeof entry.attempts === "number" &&
    typeof entry.status === "string" &&
    Boolean(entry.body && typeof entry.body === "object") &&
    Array.isArray(entry.media)
  );
}

function cloneEntry(entry: OutboxEntry): OutboxEntry {
  return {
    ...entry,
    body: {
      ...entry.body,
      ...(entry.body.mentions ? { mentions: [...entry.body.mentions] } : {}),
      ...(entry.body.poll
        ? { poll: { ...entry.body.poll, options: [...entry.body.poll.options] } }
        : {}),
    },
    media: entry.media.map((item) => ({
      ...item,
      ...(item.media_ref ? { media_ref: { ...item.media_ref } } : {}),
    })),
  };
}

function safeFileName(name: string, fallback: string): string {
  const base = (name || fallback || "file")
    .replace(/^.*[\\/]/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(-80);
  return base || fallback || "file";
}

function defaultFileNameForMime(mime: string): string {
  if (mime.startsWith("image/")) return "photo.jpg";
  if (mime.startsWith("video/")) return "video.mp4";
  if (mime.startsWith("audio/")) return "audio.m4a";
  return "file.bin";
}

function resolveKind(input: OutboxMediaInput): MediaKind | "voice" {
  if (input.kind === "voice") return "voice";
  if (input.media_ref?.kind) return input.media_ref.kind;
  return input.kind;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createOutboxStore(options: OutboxStoreOptions): OutboxStore {
  const { kv, fs, outboxDir } = options;
  const now = options.now ?? (() => Date.now());
  const logError =
    options.logError ??
    (() => {
      // Never log message content or secrets; the last error is exposed via
      // getPersistError() for callers that need details.
      console.warn("[outbox] storage write failed");
    });
  const entriesByUser = new Map<string, OutboxEntry[]>();
  const persistErrors = new Map<string, unknown>();
  const pendingClears = new Set<string>();
  const failedLoads = new Set<string>();
  const epochs = new Map<string, number>();
  const listeners = new Set<() => void>();
  const countListeners = new Set<() => void>();
  let writeQueue: Promise<unknown> = Promise.resolve();

  function notify(): void {
    for (const listener of [...listeners]) listener();
    for (const listener of [...countListeners]) listener();
  }

  function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = writeQueue.then(task, task);
    writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function epochOf(userId: string): number {
    return epochs.get(userId) ?? 0;
  }

  function bumpEpoch(userId: string): void {
    epochs.set(userId, epochOf(userId) + 1);
  }

  async function persistWithRetry(
    userId: string,
    entries: readonly OutboxEntry[],
  ): Promise<boolean> {
    const payload: OutboxStateSnapshot = {
      version: OUTBOX_STORAGE_VERSION,
      entries: [...entries],
    };
    const text = JSON.stringify(payload);
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await kv.setItem(outboxStorageKey(userId), text);
        persistErrors.delete(userId);
        pendingClears.delete(userId);
        return true;
      } catch (cause) {
        lastError = cause;
        if (attempt < 2) await delay(10);
      }
    }
    persistErrors.set(userId, lastError);
    try {
      logError(lastError);
    } catch {
      // Logging must never break queue writes.
    }
    return false;
  }

  async function removeWithRetry(userId: string): Promise<boolean> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await kv.removeItem(outboxStorageKey(userId));
        persistErrors.delete(userId);
        pendingClears.delete(userId);
        return true;
      } catch (cause) {
        lastError = cause;
        if (attempt < 2) await delay(10);
      }
    }
    persistErrors.set(userId, lastError);
    pendingClears.add(userId);
    try {
      logError(lastError);
    } catch {
      // Logging must never break queue clears.
    }
    return false;
  }

  async function readStoredEntries(userId: string): Promise<OutboxEntry[]> {
    try {
      const raw = await kv.getItem(outboxStorageKey(userId));
      return parseStored(raw);
    } catch (cause) {
      persistErrors.set(userId, cause);
      try {
        logError(cause);
      } catch {
        // Ignore.
      }
      return [];
    }
  }

  /** Must run inside enqueueWrite. */
  async function ensureLoadedInTask(userId: string): Promise<OutboxEntry[]> {
    const existing = entriesByUser.get(userId);
    if (existing) return existing;
    const epoch = epochOf(userId);
    let raw: string | null;
    try {
      raw = await kv.getItem(outboxStorageKey(userId));
      if (failedLoads.has(userId)) {
        failedLoads.delete(userId);
        persistErrors.delete(userId);
      }
    } catch (cause) {
      // Never cache an empty queue on a transient read error: that would let
      // the next write overwrite the stored queue or let GC delete its media.
      failedLoads.add(userId);
      persistErrors.set(userId, cause);
      try {
        logError(cause);
      } catch {
        // Ignore.
      }
      throw new OutboxStoreError(
        "read_failed",
        translateCurrent("offline.outboxLoadFailed"),
      );
    }
    if (epochOf(userId) !== epoch) {
      return entriesByUser.get(userId) ?? [];
    }
    const parsed = parseStored(raw);
    const reset = resetStaleOutboxEntries(parsed);
    entriesByUser.set(userId, reset);
    if (raw !== null && reset !== parsed) {
      await persistWithRetry(userId, reset);
    }
    return reset;
  }

  function loadUser(userId: string): Promise<OutboxEntry[]> {
    return enqueueWrite(async () => {
      const before = entriesByUser.has(userId);
      const entries = await ensureLoadedInTask(userId);
      if (!before) notify();
      return entries;
    });
  }

  /**
   * Roll back to the last stable state after a failed persist, but never
   * leave a live FIFO head stuck in uploading/sending: those are transient
   * runner states and become queued again (the next retryPersist writes them).
   */
  function rollbackEntries(entries: readonly OutboxEntry[]): OutboxEntry[] {
    return resetStaleOutboxEntries(entries);
  }

  function getEntries(userId: string): OutboxEntry[] {
    return entriesByUser.get(userId) ?? [];
  }

  function getEntry(userId: string, entryId: string): OutboxEntry | null {
    return getEntries(userId).find((entry) => entry.id === entryId) ?? null;
  }

  function getCounts(userId: string): OutboxCounts {
    return outboxCounts(getEntries(userId));
  }

  function entryDir(entryId: string): string | null {
    if (!outboxDir) return null;
    const base = outboxDir.endsWith("/") ? outboxDir : `${outboxDir}/`;
    return `${base}${entryId}/`;
  }

  async function deleteEntryMedia(entryId: string): Promise<void> {
    const dir = entryDir(entryId);
    if (!dir) return;
    try {
      await fs.remove(dir);
    } catch {
      // Media cleanup is best effort; the entry itself is gone from the queue.
    }
  }

  async function mediaFileExists(media: OutboxMedia): Promise<boolean> {
    if (media.uploaded_media_id || media.media_ref?.id) return true;
    if (!media.local_uri) return false;
    try {
      return await fs.exists(media.local_uri);
    } catch {
      return false;
    }
  }

  async function persistMediaInputs(
    entryId: string,
    inputs: readonly OutboxMediaInput[],
  ): Promise<OutboxMedia[]> {
    const result: OutboxMedia[] = [];
    let createdDir = false;
    try {
      for (const input of inputs) {
        const kind = resolveKind(input);
        const convertFlag = input.convert_images_to_jpeg
          ? { convert_images_to_jpeg: true }
          : {};
        const uploadedId = input.uploaded_media_id ?? input.media_ref?.id;
        if (uploadedId) {
          const ref: MediaRef | undefined = input.media_ref ?? undefined;
          result.push({
            file_name:
              input.file_name ??
              input.media_ref?.file_name ??
              `${uploadedId}`,
            mime:
              input.mime ??
              input.media_ref?.mime_type ??
              "application/octet-stream",
            local_uri: "",
            kind,
            view_once: input.view_once ?? input.media_ref?.view_once ?? undefined,
            voice_note:
              input.voice_note ?? input.media_ref?.voice_note ?? undefined,
            width: input.width ?? input.media_ref?.width ?? undefined,
            height: input.height ?? input.media_ref?.height ?? undefined,
            ...(typeof input.duration_ms === "number"
              ? { duration_ms: input.duration_ms }
              : input.media_ref?.duration_ms != null
                ? { duration_ms: input.media_ref.duration_ms }
                : {}),
            ...(normalizeWaveformPeaks(
              input.waveform ?? input.media_ref?.waveform,
            ).length > 0
              ? {
                  waveform: normalizeWaveformPeaks(
                    input.waveform ?? input.media_ref?.waveform,
                  ),
                }
              : {}),
            uploaded_media_id: uploadedId,
            ...(ref ? { media_ref: ref } : {}),
            size_bytes: input.size_bytes ?? input.media_ref?.size_bytes ?? 0,
            ...convertFlag,
          });
          continue;
        }
        const asset = input.asset;
        if (!asset || !asset.uri) {
          throw new OutboxStoreError(
            "media_missing",
            translateCurrent("offline.outboxMediaMissing"),
          );
        }
        const fileName = safeFileName(
          input.file_name ?? asset.name,
          defaultFileNameForMime(input.mime ?? asset.type ?? ""),
        );
        const mime = input.mime ?? asset.type ?? "application/octet-stream";
        const waveform = normalizeWaveformPeaks(input.waveform ?? asset.waveform);
        const dir = entryDir(entryId);
        if (!dir) {
          // Web/cache-only fallback: the asset URI stays valid for this run.
          result.push({
            file_name: fileName,
            mime,
            local_uri: asset.uri,
            kind,
            ...(input.view_once ? { view_once: true } : {}),
            ...(input.voice_note ? { voice_note: true } : {}),
            ...(typeof (input.width ?? asset.width) === "number"
              ? { width: input.width ?? asset.width }
              : {}),
            ...(typeof (input.height ?? asset.height) === "number"
              ? { height: input.height ?? asset.height }
              : {}),
            ...(typeof (input.duration_ms ?? asset.durationMs) === "number"
              ? { duration_ms: input.duration_ms ?? asset.durationMs }
              : {}),
            ...(waveform.length > 0 ? { waveform } : {}),
            size_bytes: input.size_bytes ?? asset.size ?? 0,
            ...convertFlag,
          });
          continue;
        }
        try {
          if (!createdDir) {
            await fs.ensureDir(dir);
            createdDir = true;
          }
          const target = `${dir}${fileName}`;
          await fs.copy(asset.uri, target);
          let size = input.size_bytes ?? asset.size;
          if (size === undefined && fs.size) {
            try {
              size = (await fs.size(target)) ?? undefined;
            } catch {
              size = undefined;
            }
          }
          result.push({
            file_name: fileName,
            mime,
            local_uri: target,
            kind,
            ...(input.view_once ? { view_once: true } : {}),
            ...(input.voice_note ? { voice_note: true } : {}),
            ...(typeof (input.width ?? asset.width) === "number"
              ? { width: input.width ?? asset.width }
              : {}),
            ...(typeof (input.height ?? asset.height) === "number"
              ? { height: input.height ?? asset.height }
              : {}),
            ...(typeof (input.duration_ms ?? asset.durationMs) === "number"
              ? { duration_ms: input.duration_ms ?? asset.durationMs }
              : {}),
            ...(waveform.length > 0 ? { waveform } : {}),
            ...(typeof size === "number" ? { size_bytes: size } : {}),
            ...convertFlag,
          });
        } catch (cause) {
          if (cause instanceof OutboxStoreError) throw cause;
          throw new OutboxStoreError(
            "media_missing",
            translateCurrent("offline.outboxMediaMissing"),
          );
        }
      }
      return result;
    } catch (cause) {
      if (createdDir) {
        const dir = entryDir(entryId);
        if (dir) {
          try {
            await fs.remove(dir);
          } catch {
            // Ignore cleanup failure after a failed copy.
          }
        }
      }
      throw cause;
    }
  }

  async function cleanupOrphans(): Promise<OutboxOrphanGcResult> {
    const stats: OutboxOrphanGcResult = { removedDirs: 0, removedFiles: 0 };
    const listDir = fs.list ? fs.list.bind(fs) : null;
    if (!outboxDir || !listDir) return stats;
    return enqueueWrite(async () => {
      // Do not delete anything while a user's queue failed to load.
      if (failedLoads.size > 0) return stats;
      if (!kv.getAllKeys) return stats;
      let keys: readonly string[];
      try {
        keys = await kv.getAllKeys();
      } catch (cause) {
        try {
          logError(cause);
        } catch {
          // Ignore.
        }
        return stats;
      }
      const base = outboxDir.endsWith("/") ? outboxDir : `${outboxDir}/`;
      const refs = new Map<string, Set<string>>();
      const addEntries = (entries: readonly OutboxEntry[]) => {
        for (const entry of entries) {
          if (!refs.has(entry.id)) refs.set(entry.id, new Set());
          const names = refs.get(entry.id)!;
          for (const media of entry.media) {
            if (!media.local_uri.startsWith(base)) continue;
            const rel = media.local_uri.slice(base.length);
            const slash = rel.indexOf("/");
            if (slash <= 0) continue;
            if (rel.slice(0, slash) !== entry.id) continue;
            const name = rel.slice(slash + 1);
            if (name) names.add(name);
          }
        }
      };
      for (const entries of entriesByUser.values()) addEntries(entries);
      for (const key of keys) {
        if (!key.startsWith(OUTBOX_KEY_PREFIX)) continue;
        const userId = key.slice(OUTBOX_KEY_PREFIX.length);
        if (entriesByUser.has(userId)) continue;
        let raw: string | null = null;
        try {
          raw = await kv.getItem(key);
        } catch (cause) {
          // A read error makes the referenced-media set incomplete: abort GC.
          try {
            logError(cause);
          } catch {
            // Ignore.
          }
          return stats;
        }
        addEntries(parseStored(raw));
      }
      let top: readonly string[];
      try {
        top = await listDir(base);
      } catch {
        // No outbox directory yet (or unreadable): nothing safe to remove.
        return stats;
      }
      for (const rawName of top) {
        const name = rawName.replace(/\/+$/, "").split("/").pop() ?? "";
        if (!name) continue;
        const dirUri = `${base}${name}/`;
        const expected = refs.get(name);
        if (!expected) {
          // Unknown directory or stray file at the outbox root.
          try {
            const children = await listDir(dirUri);
            void children;
            await fs.remove(dirUri);
            stats.removedDirs += 1;
          } catch {
            await fs.remove(`${base}${name}`).catch(() => undefined);
            stats.removedFiles += 1;
          }
          continue;
        }
        let children: readonly string[] = [];
        try {
          children = await listDir(dirUri);
        } catch {
          continue;
        }
        for (const child of children) {
          const fileName = child.replace(/\/+$/, "").split("/").pop() ?? "";
          if (!fileName) continue;
          if (expected.has(fileName)) continue;
          await fs.remove(`${dirUri}${fileName}`).catch(() => undefined);
          stats.removedFiles += 1;
        }
        if (expected.size === 0) {
          await fs.remove(dirUri).catch(() => undefined);
          stats.removedDirs += 1;
        } else {
          const remaining = await listDir(dirUri).catch(() => [] as readonly string[]);
          if (remaining.length === 0) {
            // Referenced file disappeared; leave the empty dir for diagnostics?
            // Remove an empty orphaned directory only when it held no expected
            // files at all (handled above), so missing-file failures stay clear.
          }
        }
      }
      return stats;
    });
  }

  return {
    outboxDir,

    loadUser,

    isLoaded(userId: string): boolean {
      return entriesByUser.has(userId);
    },

    getEntries,
    getEntry,
    getCounts,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    subscribeCount(listener: () => void): () => void {
      countListeners.add(listener);
      return () => {
        countListeners.delete(listener);
      };
    },

    async enqueueEntry(
      userId,
      input,
      mediaInputs = [],
      enqueueOptions = {},
    ): Promise<OutboxEnqueueResult> {
      await loadUser(userId);
      const current = getEntries(userId);
      const clientId =
        (input.client_id ?? "").trim() ||
        (input.body.client_id ?? "").trim();
      if (clientId) {
        const existing = current.find(
          (entry) => entry.client_id.trim() === clientId,
        );
        if (existing) {
          return {
            entries: current,
            entry: existing,
            duplicate: "client_id",
          };
        }
      }
      const previewMedia: OutboxMedia[] = mediaInputs.map((item) => {
        const uploadedId = item.uploaded_media_id ?? item.media_ref?.id;
        const size = item.size_bytes ?? item.asset?.size ?? 0;
        const waveform = normalizeWaveformPeaks(
          item.waveform ?? item.asset?.waveform ?? item.media_ref?.waveform,
        );
        return {
          file_name:
            item.file_name ?? item.asset?.name ?? item.media_ref?.file_name ?? "",
          mime: item.mime ?? item.asset?.type ?? item.media_ref?.mime_type ?? "",
          local_uri: "",
          kind: resolveKind(item),
          ...(typeof uploadedId === "string"
            ? { uploaded_media_id: uploadedId }
            : {}),
          ...(item.media_ref ? { media_ref: item.media_ref } : {}),
          ...(Number.isFinite(size) && size > 0 ? { size_bytes: size } : {}),
          ...(waveform.length > 0 ? { waveform } : {}),
          ...(item.convert_images_to_jpeg
            ? { convert_images_to_jpeg: true }
            : {}),
        };
      });
      const precheck = enqueueOutboxEntry(
        current,
        {
          ...input,
          id: input.id ?? "precheck",
          user_id: userId,
          media: previewMedia,
        },
        {
          ...enqueueOptions,
          now: enqueueOptions.now ?? now(),
        },
      );
      if (precheck.duplicate || precheck.reason) return precheck;
      const entryId = input.id?.trim() || createClientId();
      const epoch = epochOf(userId);
      const media =
        mediaInputs.length > 0
          ? await persistMediaInputs(entryId, mediaInputs)
          : (input.media ?? []).map((item) => ({
              ...item,
              ...(item.media_ref ? { media_ref: { ...item.media_ref } } : {}),
            }));
      return enqueueWrite(async () => {
        if (epochOf(userId) !== epoch) {
          // The account was cleared/signed out while files were copying.
          if (mediaInputs.length > 0) await deleteEntryMedia(entryId);
          return {
            entries: getEntries(userId),
            entry: null,
            duplicate: null,
          };
        }
        const latest = await ensureLoadedInTask(userId);
        const result = enqueueOutboxEntry(
          latest,
          {
            ...input,
            id: entryId,
            user_id: userId,
            media,
          },
          {
            ...enqueueOptions,
            now: enqueueOptions.now ?? now(),
          },
        );
        if (!result.entry || result.duplicate || result.reason) {
          if (mediaInputs.length > 0) await deleteEntryMedia(entryId);
          return result;
        }
        entriesByUser.set(userId, result.entries);
        const ok = await persistWithRetry(userId, result.entries);
        if (!ok) {
          // Keep memory and storage consistent: roll the new entry back so
          // the composer/draft path reports the failure and can retry.
          entriesByUser.set(userId, rollbackEntries(latest));
          if (mediaInputs.length > 0) await deleteEntryMedia(entryId);
          throw new OutboxStoreError(
            "persist_failed",
            translateCurrent("offline.outboxPersistFailed"),
          );
        }
        notify();
        return result;
      });
    },

    mutate(userId, transform) {
      return enqueueWrite(async () => {
        const current = await ensureLoadedInTask(userId);
        const next = transform(current);
        if (next === current) return current;
        entriesByUser.set(userId, next);
        const ok = await persistWithRetry(userId, next);
        if (!ok) {
          entriesByUser.set(userId, rollbackEntries(current));
          throw new OutboxStoreError(
            "persist_failed",
            translateCurrent("offline.outboxPersistFailed"),
          );
        }
        notify();
        return next;
      });
    },

    replaceEntry(userId, entry) {
      return enqueueWrite(async () => {
        const current = await ensureLoadedInTask(userId);
        const index = current.findIndex((item) => item.id === entry.id);
        if (index === -1) return current;
        const next = [...current];
        next[index] = entry;
        entriesByUser.set(userId, next);
        const ok = await persistWithRetry(userId, next);
        if (!ok) {
          entriesByUser.set(userId, rollbackEntries(current));
          throw new OutboxStoreError(
            "persist_failed",
            translateCurrent("offline.outboxPersistFailed"),
          );
        }
        notify();
        return next;
      });
    },

    removeEntry(userId, entryId, removeOptions = {}) {
      return enqueueWrite(async () => {
        const current = await ensureLoadedInTask(userId);
        const updated = removeOutboxEntry(current, entryId);
        if (updated === current) return current;
        entriesByUser.set(userId, updated);
        const ok = await persistWithRetry(userId, updated);
        if (!ok) {
          entriesByUser.set(userId, rollbackEntries(current));
          throw new OutboxStoreError(
            "persist_failed",
            translateCurrent("offline.outboxPersistFailed"),
          );
        }
        if (removeOptions.deleteMedia !== false) {
          await deleteEntryMedia(entryId);
        }
        notify();
        return updated;
      });
    },

    clearUser(userId) {
      return enqueueWrite(async () => {
        bumpEpoch(userId);
        const entries =
          entriesByUser.get(userId) ?? (await readStoredEntries(userId));
        entriesByUser.delete(userId);
        failedLoads.delete(userId);
        await removeWithRetry(userId);
        for (const entry of entries) await deleteEntryMedia(entry.id);
        notify();
      });
    },

    clearAll() {
      return enqueueWrite(async () => {
        const keys = kv.getAllKeys
          ? await kv.getAllKeys().catch(() => [] as readonly string[])
          : [];
        const users = new Set<string>([...entriesByUser.keys()]);
        for (const key of keys) {
          if (key.startsWith(OUTBOX_KEY_PREFIX)) {
            users.add(key.slice(OUTBOX_KEY_PREFIX.length));
          }
        }
        for (const userId of users) bumpEpoch(userId);
        entriesByUser.clear();
        failedLoads.clear();
        for (const userId of users) await removeWithRetry(userId);
        if (outboxDir) {
          try {
            await fs.remove(outboxDir);
          } catch {
            // A folder cleanup failure must not block sign-out; orphan GC
            // retries on the next boot.
          }
        }
        notify();
      });
    },

    getPersistError(userId: string): unknown | null {
      return persistErrors.get(userId) ?? null;
    },

    retryPersist(userId: string): Promise<boolean> {
      return enqueueWrite(async () => {
        if (pendingClears.has(userId)) return removeWithRetry(userId);
        if (!entriesByUser.has(userId)) {
          // Never delete the stored queue just because it has not been loaded;
          // retry the read instead (load already resets stale sending rows).
          try {
            await ensureLoadedInTask(userId);
            notify();
            return true;
          } catch {
            return false;
          }
        }
        const current = getEntries(userId);
        const sanitized = resetStaleOutboxEntries(current);
        if (sanitized !== current) entriesByUser.set(userId, sanitized);
        const ok = await persistWithRetry(userId, sanitized);
        if (ok && sanitized !== current) notify();
        return ok;
      });
    },

    cleanupOrphans,
    mediaFileExists,
    deleteEntryMedia,

    knownUserIds(): string[] {
      return [...entriesByUser.keys()];
    },
  };
}
