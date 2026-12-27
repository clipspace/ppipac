import { describe, expect, it, vi } from "vitest";

import {
  OUTBOX_MAX_BYTES,
  type OutboxMediaInput,
} from "./outbox";
import {
  OUTBOX_KEY_PREFIX,
  OutboxStoreError,
  createOutboxStore,
  outboxStorageKey,
  type OutboxFs,
  type OutboxKv,
  type OutboxStoreOptions,
} from "./outbox-store";

function memoryKv(): OutboxKv & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
    async getAllKeys() {
      return [...data.keys()];
    },
  };
}

interface FakeFs extends OutboxFs {
  files: Map<string, string>;
  dirs: Set<string>;
  operations: string[];
}

function memoryFs(seed: Record<string, string> = {}): FakeFs {
  const files = new Map<string, string>(Object.entries(seed));
  const dirs = new Set<string>();
  const operations: string[] = [];
  return {
    files,
    dirs,
    operations,
    async ensureDir(path) {
      operations.push(`mkdir:${path}`);
      dirs.add(path);
    },
    async copy(from, to) {
      operations.push(`copy:${from}->${to}`);
      const content = files.get(from);
      if (content === undefined) throw new Error("source missing");
      files.set(to, content);
    },
    async exists(uri) {
      return files.has(uri) || dirs.has(uri);
    },
    async remove(uri) {
      operations.push(`remove:${uri}`);
      for (const key of [...files.keys()]) {
        if (key === uri || key.startsWith(uri)) files.delete(key);
      }
      for (const key of [...dirs]) {
        if (key === uri || key.startsWith(uri)) dirs.delete(key);
      }
    },
    async size(uri) {
      return files.get(uri)?.length ?? null;
    },
    async list(uri) {
      const normalized = uri.endsWith("/") ? uri : `${uri}/`;
      const children = new Set<string>();
      for (const key of files.keys()) {
        if (!key.startsWith(normalized)) continue;
        const rest = key.slice(normalized.length);
        if (rest && !rest.includes("/")) children.add(rest);
      }
      for (const dir of dirs) {
        if (!dir.startsWith(normalized)) continue;
        const rest = dir.slice(normalized.length).replace(/\/+$/, "");
        if (rest && !rest.includes("/")) children.add(rest);
      }
      if (children.size > 0) return [...children];
      if (dirs.has(uri) || dirs.has(normalized)) return [];
      if (files.has(uri)) throw new Error("not a directory");
      const anyChild =
        [...files.keys()].some((key) => key.startsWith(normalized)) ||
        [...dirs].some((dir) => dir.startsWith(normalized));
      if (anyChild) return [];
      throw new Error("not a directory");
    },
  };
}

function imageAsset(uri = "cache://photo.jpg", name = "photo.jpg") {
  return { uri, name, type: "image/jpeg", size: 100 };
}

function mediaInput(overrides: Partial<OutboxMediaInput> = {}): OutboxMediaInput {
  return {
    asset: imageAsset(),
    kind: "image",
    file_name: "photo.jpg",
    mime: "image/jpeg",
    size_bytes: 100,
    ...overrides,
  };
}

const OUTBOX_DIR = "file:///doc/outbox/";

function createStore<
  TKv extends OutboxKv = OutboxKv & { data: Map<string, string> },
>(
  kv: TKv = memoryKv() as unknown as TKv,
  fs = memoryFs({ "cache://photo.jpg": "x".repeat(100) }),
  extra: Partial<OutboxStoreOptions> = {},
) {
  const store = createOutboxStore({
    kv,
    fs,
    outboxDir: OUTBOX_DIR,
    now: () => 5_000,
    ...extra,
  });
  return { store, kv, fs };
}

