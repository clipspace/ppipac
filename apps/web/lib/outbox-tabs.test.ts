import type { MediaRef } from "@ppipac/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OutboxLock, webLockAcquire } from "./outbox-lock";
import {
  createOutboxEntry,
  dropRemovedRows,
  findOutboxEntry,
  markOutboxFailed,
  markOutboxSending,
  nextOutboxEntry,
  openOutboxEntries,
  optimisticMessageFromEntry,
  recoverSendingEntries,
  markOutboxPaused,
  reflectOutboxEntry,
  removeOutboxEntry,
  retryOutboxEntry,
  upsertOutboxEntry,
  type OutboxEntry,
} from "./outbox";
import {
  commitOutboxEntries,
  isOutboxStorageKey,
  loadOutboxEntries,
  loadOutboxMedia,
  orphanedMediaKeys,
  saveOutboxMedia,
  syncOutboxEntries,
  unsentMessageCount,
  wipeOutbox,
} from "./outbox-store";
import {
  claimOutbox,
  ownsOutbox,
  releaseOutbox,
  uploadOutboxFile,
  UploadRegistry,
  waitForBlob,
} from "./outbox-upload";

const media = { id: "media-1", kind: "image", mime_type: "image/png" } as MediaRef;
const data = new Map<string, string>();
const setItem = vi.fn((key: string, value: string) => void data.set(key, value));
const TEST_OPTIONS = { key: new Uint8Array(32).fill(4) };

