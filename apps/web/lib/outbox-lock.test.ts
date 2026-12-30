import { describe, expect, it, vi } from "vitest";

import {
  acquireWithFallback,
  CHAT_CACHE_LOCK_PREFIX,
  createTabLock,
  leaseAcquire,
  OutboxLock,
  SERVER_CHECK_LOCK_PREFIX,
  webLockAcquire,
  type AcquireOutbox,
} from "./outbox-lock";

/** Enough of the Web Locks API: exclusive, first come first served. */
function fakeLocks() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request(name: string, callback: () => Promise<unknown>) {
      const result = (queues.get(name) ?? Promise.resolve()).then(callback);
      queues.set(name, result.catch(() => undefined));
      return result;
    },
  } as unknown as Pick<LockManager, "request">;
}

/** Tabs over one localStorage with a clock the test moves. */
function fakeBrowser() {
  const data = new Map<string, string>();
  let now = 0;
  const sleepers: { at: number; wake: () => void }[] = [];
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  return {
    data,
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        await settle();
        sleepers.sort((a, b) => a.at - b.at);
        const next = sleepers[0];
        if (!next || next.at > end) break;
        sleepers.shift();
        now = next.at;
        next.wake();
      }
      now = end;
      await settle();
    },
    tab(tabId: string) {
      const leave: (() => void)[] = [];
      let alive = true;
      let asleep = false;
      const missed: (() => void)[] = [];
      const acquire = leaseAcquire({
        storage: {
          getItem: (key) => data.get(key) ?? null,
          setItem: (key, value) => void data.set(key, value),
          removeItem: (key) => void data.delete(key),
        },
        now: () => now,
        sleep: (ms) =>
          new Promise((wake) => {
            sleepers.push({ at: now + ms, wake: () => {
              if (asleep) missed.push(wake);
              else if (alive) wake();
            } });
          }),
        tabId,
        onLeave: (listener) => {
          leave.push(listener);
          return () => undefined;
        },
      });
      return {
        lock: new OutboxLock(acquire),
        close: () => leave.forEach((listener) => listener()),
        sleep: () => {
          asleep = true;
        },
        wakeUp: () => {
          asleep = false;
          missed.splice(0).forEach((wake) => wake());
        },
        crash: () => {
          alive = false;
        },
      };
    },
  };
}