describe("persistent outbox store", () => {
  it("persists entries per user and copies media into outbox/<entryId>/", async () => {
    const { store, kv, fs } = createStore();
    const result = await store.enqueueEntry(
      "u1",
      {
        id: "entry-1",
        client_id: "cid-1",
        chat_id: "chat-1",
        body: { client_id: "cid-1", text: "hi", reply_to: "m0" },
        optimistic_id: "local:1",
      },
      [mediaInput()],
    );
    expect(result.entry).not.toBeNull();
    expect(result.entry).toMatchObject({
      id: "entry-1",
      client_id: "cid-1",
      user_id: "u1",
      chat_id: "chat-1",
      status: "queued",
      optimistic_id: "local:1",
    });
    const target = `${OUTBOX_DIR}entry-1/photo.jpg`;
    expect(result.entry?.media[0]?.local_uri).toBe(target);
    expect(fs.files.get(target)).toBe("x".repeat(100));

    const raw = kv.data.get(outboxStorageKey("u1"));
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as {
      version: number;
      entries: Array<{ id: string; medium?: unknown }>;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.entries[0]?.id).toBe("entry-1");

    // A fresh store (app restart) loads the same queue from kv.
    const restarted = createOutboxStore({
      kv,
      fs,
      outboxDir: OUTBOX_DIR,
      now: () => 9_000,
    });
    const loaded = await restarted.loadUser("u1");
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.body.text).toBe("hi");
    expect(loaded[0]?.media[0]?.local_uri).toBe(target);
    expect(restarted.getEntries("u2")).toEqual([]);
  });

  it("resets stale uploading/sending entries to queued on load", async () => {
    const kv = memoryKv();
    kv.data.set(
      outboxStorageKey("u1"),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: "e1",
            client_id: "c1",
            user_id: "u1",
            chat_id: "chat",
            body: { text: "a" },
            media: [],
            created_at: 1,
            attempts: 0,
            status: "uploading",
          },
          {
            id: "e2",
            client_id: "c2",
            user_id: "u1",
            chat_id: "chat",
            body: { text: "b" },
            media: [],
            created_at: 2,
            attempts: 0,
            status: "sending",
            next_attempt_at: 999,
          },
        ],
      }),
    );
    const { store } = createStore(kv);
    const loaded = await store.loadUser("u1");
    expect(loaded.map((entry) => entry.status)).toEqual(["queued", "queued"]);
    expect(loaded[1]?.next_attempt_at).toBeUndefined();
    const persisted = JSON.parse(kv.data.get(outboxStorageKey("u1"))!);
    expect(persisted.entries[1].status).toBe("queued");
  });

  it("survives corrupt storage with an empty queue", async () => {
    const kv = memoryKv();
    kv.data.set(outboxStorageKey("u1"), "{not-json");
    const { store } = createStore(kv);
    expect(await store.loadUser("u1")).toEqual([]);
  });

  it("dedupes by client_id without copying a second file", async () => {
    const { store, fs } = createStore();
    const first = await store.enqueueEntry(
      "u1",
      {
        id: "entry-1",
        client_id: "same",
        chat_id: "chat",
        body: { client_id: "same", text: "a" },
      },
      [mediaInput()],
    );
    const copiesBefore = fs.operations.filter((op) => op.startsWith("copy:"));
    const again = await store.enqueueEntry(
      "u1",
      {
        id: "entry-2",
        client_id: "same",
        chat_id: "chat",
        body: { client_id: "same", text: "a" },
      },
      [mediaInput()],
    );
    expect(again.duplicate).toBe("client_id");
    expect(again.entry?.id).toBe(first.entry?.id);
    expect(fs.operations.filter((op) => op.startsWith("copy:"))).toEqual(
      copiesBefore,
    );
    expect(store.getEntries("u1")).toHaveLength(1);
  });

  it("handles missing source files and cleans up the partial entry", async () => {
    const { store, kv, fs } = createStore();
    await expect(
      store.enqueueEntry(
        "u1",
        {
          id: "entry-bad",
          client_id: "cid-bad",
          chat_id: "chat",
          body: { client_id: "cid-bad", text: "a" },
        },
        [mediaInput({ asset: imageAsset("cache://missing.jpg", "missing.jpg") })],
      ),
    ).rejects.toBeInstanceOf(OutboxStoreError);
    expect(store.getEntries("u1")).toEqual([]);
    expect(kv.data.get(outboxStorageKey("u1"))).toBeUndefined();
    expect(fs.dirs.has(`${OUTBOX_DIR}entry-bad/`)).toBe(false);
  });

  it("stores already-uploaded media without copying local bytes", async () => {
    const { store, fs } = createStore(memoryKv(), memoryFs());
    const result = await store.enqueueEntry(
      "u1",
      {
        id: "entry-1",
        client_id: "cid",
        chat_id: "chat",
        body: { client_id: "cid", text: "a" },
      },
      [{ uploaded_media_id: "srv-1", kind: "image", file_name: "", mime: "" }],
    );
    expect(result.entry?.media[0]).toMatchObject({
      uploaded_media_id: "srv-1",
      local_uri: "",
      kind: "image",
    });
    expect(fs.operations.some((op) => op.startsWith("copy:"))).toBe(false);
    expect(await store.mediaFileExists(result.entry!.media[0]!)).toBe(true);
  });

  it("rejects entries past quota before copying files", async () => {
    const { store, fs } = createStore();
    await expect(
      store.enqueueEntry(
        "u1",
        {
          id: "big",
          client_id: "big",
          chat_id: "chat",
          body: { client_id: "big", text: "big" },
        },
        [mediaInput({ size_bytes: OUTBOX_MAX_BYTES + 1 })],
      ),
    ).resolves.toMatchObject({ reason: "bytes", entry: null });
    expect(fs.operations.some((op) => op.startsWith("copy:"))).toBe(false);
    expect(store.getEntries("u1")).toEqual([]);
  });

  it("removes media copies on removal and cleans the whole account on clear", async () => {
    const { store, fs, kv } = createStore();
    await store.enqueueEntry(
      "u1",
      {
        id: "entry-1",
        client_id: "c1",
        chat_id: "chat",
        body: { client_id: "c1", text: "a" },
      },
      [mediaInput()],
    );
    await store.enqueueEntry(
      "u2",
      {
        id: "entry-2",
        client_id: "c2",
        chat_id: "chat",
        body: { client_id: "c2", text: "b" },
      },
      [mediaInput()],
    );
    expect(fs.files.has(`${OUTBOX_DIR}entry-1/photo.jpg`)).toBe(true);
    await store.removeEntry("u1", "entry-1");
    expect(store.getEntries("u1")).toEqual([]);
    expect(fs.files.has(`${OUTBOX_DIR}entry-1/photo.jpg`)).toBe(false);
    expect(fs.files.has(`${OUTBOX_DIR}entry-2/photo.jpg`)).toBe(true);

    await store.clearAll();
    expect(kv.data.size).toBe(0);
    expect(fs.files.has(`${OUTBOX_DIR}entry-2/photo.jpg`)).toBe(false);
    expect([...kv.data.keys()].some((key) => key.startsWith(OUTBOX_KEY_PREFIX))).toBe(
      false,
    );
  });

  it("notifies entries and count subscribers on mutations", async () => {
    const { store } = createStore();
    const entriesListener = vi.fn();
    const countListener = vi.fn();
    const unsubEntries = store.subscribe(entriesListener);
    const unsubCount = store.subscribeCount(countListener);
    await store.loadUser("u1");
    await store.enqueueEntry("u1", {
      id: "entry-1",
      client_id: "c1",
      chat_id: "chat",
      body: { client_id: "c1", text: "a" },
    });
    expect(entriesListener).toHaveBeenCalled();
    expect(countListener).toHaveBeenCalled();
    expect(store.getCounts("u1").pending).toBe(1);
    await store.mutate("u1", (entries) =>
      entries.map((entry) =>
        entry.id === "entry-1" ? { ...entry, status: "sending" as const } : entry,
      ),
    );
    expect(store.getEntry("u1", "entry-1")?.status).toBe("sending");
    unsubEntries();
    unsubCount();
    entriesListener.mockClear();
    countListener.mockClear();
    await store.removeEntry("u1", "entry-1");
    expect(entriesListener).not.toHaveBeenCalled();
    expect(countListener).not.toHaveBeenCalled();
  });

  it("keeps entries with separate keys per user", async () => {
    const { store } = createStore();
    await store.enqueueEntry("alice", {
      id: "a",
      client_id: "ca",
      chat_id: "chat",
      body: { client_id: "ca", text: "a" },
    });
    await store.enqueueEntry("bob", {
      id: "b",
      client_id: "cb",
      chat_id: "chat",
      body: { client_id: "cb", text: "b" },
    });
    await store.loadUser("alice");
    await store.loadUser("bob");
    expect(store.getEntries("alice").map((entry) => entry.id)).toEqual(["a"]);
    expect(store.getEntries("bob").map((entry) => entry.id)).toEqual(["b"]);
  });
});