beforeEach(() => {
  data.clear();
  setItem.mockClear();
  Object.defineProperty(globalThis, "window", {
    value: {
      localStorage: {
        getItem: (key: string) => data.get(key) ?? null,
        setItem,
        removeItem: (key: string) => void data.delete(key),
      },
    },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

function entry(id: string, at: number, file = false): OutboxEntry {
  return createOutboxEntry({
    client_id: id,
    temporary_id: `local:${id}`,
    chat_id: "chat-a",
    body: { client_id: id, text: id },
    sender_id: "me",
    kind: file ? "image" : "text",
    text: id,
    ...(file
      ? {
          pending_file: {
            name: `${id}.png`,
            mime_type: "image/png",
            kind: "image" as const,
            view_once: false,
            size_bytes: 3,
          },
        }
      : {}),
    now: at,
  });
}

/** One tab: its own list in memory, wired like the workspace does it. */
function openTab() {
  let mine = loadOutboxEntries("me", TEST_OPTIONS);
  return {
    get entries() {
      return mine;
    },
    commit(next: OutboxEntry[]) {
      mine = commitOutboxEntries("me", mine, next, Date.now(), TEST_OPTIONS);
    },
    sync() {
      mine = syncOutboxEntries("me", mine, TEST_OPTIONS);
    },
  };
}

const ids = (entries: readonly OutboxEntry[]) => entries.map((item) => item.client_id);

describe("two tabs over one stored queue", () => {
  it("a stale list does not erase what the other tab queued", () => {
    const [a, b] = [openTab(), openTab()];
    a.commit([entry("photo", 1_000, true)]);
    // b has not heard about it when it writes its own message.
    b.commit([entry("text", 2_000)]);
    expect(ids(loadOutboxEntries("me", TEST_OPTIONS))).toEqual(["photo", "text"]);
    expect(ids(b.entries)).toEqual(["photo", "text"]);
    // The next chat opened in a still finds the photo.
    expect(ids(openTab().entries)).toEqual(["photo", "text"]);
  });

  it("puts back an entry that a simultaneous write overtook", () => {
    const [a, b] = [openTab(), openTab()];
    a.commit([entry("one", 1_000)]);
    const beforeB = new Map(data);
    b.commit([entry("two", 2_000)]);
    // Both read before either wrote, and a's write landed last.
    data.clear();
    for (const [key, value] of beforeB) data.set(key, value);
    b.sync();
    a.sync();
    expect(ids(loadOutboxEntries("me", TEST_OPTIONS))).toEqual(["one", "two"]);
    expect(a.entries).toEqual(b.entries);
  });

  it("does not bring back what was sent or discarded elsewhere", () => {
    const [a, b] = [openTab(), openTab()];
    a.commit([entry("photo", 1_000, true), entry("text", 2_000)]);
    b.sync();
    a.commit(removeOutboxEntry(a.entries, "photo"));
    // b still has the photo in memory and touches another message.
    b.commit(markOutboxSending(b.entries, "text", 3_000));
    expect(ids(loadOutboxEntries("me", TEST_OPTIONS))).toEqual(["text"]);
    expect(ids(b.entries)).toEqual(["text"]);
    b.sync();
    expect(findOutboxEntry(b.entries, "photo")).toBeNull();
  });

  it("the newer state wins and equal lists stay quiet", () => {
    const [a, b] = [openTab(), openTab()];
    a.commit([entry("text", 1_000)]);
    b.sync();
    a.commit(markOutboxFailed(a.entries, "text", "rejected", 2_000));
    b.sync();
    expect(b.entries[0]?.status).toBe("failed");
    b.commit(retryOutboxEntry(b.entries, "text", 3_000));
    a.sync();
    expect(a.entries[0]?.status).toBe("queued");
    // Otherwise two tabs would answer each other's events forever.
    setItem.mockClear();
    a.sync();
    b.sync();
    a.commit([...a.entries]);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("a message can be queued again under an id removed earlier", () => {
    const tab = openTab();
    tab.commit([entry("text", 1_000)]);
    tab.commit([]);
    tab.commit([entry("text", 2_000)]);
    tab.sync();
    expect(ids(tab.entries)).toEqual(["text"]);
  });

  it("listens only to this user's queue", () => {
    openTab().commit([entry("text", 1_000)]);
    for (const key of data.keys()) {
      expect(isOutboxStorageKey("me", key)).toBe(true);
      expect(isOutboxStorageKey("someone", key)).toBe(false);
    }
    expect(isOutboxStorageKey("me", null)).toBe(true);
  });
});

describe("a tab opened while another one sends", () => {
  it("leaves the running upload alone", () => {
    const stored = markOutboxSending([entry("photo", 1_000, true)], "photo", 2_000);
    const opened = openOutboxEntries(stored, false, 3_000);
    expect(opened[0]).toBe(stored[0]);
    expect(nextOutboxEntry(opened, 9_000)).toBeNull();
    // In the sending tab itself the workspace doing it was just replaced.
    expect(openOutboxEntries(stored, true, 3_000)[0]?.status).toBe("queued");
  });

  it("uploads once, and takes over only when the sender is gone", async () => {
    const chain = { last: Promise.resolve() as Promise<unknown> };
    const locks = {
      request: (_name: string, callback: () => Promise<unknown>) => {
        const result = chain.last.then(callback);
        chain.last = result.catch(() => undefined);
        return result;
      },
    } as unknown as Pick<LockManager, "request">;
    const uploads: string[] = [];
    let finish!: (value: MediaRef) => void;

    const flush = (name: string, tab: ReturnType<typeof openTab>) => {
      const lock = new OutboxLock(webLockAcquire(locks));
      return lock.run("me", async (session) => {
        tab.sync();
        if (session.fresh) {
          session.fresh = false;
          tab.commit(recoverSendingEntries(tab.entries, 5_000));
        }
        const next = nextOutboxEntry(tab.entries, 9_000);
        if (!next?.pending_file) return next?.client_id ?? null;
        tab.commit(markOutboxSending(tab.entries, next.client_id, 5_000));
        await uploadOutboxFile(
          {
            entries: () => tab.entries,
            commit: tab.commit,
            active: () => true,
            loadBlob: async () => new Blob(["abc"]),
            upload: () => {
              uploads.push(name);
              return new Promise((resolve) => (finish = resolve));
            },
          },
          next.client_id,
          new UploadRegistry(),
        );
        return next.client_id;
      });
    };

    const [a, b] = [openTab(), openTab()];
    a.commit([entry("photo", 1_000, true)]);
    const first = flush("a", a);
    await vi.waitFor(() => expect(uploads).toEqual(["a"]));
    b.sync();
    const second = flush("b", b);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(uploads).toEqual(["a"]);
    // Discarded in the waiting tab: the sender must not send it.
    b.commit(removeOutboxEntry(b.entries, "photo"));
    finish(media);
    await first;
    expect(a.entries).toEqual([]);
    expect(await second).toBeNull();
    expect(uploads).toEqual(["a"]);

    // A crashed sender leaves "sending" behind; the next holder finishes it.
    a.commit(markOutboxSending([entry("lost", 1_000)], "lost", 2_000));
    expect(await flush("b", b)).toBe("lost");
  });

  it("taking over does not wake what waits for a sign-in", () => {
    const paused = markOutboxPaused([entry("text", 1_000)], "text", "unauthorized", 2_000);
    expect(recoverSendingEntries(paused, 3_000)[0]).toBe(paused[0]);
  });

  it("shows on its rows what the sender reached", () => {
    const row = optimisticMessageFromEntry(entry("text", 1_000), "me");
    const [failed] = markOutboxFailed([entry("text", 1_000)], "text", "rejected", 2_000);
    expect(reflectOutboxEntry([row], failed!)[0]?.status).toBe("failed");
    const sent = [{ ...row, id: "server", status: "sent" as const }];
    expect(reflectOutboxEntry(sent, failed!)).toBe(sent);
  });

  it("drops the local row of a removed entry but not the server's", () => {
    const gone = [entry("text", 1_000)];
    const row = optimisticMessageFromEntry(gone[0]!, "me");
    const other = optimisticMessageFromEntry(entry("other", 1_000), "me");
    expect(dropRemovedRows([row, other], gone)).toEqual([other]);
    const saved = [{ ...row, id: "server-1", status: "sent" as const }, other];
    expect(dropRemovedRows(saved, gone)).toBe(saved);
  });

  it("waits a moment for a file the other tab is still writing", async () => {
    const blob = new Blob(["abc"]);
    let asked = 0;
    const load = async () => ((asked += 1) < 3 ? null : blob);
    await expect(waitForBlob(load, async () => undefined)).resolves.toBe(blob);
    await expect(waitForBlob(async () => null, async () => undefined)).resolves.toBeNull();
  });
});

describe("leaving", () => {
  it("signing out removes the queue and its files in every tab", async () => {
    const [a, b] = [openTab(), openTab()];
    a.commit([entry("photo", 1_000, true)]);
    b.sync();
    await saveOutboxMedia("me", "photo", new Blob(["abc"]), TEST_OPTIONS);
    await saveOutboxMedia("someone", "photo", new Blob(["abc"]), TEST_OPTIONS);
    // What the sign-out dialog warns about, whichever tab wrote it.
    expect(unsentMessageCount("me")).toBe(1);
    expect(unsentMessageCount("someone")).toBe(0);
    await wipeOutbox("me");
    b.sync();
    expect(b.entries).toEqual([]);
    expect(unsentMessageCount("me")).toBe(0);
    expect(await loadOutboxMedia("me", "photo", TEST_OPTIONS)).toBeNull();
    expect(
      await loadOutboxMedia("someone", "photo", TEST_OPTIONS),
    ).not.toBeNull();
  });

  it("an upload finished after signing out leads to nothing", async () => {
    const owner = {};
    claimOutbox(owner);
    const commit = vi.fn();
    const entries = markOutboxSending([entry("photo", 1_000, true)], "photo", 2_000);
    let finish!: (value: MediaRef) => void;
    const done = uploadOutboxFile(
      {
        entries: () => entries,
        commit,
        active: () => ownsOutbox(owner),
        loadBlob: async () => new Blob(["abc"]),
        upload: () => new Promise((resolve) => (finish = resolve)),
      },
      "photo",
      new UploadRegistry(),
    );
    await vi.waitFor(() => expect(finish).toBeDefined());
    releaseOutbox();
    finish(media);
    expect((await done).result).toBe("dropped");
    expect(commit).not.toHaveBeenCalled();
  });

  it("finds files nobody will upload any more", () => {
    const uploaded = { ...entry("done", 1_000, true), pending_file: null };
    expect(
      orphanedMediaKeys(
        "me",
        ["me:photo", "me:done", "me:gone", "someone:gone"],
        upsertOutboxEntry([entry("photo", 1_000, true)], uploaded),
      ),
    ).toEqual(["me:done", "me:gone"]);
  });
});
