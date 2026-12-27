import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  loadOutboxEntries,
  saveOutboxEntries,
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