describe("store serialization, persistence failures and GC", () => {
  it("clearUser loads an unloaded user's entries and deletes their media dirs", async () => {
    const kv = memoryKv();
    const fs = memoryFs();
    const target = `${OUTBOX_DIR}e2/photo.jpg`;
    fs.files.set(target, "data");
    kv.data.set(
      outboxStorageKey("u2"),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: "e2",
            client_id: "c2",
            user_id: "u2",
            chat_id: "chat",
            body: { client_id: "c2", text: "bye" },
            media: [
              {
                file_name: "photo.jpg",
                mime: "image/jpeg",
                local_uri: target,
                kind: "image",
                size_bytes: 4,
              },
            ],
            created_at: 1,
            attempts: 0,
            status: "queued",
          },
        ],
      }),
    );
    const { store } = createStore(kv, fs);
    await store.clearUser("u2");
    expect(kv.data.has(outboxStorageKey("u2"))).toBe(false);
    expect(fs.files.has(target)).toBe(false);
    expect(await store.loadUser("u2")).toEqual([]);
  });

  it("clearUser/clearAll serialize through the write queue (no resurrection)", async () => {
    const base = memoryKv();
    let releaseSet!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseSet = resolve;
    });
    const kv: OutboxKv = {
      ...base,
      async setItem(key, value) {
        await gate;
        return base.setItem(key, value);
      },
      async getAllKeys() {
        return base.getAllKeys!() as Promise<string[]>;
      },
    };
    const fs = memoryFs({ "cache://photo.jpg": "x".repeat(100) });
    const { store } = createStore(kv, fs);
    await store.loadUser("u1");
    const writing = store.enqueueEntry(
      "u1",
      {
        id: "entry-1",
        client_id: "c1",
        chat_id: "chat",
        body: { client_id: "c1", text: "a" },
      },
      [mediaInput()],
    );
    // Let the media copy finish and the kv write reach the gate.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const clearing = store.clearUser("u1");
    releaseSet();
    await Promise.all([writing, clearing]);
    expect(store.getEntries("u1")).toEqual([]);
    expect(base.data.has(outboxStorageKey("u1"))).toBe(false);
    expect(fs.files.has(`${OUTBOX_DIR}entry-1/photo.jpg`)).toBe(false);

    // clearAll queued behind an in-flight persist cannot be undone either.
    let releaseSet2!: () => void;
    const gate2 = new Promise<void>((resolve) => {
      releaseSet2 = resolve;
    });
    const base2 = memoryKv();
    const kv2: OutboxKv = {
      ...base2,
      async setItem(key, value) {
        await gate2;
        return base2.setItem(key, value);
      },
      async getAllKeys() {
        return base2.getAllKeys!() as Promise<string[]>;
      },
    };
    const second = createStore(kv2, memoryFs());
    await second.store.loadUser("u1");
    const writing2 = second.store.mutate("u1", () => [
      {
        id: "x",
        client_id: "cx",
        user_id: "u1",
        chat_id: "chat",
        body: { client_id: "cx", text: "x" },
        media: [],
        created_at: 1,
        attempts: 0,
        status: "queued",
      },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const clearing2 = second.store.clearAll();
    releaseSet2();
    await Promise.all([writing2, clearing2]);
    expect(second.store.getEntries("u1")).toEqual([]);
    expect(base2.data.size).toBe(0);
  });

  it("retries transient write failures and rolls back enqueue on persistent failure", async () => {
    const base = memoryKv();
    let failures = 1;
    const logError = vi.fn();
    const kv: OutboxKv = {
      ...base,
      async setItem(key, value) {
        if (failures > 0) {
          failures -= 1;
          throw new Error("disk busy");
        }
        return base.setItem(key, value);
      },
    };
    const { store } = createStore(kv, memoryFs(), { logError });
    const ok = await store.enqueueEntry("u1", {
      id: "e1",
      client_id: "c1",
      chat_id: "chat",
      body: { client_id: "c1", text: "a" },
    });
    expect(ok.entry?.id).toBe("e1");
    expect(base.data.has(outboxStorageKey("u1"))).toBe(true);
    expect(logError).not.toHaveBeenCalled();
    expect(store.getPersistError("u1")).toBeNull();

    let broken = true;
    const brokenKv: OutboxKv = {
      ...base,
      async setItem(key, value) {
        if (broken) throw new Error("disk full");
        return base.setItem(key, value);
      },
    };
    const failing = createStore(
      brokenKv,
      memoryFs({ "cache://photo.jpg": "x".repeat(100) }),
      { logError },
    );
    await expect(
      failing.store.enqueueEntry(
        "u9",
        {
          id: "e9",
          client_id: "c9",
          chat_id: "chat",
          body: { client_id: "c9", text: "b" },
        },
        [mediaInput()],
      ),
    ).rejects.toMatchObject({ code: "persist_failed" });
    expect(failing.store.getEntries("u9")).toEqual([]);
    expect(failing.fs.files.has(`${OUTBOX_DIR}e9/photo.jpg`)).toBe(false);
    expect(base.data.has(outboxStorageKey("u9"))).toBe(false);
    expect(logError).toHaveBeenCalled();
    expect(failing.store.getPersistError("u9")).toBeTruthy();
  });

  it("rolls back mutate/remove/replace on write failure and surfaces the error", async () => {
    const base = memoryKv();
    let failWrites = false;
    const logError = vi.fn();
    const kv: OutboxKv = {
      ...base,
      async setItem(key, value) {
        if (failWrites) throw new Error("io");
        return base.setItem(key, value);
      },
    };
    const fs = memoryFs({ "cache://photo.jpg": "x".repeat(100) });
    const { store } = createStore(kv, fs, { logError });
    const created = await store.enqueueEntry(
      "u1",
      {
        id: "e1",
        client_id: "c1",
        chat_id: "chat",
        body: { client_id: "c1", text: "a" },
      },
      [mediaInput()],
    );
    const mediaUri = `${OUTBOX_DIR}e1/photo.jpg`;
    expect(fs.files.has(mediaUri)).toBe(true);
    failWrites = true;
    await expect(
      store.mutate("u1", (entries) =>
        entries.map((entry) => ({ ...entry, status: "sending" as const })),
      ),
    ).rejects.toMatchObject({ code: "persist_failed" });
    expect(store.getEntry("u1", "e1")?.status).toBe("queued");
    expect(store.getPersistError("u1")).toBeTruthy();
    expect(JSON.parse(base.data.get(outboxStorageKey("u1"))!).entries[0].status).toBe(
      "queued",
    );

    const replacement = {
      ...created.entry!,
      chat_id: "changed",
    };
    await expect(store.replaceEntry("u1", replacement)).rejects.toMatchObject({
      code: "persist_failed",
    });
    expect(store.getEntry("u1", "e1")?.chat_id).toBe("chat");
    expect(
      JSON.parse(base.data.get(outboxStorageKey("u1"))!).entries[0].chat_id,
    ).toBe("chat");

    await expect(
      store.removeEntry("u1", "e1", { deleteMedia: true }),
    ).rejects.toMatchObject({ code: "persist_failed" });
    expect(store.getEntry("u1", "e1")?.id).toBe("e1");
    // Failed removal must not delete the retained media copy.
    expect(fs.files.has(mediaUri)).toBe(true);

    failWrites = false;
    expect(await store.retryPersist("u1")).toBe(true);
    expect(store.getPersistError("u1")).toBeNull();
    await store.mutate("u1", (entries) =>
      entries.map((entry) => ({ ...entry, status: "sending" as const })),
    );
    expect(store.getEntry("u1", "e1")?.status).toBe("sending");
    expect(JSON.parse(base.data.get(outboxStorageKey("u1"))!).entries[0].status).toBe(
      "sending",
    );
  });

  it("never caches empty on a transient read error and skips GC until recovery", async () => {
    const base = memoryKv();
    const fs = memoryFs();
    const referenced = `${OUTBOX_DIR}e1/photo.jpg`;
    const orphan = `${OUTBOX_DIR}orphan/x.jpg`;
    fs.files.set(referenced, "keep");
    fs.files.set(orphan, "orphan");
    fs.dirs.add(`${OUTBOX_DIR}e1/`);
    fs.dirs.add(`${OUTBOX_DIR}orphan/`);
    base.data.set(
      outboxStorageKey("u1"),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: "e1",
            client_id: "c1",
            user_id: "u1",
            chat_id: "chat",
            body: { client_id: "c1", text: "keep me" },
            media: [
              {
                file_name: "photo.jpg",
                mime: "image/jpeg",
                local_uri: referenced,
                kind: "image",
                size_bytes: 4,
              },
            ],
            created_at: 1,
            attempts: 0,
            status: "queued",
          },
        ],
      }),
    );
    let failReads = 1;
    const logError = vi.fn();
    const kv: OutboxKv = {
      ...base,
      async getItem(key) {
        if (failReads > 0) {
          failReads -= 1;
          throw new Error("io read");
        }
        return base.getItem(key);
      },
    };
    const { store } = createStore(kv, fs, { logError });
    await expect(store.loadUser("u1")).rejects.toMatchObject({
      code: "read_failed",
    });
    expect(store.isLoaded("u1")).toBe(false);
    expect(store.getEntries("u1")).toEqual([]);
    expect(store.getPersistError("u1")).toBeTruthy();
    expect(logError).toHaveBeenCalled();

    // Orphan GC must not delete anything while the queue could not load.
    const skipped = await store.cleanupOrphans();
    expect(skipped).toEqual({ removedDirs: 0, removedFiles: 0 });
    expect(fs.files.has(referenced)).toBe(true);
    expect(fs.files.has(orphan)).toBe(true);
    expect(base.data.has(outboxStorageKey("u1"))).toBe(true);

    // Retrying persistence reloads the stored queue instead of deleting it.
    expect(await store.retryPersist("u1")).toBe(true);
    expect(store.getPersistError("u1")).toBeNull();
    expect(store.getEntries("u1").map((entry) => entry.id)).toEqual(["e1"]);
    expect(base.data.has(outboxStorageKey("u1"))).toBe(true);
    const gc = await store.cleanupOrphans();
    expect(gc).toEqual({ removedDirs: 1, removedFiles: 0 });
    expect(fs.files.has(referenced)).toBe(true);
    expect(fs.files.has(orphan)).toBe(false);
  });

  it("aborts orphan GC on a read error for another user's stored queue", async () => {
    const base = memoryKv();
    const fs = memoryFs();
    const media = `${OUTBOX_DIR}e9/photo.jpg`;
    fs.files.set(media, "keep");
    base.data.set(
      outboxStorageKey("u9"),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: "e9",
            client_id: "c9",
            user_id: "u9",
            chat_id: "chat",
            body: { client_id: "c9", text: "x" },
            media: [
              {
                file_name: "photo.jpg",
                mime: "image/jpeg",
                local_uri: media,
                kind: "image",
                size_bytes: 4,
              },
            ],
            created_at: 1,
            attempts: 0,
            status: "queued",
          },
        ],
      }),
    );
    const kv: OutboxKv = {
      ...base,
      async getItem(key) {
        if (key === outboxStorageKey("u9")) throw new Error("io read");
        return base.getItem(key);
      },
    };
    const { store } = createStore(kv, fs, { logError: vi.fn() });
    await store.loadUser("u1");
    const stats = await store.cleanupOrphans();
    expect(stats).toEqual({ removedDirs: 0, removedFiles: 0 });
    expect(fs.files.has(media)).toBe(true);
  });

  it("cleans orphan directories and stray files without touching referenced media", async () => {
    const kv = memoryKv();
    const fs = memoryFs();
    const referenced = `${OUTBOX_DIR}e1/photo.jpg`;
    const stray = `${OUTBOX_DIR}e1/stray.txt`;
    const orphan = `${OUTBOX_DIR}orphan/x.jpg`;
    const rootFile = `${OUTBOX_DIR}stray-root.txt`;
    fs.files.set(referenced, "keep");
    fs.files.set(stray, "stray");
    fs.files.set(orphan, "orphan");
    fs.files.set(rootFile, "root");
    fs.dirs.add(`${OUTBOX_DIR}e1/`);
    fs.dirs.add(`${OUTBOX_DIR}orphan/`);
    kv.data.set(
      outboxStorageKey("u1"),
      JSON.stringify({
        version: 1,
        entries: [
          {
            id: "e1",
            client_id: "c1",
            user_id: "u1",
            chat_id: "chat",
            body: { client_id: "c1", text: "a" },
            media: [
              {
                file_name: "photo.jpg",
                mime: "image/jpeg",
                local_uri: referenced,
                kind: "image",
                size_bytes: 4,
              },
            ],
            created_at: 1,
            attempts: 0,
            status: "queued",
          },
        ],
      }),
    );
    const { store } = createStore(kv, fs);
    const stats = await store.cleanupOrphans();
    expect(fs.files.has(referenced)).toBe(true);
    expect(fs.files.has(stray)).toBe(false);
    expect(fs.files.has(orphan)).toBe(false);
    expect(fs.files.has(rootFile)).toBe(false);
    expect(stats).toEqual({ removedDirs: 1, removedFiles: 2 });
  });

  it("stores the JPEG conversion flag on persisted media", async () => {
    const { store } = createStore();
    const result = await store.enqueueEntry(
      "u1",
      {
        id: "e1",
        client_id: "c1",
        chat_id: "chat",
        body: { client_id: "c1", text: "a" },
      },
      [mediaInput({ convert_images_to_jpeg: true })],
    );
    expect(result.entry?.media[0]?.convert_images_to_jpeg).toBe(true);
  });
});