describe("two tabs with one queue", () => {
  it("never work at the same time", async () => {
    const locks = fakeLocks();
    const tabs = [1, 2].map(() => new OutboxLock(webLockAcquire(locks)));
    let working = 0;
    let most = 0;
    const work = async () => {
      working += 1;
      most = Math.max(most, working);
      await new Promise((resolve) => setTimeout(resolve, 5));
      working -= 1;
    };
    await Promise.all(tabs.map((tab) => tab.run("me", work)));
    expect(most).toBe(1);
    expect(tabs.map((tab) => tab.holds("me"))).toEqual([false, false]);
  });

  it("keeps the lock while an upload runs beside the sending loop", async () => {
    const locks = fakeLocks();
    const [a, b] = [1, 2].map(() => new OutboxLock(webLockAcquire(locks)));
    let finishUpload!: () => void;
    let upload!: Promise<void>;
    await a!.run("me", async () => {
      upload = a!.run("me", () => new Promise<void>((resolve) => (finishUpload = resolve)));
    });
    const other = vi.fn(async () => undefined);
    const waiting = b!.run("me", other);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(a!.holds("me")).toBe(true);
    expect(other).not.toHaveBeenCalled();
    // This tab itself is not held up.
    await a!.run("me", async () => undefined);
    finishUpload();
    await upload;
    await waiting;
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("marks only a lock that was just taken as fresh", async () => {
    const lock = new OutboxLock(webLockAcquire(fakeLocks()));
    const seen: boolean[] = [];
    await lock.run("me", async (session) => {
      seen.push(session.fresh);
      session.fresh = false;
      await lock.run("me", async (inner) => void seen.push(inner.fresh));
    });
    await lock.run("me", async (session) => void seen.push(session.fresh));
    expect(seen).toEqual([true, false, true]);
  });

  it("gives the lock back after a failure", async () => {
    const locks = fakeLocks();
    const [a, b] = [1, 2].map(() => new OutboxLock(webLockAcquire(locks)));
    await expect(a!.run("me", () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(b!.run("me", async () => "ok")).resolves.toBe("ok");
  });
});

describe("without Web Locks", () => {
  const forever = () => new Promise<void>(() => undefined);

  it("lets one tab in, also when both ask at once", async () => {
    const browser = fakeBrowser();
    const [a, b] = [browser.tab("a"), browser.tab("b")];
    const entered: string[] = [];
    let finish!: () => void;
    const work = (name: string) => () => {
      entered.push(name);
      return new Promise<void>((resolve) => (finish = resolve));
    };
    void a.lock.run("me", work("a"));
    void b.lock.run("me", work("b"));
    // Longer than a lease: the holder renews it.
    await browser.advance(300_000);
    expect(entered).toHaveLength(1);
    finish();
    await browser.advance(2_000);
    expect(new Set(entered)).toEqual(new Set(["a", "b"]));
  });

  it("takes over from a closed tab at once and from a crashed one later", async () => {
    const browser = fakeBrowser();
    const [a, b, c] = [browser.tab("a"), browser.tab("b"), browser.tab("c")];
    void a.lock.run("me", forever);
    await browser.advance(1_000);
    const second = vi.fn(forever);
    void b.lock.run("me", second);
    await browser.advance(1_000);
    expect(second).not.toHaveBeenCalled();
    a.close();
    await browser.advance(1_000);
    expect(second).toHaveBeenCalled();

    const third = vi.fn(forever);
    void c.lock.run("me", third);
    b.crash();
    await browser.advance(60_000);
    expect(third).not.toHaveBeenCalled();
    await browser.advance(60_000);
    expect(third).toHaveBeenCalled();
  });

  it("does not take a lease back that expired while the tab slept", async () => {
    const browser = fakeBrowser();
    const [a, b] = [browser.tab("a"), browser.tab("b")];
    void a.lock.run("me", forever);
    await browser.advance(1_000);
    a.sleep();
    const second = vi.fn(forever);
    void b.lock.run("me", second);
    await browser.advance(120_000);
    expect(second).toHaveBeenCalled();
    a.wakeUp();
    await browser.advance(30_000);
    expect([...browser.data.values()].join()).toContain('"tab":"b"');
  });

  it("is used when the browser refuses Web Locks", async () => {
    const release = () => undefined;
    const fallback = vi.fn<AcquireOutbox>(async () => release);
    const refuse: AcquireOutbox = () => Promise.reject(new Error("SecurityError"));
    await expect(acquireWithFallback(refuse, fallback)("me")).resolves.toBe(release);
    await expect(acquireWithFallback(null, fallback)("me")).resolves.toBe(release);
    expect(fallback).toHaveBeenCalledTimes(2);
  });
});

describe("namespaced tab locks", () => {
  it("lets the outbox, server-check confirmation and cache locks run independently", async () => {
    const locks = fakeLocks();
    const outbox = new OutboxLock(webLockAcquire(locks));
    const serverCheck = new OutboxLock(
      webLockAcquire(locks, SERVER_CHECK_LOCK_PREFIX),
    );
    const cache = new OutboxLock(
      webLockAcquire(locks, CHAT_CACHE_LOCK_PREFIX),
    );
    const entered: string[] = [];
    const work = (name: string) => () => {
      entered.push(name);
      return new Promise<void>((resolve) => {
        if (entered.length === 3) resolve();
      });
    };
    void outbox.run("me", work("outbox"));
    void serverCheck.run("me", work("server"));
    void cache.run("me", work("cache"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(new Set(entered)).toEqual(new Set(["outbox", "server", "cache"]));
  });

  it("keeps the lease storage keys namespaced too", async () => {
    const browser = fakeBrowser();
    const release = () => undefined;
    const host = (prefix?: string) =>
      leaseAcquire({
        storage: {
          getItem: (key) => browser.data.get(key) ?? null,
          setItem: (key, value) => void browser.data.set(key, value),
          removeItem: (key) => void browser.data.delete(key),
        },
        now: () => 0,
        sleep: async () => undefined,
        tabId: "tab",
        onLeave: () => () => undefined,
        ...(prefix ? { prefix } : {}),
      });
    const first = await host()("u1");
    const second = await host(CHAT_CACHE_LOCK_PREFIX)("u1");
    expect([...browser.data.keys()]).toEqual(
      expect.arrayContaining([
        "ppipac.outbox.lock.v1.u1",
        `${CHAT_CACHE_LOCK_PREFIX}u1`,
      ]),
    );
    first();
    second();
    expect(release).toBeTypeOf("function");
    expect(typeof createTabLock).toBe("function");
  });
});
