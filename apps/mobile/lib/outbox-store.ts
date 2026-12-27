/**
 * Persistent, user-scoped outbox store.
 *
 * Entries live as one JSON document per account under
 * `ppipac.outbox.v1:<userId>` in the SQLite-backed kv store, and each entry's
 * media bytes are copied into the document directory under
 * `outbox/<entryId>/<fileName>` before the composer clears its draft. All
 * writes are serialized through one queue and subscribers are notified after
 * the in-memory snapshot changes, so the runner and the UI always see the same
 * state.
 *
 * Pure module: the kv store, filesystem and clock are injected, so tests can
 * run it in Node without Expo native modules.
 */

import { translateCurrent } from "./i18n/locales";
import { createClientId } from "./message-cache";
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
import type { MediaKind, MediaRef } from "@ppipac/contracts";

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
}

export class OutboxStoreError extends Error {
  readonly code:
    | "media_missing"
    | "media_copy_failed"
    | "quota_entries"
    | "quota_bytes";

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
}

export interface OutboxStateSnapshot {
  version: number;
  entries: OutboxEntry[];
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
  mediaFileExists(media: OutboxMedia): Promise<boolean>;
  deleteEntryMedia(entryId: string): Promise<void>;
  knownUserIds(): string[];
}

export function createOutboxStore(options: OutboxStoreOptions): OutboxStore {
  const { kv, fs, outboxDir } = options;
  const now = options.now ?? (() => Date.now());
  const entriesByUser = new Map<string, OutboxEntry[]>();
  const loads = new Map<string, Promise<OutboxEntry[]>>();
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

  async function persist(userId: string): Promise<void> {
    const entries = entriesByUser.get(userId) ?? [];
    const payload: OutboxStateSnapshot = {
      version: OUTBOX_STORAGE_VERSION,
      entries,
    };
    try {
      await kv.setItem(outboxStorageKey(userId), JSON.stringify(payload));
    } catch {
      // A storage failure must not lose the in-memory queue for this run.
    }
  }

  async function loadUser(userId: string): Promise<OutboxEntry[]> {
    const existing = entriesByUser.get(userId);
    if (existing) return existing;
    const inflight = loads.get(userId);
    if (inflight) return inflight;
    const promise = (async () => {
      let raw: string | null = null;
      try {
        raw = await kv.getItem(outboxStorageKey(userId));
      } catch {
        raw = null;
      }
      const parsed = parseStored(raw);
      const reset = resetStaleOutboxEntries(parsed);
      entriesByUser.set(userId, reset);
      if (raw !== null && reset !== parsed) {
        await persist(userId);
      }
      notify();
      return reset;
    })();
    loads.set(userId, promise);
    try {
      return await promise;
    } finally {
      loads.delete(userId);
    }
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
        const uploadedId = input.uploaded_media_id ?? input.media_ref?.id;
        if (uploadedId) {
          const ref: MediaRef | undefined =
            input.media_ref ?? undefined;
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
            voice_note: input.voice_note ?? input.media_ref?.voice_note ?? undefined,
            width: input.width ?? input.media_ref?.width ?? undefined,
            height: input.height ?? input.media_ref?.height ?? undefined,
            ...(typeof input.duration_ms === "number"
              ? { duration_ms: input.duration_ms }
              : input.media_ref?.duration_ms != null
                ? { duration_ms: input.media_ref.duration_ms }
                : {}),
            uploaded_media_id: uploadedId,
            ...(ref ? { media_ref: ref } : {}),
            size_bytes: input.size_bytes ?? input.media_ref?.size_bytes ?? 0,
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
        const dir = entryDir(entryId);
        if (!dir) {
          // Web/cache-only fallback: the asset URI stays valid for this run.
          result.push({
            file_name: fileName,
            mime,
            local_uri: asset.uri,
            kind,
            view_once: input.view_once,
            voice_note: input.voice_note,
            width: input.width ?? asset.width,
            height: input.height ?? asset.height,
            duration_ms: input.duration_ms ?? asset.durationMs,
            size_bytes: input.size_bytes ?? asset.size ?? 0,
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
            ...(typeof size === "number" ? { size_bytes: size } : {}),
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
        return {
          file_name: item.file_name ?? item.asset?.name ?? item.media_ref?.file_name ?? "",
          mime: item.mime ?? item.asset?.type ?? item.media_ref?.mime_type ?? "",
          local_uri: "",
          kind: resolveKind(item),
          ...(typeof uploadedId === "string" ? { uploaded_media_id: uploadedId } : {}),
          ...(item.media_ref ? { media_ref: item.media_ref } : {}),
          ...(Number.isFinite(size) && size > 0 ? { size_bytes: size } : {}),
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
      const media =
        mediaInputs.length > 0
          ? await persistMediaInputs(entryId, mediaInputs)
          : (input.media ?? []).map((item) => ({
              ...item,
              ...(item.media_ref ? { media_ref: { ...item.media_ref } } : {}),
            }));
      return enqueueWrite(async () => {
        const latest = getEntries(userId);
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
        await persist(userId);
        notify();
        return result;
      });
    },

    mutate(userId, transform) {
      return enqueueWrite(async () => {
        if (!entriesByUser.has(userId)) {
          await loadUser(userId);
        }
        const current = getEntries(userId);
        const next = transform(current);
        if (next !== current) {
          entriesByUser.set(userId, next);
          await persist(userId);
          notify();
        }
        return getEntries(userId);
      });
    },

    async replaceEntry(userId, entry) {
      return enqueueWrite(async () => {
        if (!entriesByUser.has(userId)) await loadUser(userId);
        const current = getEntries(userId);
        const index = current.findIndex((item) => item.id === entry.id);
        if (index === -1) return current;
        const next = [...current];
        next[index] = entry;
        entriesByUser.set(userId, next);
        await persist(userId);
        notify();
        return next;
      });
    },

    async removeEntry(userId, entryId, removeOptions = {}) {
      const next = await enqueueWrite(async () => {
        if (!entriesByUser.has(userId)) await loadUser(userId);
        const current = getEntries(userId);
        const updated = removeOutboxEntry(current, entryId);
        if (updated === current) return current;
        entriesByUser.set(userId, updated);
        await persist(userId);
        notify();
        return updated;
      });
      if (removeOptions.deleteMedia !== false) {
        await deleteEntryMedia(entryId);
      }
      return next;
    },

    async clearUser(userId) {
      const entries = getEntries(userId);
      entriesByUser.delete(userId);
      try {
        await kv.removeItem(outboxStorageKey(userId));
      } catch {
        // Ignore: memory is cleared and the next load will overwrite.
      }
      for (const entry of entries) await deleteEntryMedia(entry.id);
      notify();
    },

    async clearAll() {
      const keys = kv.getAllKeys ? await kv.getAllKeys().catch(() => []) : [];
      const users = new Set<string>([...entriesByUser.keys()]);
      for (const key of keys) {
        if (!key.startsWith(OUTBOX_KEY_PREFIX)) continue;
        users.add(key.slice(OUTBOX_KEY_PREFIX.length));
      }
      for (const userId of users) {
        try {
          await kv.removeItem(outboxStorageKey(userId));
        } catch {
          // Ignore.
        }
      }
      entriesByUser.clear();
      if (outboxDir) {
        try {
          await fs.remove(outboxDir);
        } catch {
          // Ignore.
        }
      }
      notify();
    },

    mediaFileExists,
    deleteEntryMedia,

    knownUserIds(): string[] {
      return [...entriesByUser.keys()];
    },
  };
}