describe("stale sending rollback recovery", () => {
  it("sanitizes a failed sending→queued persist back to queued and retryPersist writes it", async () => {
    const base = memoryKv();
    let failWrites = false;
    const kv: OutboxKv = {
      ...base,
      async setItem(key, value) {
        if (failWrites) throw new Error("disk full");
        return base.setItem(key, value);
      },
    };
    const { store } = createStore(kv, memoryFs(), { logError: vi.fn() });
    await store.enqueueEntry("u1", {
      id: "e1",
      client_id: "c1",
      chat_id: "chat",
      body: { client_id: "c1", text: "a" },
    });
    await store.mutate("u1", (entries) =>
      entries.map((entry) => ({ ...entry, status: "sending" as const })),
    );
    expect(store.getEntry("u1", "e1")?.status).toBe("sending");
    expect(JSON.parse(base.data.get(outboxStorageKey("u1"))!).entries[0].status).toBe(
      "sending",
    );
    failWrites = true;
    await expect(
      store.mutate("u1", (entries) =>
        entries.map((entry) => ({ ...entry, status: "failed" as const })),
      ),
    ).rejects.toMatchObject({ code: "persist_failed" });
    // Rollback never leaves a live FIFO head stuck in sending.
    expect(store.getEntry("u1", "e1")?.status).toBe("queued");
    expect(store.getPersistError("u1")).toBeTruthy();
    // Storage still has the old sending snapshot until retryPersist writes
    // the sanitized queued state.
    expect(JSON.parse(base.data.get(outboxStorageKey("u1"))!).entries[0].status).toBe(
      "sending",
    );
    failWrites = false;
    expect(await store.retryPersist("u1")).toBe(true);
    expect(store.getPersistError("u1")).toBeNull();
    expect(JSON.parse(base.data.get(outboxStorageKey("u1"))!).entries[0].status).toBe(
      "queued",
    );
  });
});
