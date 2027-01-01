import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  commitOutboxEntries,
  isOutboxStorageKey,
  loadOutboxEntries,
  loadOutboxMedia,
  orphanedMediaKeys,
  saveOutboxEntries,
  saveOutboxMedia,
  syncOutboxEntries,
  unsentMessageCount,
  wipeOutbox,
} from "./outbox-store";
import { createOutboxEntry, type OutboxEntry } from "./outbox";

function entry(clientId: string, text: string): OutboxEntry {
  return createOutboxEntry({
    client_id: clientId,
    temporary_id: `local:${clientId}`,
    chat_id: "chat-1",
    body: { client_id: clientId, text },
    sender_id: "user-1",
    kind: "text",
    text,
    now: 1_000,
  });
}

const TEST_KEY = new Uint8Array(32).fill(7);
const TEST_OPTIONS = { key: TEST_KEY };

describe("outbox localStorage fallback", () => {
  const backing = new Map<string, string>();
  let failWrites = false;
  let failRemoves = false;

  beforeEach(() => {
    backing.clear();
    failWrites = false;
    failRemoves = false;
    const localStorage = {
      getItem(key: string) {
        return backing.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (failWrites) throw new Error("QuotaExceededError");
        backing.set(key, value);
      },
      removeItem(key: string) {
        if (failRemoves) throw new Error("storage blocked");
        backing.delete(key);
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
  });

  it("reads the in-memory copy after a quota write failure instead of stale storage", () => {
    const first = [entry("c1", "first")];
    saveOutboxEntries("u1", first, TEST_OPTIONS);
    expect(loadOutboxEntries("u1", TEST_OPTIONS)[0]?.text).toBe("first");

    failWrites = true;
    const second = [entry("c2", "second")];
    saveOutboxEntries("u1", second, TEST_OPTIONS);
    expect(loadOutboxEntries("u1", TEST_OPTIONS).map((item) => item.text)).toEqual(["second"]);

    failWrites = false;
    const third = [entry("c3", "third")];
    saveOutboxEntries("u1", third, TEST_OPTIONS);
    expect(backing.values().next().value).not.toContain("third");
    expect(loadOutboxEntries("u1", TEST_OPTIONS)[0]?.text).toBe("third");
  });

  it("does not resurrect stale storage when removal fails", () => {
    saveOutboxEntries("u2", [entry("c1", "old")], TEST_OPTIONS);
    failRemoves = true;
    saveOutboxEntries("u2", [], TEST_OPTIONS);
    expect(loadOutboxEntries("u2", TEST_OPTIONS)).toEqual([]);
  });

  it("refuses to write plaintext without a key", () => {
    expect(saveOutboxEntries("locked", [entry("c1", "secret")])).toBe(false);
    expect(backing.has("ppipac.outbox.v1.locked")).toBe(false);
  });
});

describe("outbox-store multi-tab and dedupe helpers", () => {
  const backing = new Map<string, string>();

  beforeEach(() => {
    backing.clear();
    const localStorage = {
      getItem(key: string) {
        return backing.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        backing.set(key, value);
      },
      removeItem(key: string) {
        backing.delete(key);
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
  });

  it("dedupes duplicate client ids in the same tab write", () => {
    const first = entry("dup", "first");
    const second = { ...entry("dup", "second"), updated_at: "2026-12-27T10:00:01.000Z" };
    const merged = commitOutboxEntries("store-dedupe", [], [first, second], 10_000, TEST_OPTIONS);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.text).toBe("second");
  });

  it("does not resurrect a removed entry across tabs but allows a new one with the same id", () => {
    const a = entry("a", "first");
    const b = entry("b", "second");
    saveOutboxEntries("store-tabs", [a, b], TEST_OPTIONS);

    const afterRemove = commitOutboxEntries("store-tabs", [a, b], [b], 5_000, TEST_OPTIONS);
    expect(afterRemove.map((item) => item.client_id)).toEqual(["b"]);
    const staleTab = syncOutboxEntries("store-tabs", [a, b], TEST_OPTIONS);
    expect(staleTab.map((item) => item.client_id)).toEqual(["b"]);

    const readded = { ...a, text: "retry", updated_at: "2026-12-27T10:00:09.000Z" };
    const afterReadd = commitOutboxEntries("store-tabs", [], [readded], 9_000, TEST_OPTIONS);
    expect(afterReadd.find((item) => item.client_id === "a")?.text).toBe("retry");
  });

  it("recognizes only this user's storage and removed keys", () => {
    expect(isOutboxStorageKey("u1", null)).toBe(true);
    expect(isOutboxStorageKey("u1", "ppipac.outbox.v1.u1")).toBe(true);
    expect(isOutboxStorageKey("u1", "ppipac.outbox.removed.v1.u1")).toBe(true);
    expect(isOutboxStorageKey("u1", "ppipac.outbox.v1.u2")).toBe(false);
    expect(isOutboxStorageKey("u1", "ppipac.outbox.lock.v1.u1")).toBe(false);
  });

  it("finds orphaned media only for this user's entries still waiting for upload", () => {
    const pending = {
      ...entry("pending", "photo"),
      pending_file: {
        name: "a.png",
        mime_type: "image/png",
        kind: "image" as const,
        view_once: false,
        size_bytes: 3,
      },
    };
    const uploaded = entry("uploaded", "text");
    const entries = [pending, uploaded];
    expect(
      orphanedMediaKeys(
        "u9",
        ["u9:pending", "u9:uploaded", "u9:gone", "other:pending"],
        entries,
      ),
    ).toEqual(["u9:uploaded", "u9:gone"]);
    saveOutboxEntries("store-orphans", entries, TEST_OPTIONS);
    expect(unsentMessageCount("store-orphans")).toBe(2);
  });
});

describe("encrypted outbox storage", () => {
  const backing = new Map<string, string>();
  const dek = new Uint8Array(32).fill(7);
  const otherDek = new Uint8Array(32).fill(9);
  const encrypted = { key: dek };

  beforeEach(() => {
    backing.clear();
    const localStorage = {
      getItem(key: string) {
        return backing.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        backing.set(key, value);
      },
      removeItem(key: string) {
        backing.delete(key);
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: { localStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
  });

  it("seals queue metadata and rejects plaintext downgrade or wrong-key reads", () => {
    expect(saveOutboxEntries("enc", [entry("c1", "top secret")], encrypted)).toBe(
      true,
    );
    const raw = backing.get("ppipac.outbox.v1.enc") ?? "";
    expect(raw).not.toContain("top secret");
    expect(loadOutboxEntries("enc", encrypted)[0]?.text).toBe("top secret");
    expect(loadOutboxEntries("enc")).toEqual([]);
    expect(loadOutboxEntries("enc", { key: null })).toEqual(
      [],
    );
    expect(
      loadOutboxEntries("enc", { key: otherDek }),
    ).toEqual([]);
    // The unlock screen needs only the count, never plaintext.
    expect(unsentMessageCount("enc")).toBe(1);
    expect(unsentMessageCount("enc", encrypted)).toBe(1);

    // An attacker replacing the envelope with a plaintext array is ignored.
    backing.set(
      "ppipac.outbox.v1.enc",
      JSON.stringify([entry("c2", "forged")]),
    );
    expect(loadOutboxEntries("enc", encrypted)).toEqual([]);
    expect(
      saveOutboxEntries("enc-locked", [entry("c3", "never plain")], {
        key: null,
      }),
    ).toBe(false);
    expect(backing.has("ppipac.outbox.v1.enc-locked")).toBe(false);
    expect(saveOutboxEntries("no-key", [entry("c4", "never plain")])).toBe(false);
    expect(backing.has("ppipac.outbox.v1.no-key")).toBe(false);
  });

  it("seals removed-id bookkeeping and merges under the lock key", () => {
    const first = entry("a", "first");
    const second = entry("b", "second");
    saveOutboxEntries("enc-tabs", [first, second], encrypted);
    const afterRemove = commitOutboxEntries(
      "enc-tabs",
      [first, second],
      [second],
      5_000,
      encrypted,
    );
    expect(afterRemove.map((item) => item.client_id)).toEqual(["b"]);
    const removedRaw = backing.get("ppipac.outbox.removed.v1.enc-tabs") ?? "";
    expect(removedRaw).not.toContain('"a"');
    const staleTab = syncOutboxEntries("enc-tabs", [first, second], encrypted);
    expect(staleTab.map((item) => item.client_id)).toEqual(["b"]);
  });

  it("seals pending media blobs and removes them on wipe without the key", async () => {
    await saveOutboxMedia(
      "enc-media",
      "c1",
      new Blob(["photo-secret"]),
      encrypted,
    );
    const loaded = await loadOutboxMedia("enc-media", "c1", encrypted);
    expect(await loaded?.text()).toBe("photo-secret");
    expect(await loadOutboxMedia("enc-media", "c1")).toBeNull();
    expect(
      await loadOutboxMedia("enc-media", "c1", {
        key: otherDek,
      }),
    ).toBeNull();
    expect(
      await saveOutboxMedia("enc-media-nokey", "c1", new Blob(["secret"])),
    ).toBe(false);
    // A raw plaintext blob left by a downgrade is not readable as encrypted.
    await saveOutboxMedia(
      "enc-media-downgrade",
      "c1",
      new Blob(["plain"]),
    );
    expect(
      await loadOutboxMedia("enc-media-downgrade", "c1", encrypted),
    ).toBeNull();

    saveOutboxEntries("enc-wipe", [entry("w1", "secret")], encrypted);
    await wipeOutbox("enc-wipe");
    expect(backing.has("ppipac.outbox.v1.enc-wipe")).toBe(false);
    expect(loadOutboxEntries("enc-wipe", encrypted)).toEqual([]);
  });
});
