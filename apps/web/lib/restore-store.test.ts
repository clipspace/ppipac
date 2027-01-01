import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createOutboxEntry } from "./outbox";
import { loadOutboxEntries, saveOutboxEntries } from "./outbox-store";
import {
  forgetAccountData,
  markRestoreWanted,
  readPendingRestore,
  readSeenRestore,
  takeRestoreWanted,
  writePendingRestore,
  writeSeenRestore,
} from "./restore-store";
import type { PendingRestore } from "./drive-restore";

class MemoryStorage implements Storage {
  private readonly data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  key(index: number): string | null {
    return Array.from(this.data.keys())[index] ?? null;
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
    Object.defineProperty(this, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  removeItem(key: string): void {
    this.data.delete(key);
    Reflect.deleteProperty(this, key);
  }

  clear(): void {
    for (const key of this.data.keys()) Reflect.deleteProperty(this, key);
    this.data.clear();
  }
}

const VAULT = {
  version: 1,
  mode: "encrypted",
  kdf: {
    algo: "argon2id",
    kek_source: "password",
    salt_b64: "c2FsdHNhbHQ=",
    m_cost: 19456,
    t_cost: 2,
    p_cost: 1,
  },
  wrapped_dek_b64: "AAAA",
  verifier_b64: "BBBB",
};

function pending(patch: Partial<PendingRestore> = {}): PendingRestore {
  return {
    user_id: "u1",
    backup_id: "b1",
    restore_id: "r1",
    previous_id: "r0",
    vault: VAULT as never,
    ...patch,
  };
}

function installWindow(
  session = new MemoryStorage(),
  local = new MemoryStorage(),
): { session: MemoryStorage; local: MemoryStorage } {
  Object.defineProperty(globalThis, "window", {
    value: { sessionStorage: session, localStorage: local },
    configurable: true,
    writable: true,
  });
  return { session, local };
}

beforeEach(() => {
  installWindow();
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

describe("pending restore storage", () => {
  it("remembers a wrapped encrypted vault for one user only", () => {
    const item = pending();
    writePendingRestore(item);
    expect(readPendingRestore("u1")).toEqual(item);
    expect(readPendingRestore("u2")).toBeNull();
  });

  it("forgets the pending restore when cleared", () => {
    writePendingRestore(pending());
    writePendingRestore(null);
    expect(readPendingRestore("u1")).toBeNull();
  });

  it("rejects a damaged or plain-vault pending restore instead of keeping it", () => {
    writePendingRestore(pending());
    writePendingRestore({
      ...pending(),
      vault: { ...VAULT, mode: "plain" } as never,
    });
    expect(readPendingRestore("u1")).toBeNull();

    writePendingRestore(pending());
    writePendingRestore({ ...pending(), user_id: "" });
    expect(readPendingRestore("u1")).toBeNull();
  });

  it("returns null for malformed JSON and blocked storage", () => {
    window.sessionStorage.setItem("ppipac.restore.pending.v1", "{oops");
    expect(readPendingRestore("u1")).toBeNull();

    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: { sessionStorage: blocked, localStorage: new MemoryStorage() },
      configurable: true,
      writable: true,
    });
    expect(readPendingRestore("u1")).toBeNull();
    expect(() => writePendingRestore(pending())).not.toThrow();
    expect(() => writePendingRestore(null)).not.toThrow();
  });
});

describe("restore wish and seen restore", () => {
  it("remembers the way through Google only once", () => {
    markRestoreWanted();
    expect(takeRestoreWanted()).toBe(true);
    expect(takeRestoreWanted()).toBe(false);
  });

  it("reads no wish when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: { sessionStorage: blocked, localStorage: new MemoryStorage() },
      configurable: true,
      writable: true,
    });
    expect(() => markRestoreWanted()).not.toThrow();
    expect(takeRestoreWanted()).toBe(false);
  });

  it("keeps the last taken-over restore per user", () => {
    writeSeenRestore("u1", "r1");
    writeSeenRestore("u2", "r2");
    expect(readSeenRestore("u1")).toBe("r1");
    expect(readSeenRestore("u2")).toBe("r2");
    writeSeenRestore("u1", "r3");
    expect(readSeenRestore("u1")).toBe("r3");
  });

  it("survives local storage being unavailable", () => {
    const blocked = new MemoryStorage();
    blocked.getItem = () => {
      throw new Error("blocked");
    };
    blocked.setItem = () => {
      throw new Error("blocked");
    };
    installWindow(new MemoryStorage(), blocked);
    expect(readSeenRestore("u1")).toBeNull();
    expect(() => writeSeenRestore("u1", "r1")).not.toThrow();
  });
});

describe("forgetting account data", () => {
  it("drops drafts, pending restore, recent searches and the outbox", () => {
    const { session, local } = installWindow();
    session.setItem("ppipac:draft:chat-1", "hello");
    session.setItem("ppipac:draft:chat-2", "bye");
    session.setItem("ppipac.restore.pending.v1", JSON.stringify(pending()));
    session.setItem("unrelated", "keep");
    local.setItem("ppipac.search.recent", "[]");
    local.setItem("unrelated", "keep");
    const outboxKey = new Uint8Array(32).fill(6);
    saveOutboxEntries(
      "u1",
      [
        createOutboxEntry({
          client_id: "c1",
          temporary_id: "local:c1",
          chat_id: "chat-1",
          body: { client_id: "c1", text: "hi" },
          sender_id: "u1",
          kind: "text",
          text: "hi",
          now: 1_000,
        }),
      ],
      { key: outboxKey },
    );
    expect(local.getItem("ppipac.outbox.v1.u1")).not.toBeNull();

    forgetAccountData("u1");

    expect(session.getItem("ppipac:draft:chat-1")).toBeNull();
    expect(session.getItem("ppipac:draft:chat-2")).toBeNull();
    expect(session.getItem("ppipac.restore.pending.v1")).toBeNull();
    expect(session.getItem("unrelated")).toBe("keep");
    expect(local.getItem("ppipac.search.recent")).toBeNull();
    expect(local.getItem("unrelated")).toBe("keep");
    expect(local.getItem("ppipac.outbox.v1.u1")).toBeNull();
    expect(loadOutboxEntries("u1", { key: outboxKey })).toEqual([]);
  });

  it("still clears recent searches when session storage is blocked", () => {
    const local = new MemoryStorage();
    local.setItem("ppipac.search.recent", "[]");
    const blocked = new MemoryStorage();
    blocked.removeItem = () => {
      throw new Error("blocked");
    };
    Object.defineProperty(globalThis, "window", {
      value: { sessionStorage: blocked, localStorage: local },
      configurable: true,
      writable: true,
    });
    expect(() => forgetAccountData("u1")).not.toThrow();
    expect(local.getItem("ppipac.search.recent")).toBeNull();
  });
});
