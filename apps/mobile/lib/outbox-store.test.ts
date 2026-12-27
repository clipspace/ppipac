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

function createStore(
  kv = memoryKv(),
  fs = memoryFs({ "cache://photo.jpg": "x".repeat(100) }),
) {
  const store = createOutboxStore({
    kv,
    fs,
    outboxDir: OUTBOX_DIR,
    now: () => 5_000,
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
