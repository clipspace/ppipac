import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  commitOutboxEntries,
  isOutboxStorageKey,
  loadOutboxEntries,
  orphanedMediaKeys,
  saveOutboxEntries,
  syncOutboxEntries,
  unsentMessageCount,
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
    saveOutboxEntries("u1", first);
    expect(loadOutboxEntries("u1")[0]?.text).toBe("first");

    failWrites = true;
    const second = [entry("c2", "second")];
    saveOutboxEntries("u1", second);
    expect(loadOutboxEntries("u1").map((item) => item.text)).toEqual(["second"]);

    failWrites = false;
    const third = [entry("c3", "third")];
    saveOutboxEntries("u1", third);
    expect(backing.values().next().value).toContain("third");
    expect(loadOutboxEntries("u1")[0]?.text).toBe("third");
  });

  it("does not resurrect stale storage when removal fails", () => {
    saveOutboxEntries("u2", [entry("c1", "old")]);
    failRemoves = true;
    saveOutboxEntries("u2", []);
    expect(loadOutboxEntries("u2")).toEqual([]);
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
    const merged = commitOutboxEntries("store-dedupe", [], [first, second], 10_000);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.text).toBe("second");
  });

  it("does not resurrect a removed entry across tabs but allows a new one with the same id", () => {
    const a = entry("a", "first");
    const b = entry("b", "second");
    saveOutboxEntries("store-tabs", [a, b]);

    const afterRemove = commitOutboxEntries("store-tabs", [a, b], [b], 5_000);
    expect(afterRemove.map((item) => item.client_id)).toEqual(["b"]);
    const staleTab = syncOutboxEntries("store-tabs", [a, b]);
    expect(staleTab.map((item) => item.client_id)).toEqual(["b"]);

    const readded = { ...a, text: "retry", updated_at: "2026-12-27T10:00:09.000Z" };
    const afterReadd = commitOutboxEntries("store-tabs", [], [readded], 9_000);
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
    saveOutboxEntries("store-orphans", entries);
    expect(unsentMessageCount("store-orphans")).toBe(2);
  });
});
