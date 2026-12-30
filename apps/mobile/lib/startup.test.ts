import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BIO_PROMPT_TIMEOUT_MS,
  BOOT_DEADLINE_MS,
  BOOT_FALLBACK_TEXT,
  RESTORE_DEADLINE_MS,
  RESTORE_NETWORK_PRECHECK_TIMEOUT_MS,
  advanceEpoch,
  createPrefetchScope,
  decideRestoreFailure,
  epochIsCurrent,
  gatherBootAuth,
  prefetchValue,
  resolveBoot,
  resolveBootSurface,
  resultWithin,
  settleWithin,
  shouldRetryRestoreOnActive,
} from "./startup";

afterEach(() => {
  vi.useRealTimers();
});

describe("boot deadline", () => {
  const cold = {
    cacheReady: false,
    fontsLoaded: false,
    fontError: false,
    timedOut: false,
  };

  it("waits while fonts and the cache are still loading", () => {
    expect(resolveBoot(cold)).toEqual({ ready: false });
    expect(resolveBoot({ ...cold, cacheReady: true })).toEqual({
      ready: false,
    });
  });

  it("renders when the deadline expires", () => {
    expect(resolveBoot({ ...cold, timedOut: true })).toEqual({
      ready: true,
    });
  });

  it("does not call the fonts a fallback when they actually loaded late", () => {
    expect(
      resolveBoot({ ...cold, fontsLoaded: true, timedOut: true }),
    ).toEqual({ ready: true });
  });

  it("treats a font error as settled once the cache is ready", () => {
    expect(
      resolveBoot({ ...cold, cacheReady: true, fontError: true }),
    ).toEqual({ ready: true });
  });

  it("keeps the deadlines finite and short enough for a phone", () => {
    expect(BOOT_DEADLINE_MS).toBeGreaterThan(0);
    expect(BOOT_DEADLINE_MS).toBeLessThanOrEqual(5_000);
    expect(RESTORE_DEADLINE_MS).toBeGreaterThan(0);
    expect(RESTORE_DEADLINE_MS).toBeLessThanOrEqual(10_000);
    expect(RESTORE_DEADLINE_MS).toBeLessThanOrEqual(6_000);
    expect(RESTORE_NETWORK_PRECHECK_TIMEOUT_MS).toBeGreaterThan(0);
    expect(RESTORE_NETWORK_PRECHECK_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
    expect(BIO_PROMPT_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
    expect(BIO_PROMPT_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});

describe("boot fallback", () => {
  const cold = {
    cacheReady: false,
    fontsLoaded: false,
    fontError: false,
    timedOut: false,
  };

  it("always carries non-empty copy while boot is pending", () => {
    expect(resolveBootSurface(cold)).toEqual({
      ready: false,
      fallback: BOOT_FALLBACK_TEXT,
    });
    expect(BOOT_FALLBACK_TEXT.length).toBeGreaterThan(0);
  });

  it("drops the fallback once the app tree can paint", () => {
    expect(
      resolveBootSurface({ ...cold, cacheReady: true, fontsLoaded: true }),
    ).toEqual({ ready: true, fallback: null });
    expect(resolveBootSurface({ ...cold, timedOut: true })).toEqual({
      ready: true,
      fallback: null,
    });
  });
});

describe("resultWithin", () => {
  it("returns the value when the work finishes in time", async () => {
    await expect(resultWithin(Promise.resolve(42), 10_000)).resolves.toEqual({
      status: "done",
      value: 42,
    });
  });

  it("propagates a rejection", async () => {
    await expect(
      resultWithin(Promise.reject(new Error("boop")), 10_000),
    ).rejects.toThrow("boop");
  });

  it("reports a timeout when a native prompt never settles", async () => {
    vi.useFakeTimers();
    const never = new Promise<string>(() => {});
    const pending = resultWithin(never, 20_000);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(pending).resolves.toEqual({ status: "timeout" });
  });
});

describe("settleWithin", () => {
  it("returns as soon as the work finishes", async () => {
    await expect(settleWithin(Promise.resolve("ok"), 10_000)).resolves.toBe(
      "done",
    );
  });

  it("returns as soon as the work rejects", async () => {
    await expect(
      settleWithin(Promise.reject(new Error("boom")), 10_000),
    ).resolves.toBe("done");
  });

  it("gives up when the deadline expires", async () => {
    vi.useFakeTimers();
    const never = new Promise<void>(() => {});
    const result = settleWithin(never, 100);
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe("timeout");
  });
});

describe("auth lifecycle epoch", () => {
  it("ignores a lock that started before a newer unlock", () => {
    const lockStarted = advanceEpoch(0);
    const unlockStarted = advanceEpoch(lockStarted);
    expect(epochIsCurrent(lockStarted, unlockStarted)).toBe(false);
    expect(epochIsCurrent(unlockStarted, unlockStarted)).toBe(true);
  });

  it("applies a lock when nothing newer started", () => {
    const lockStarted = advanceEpoch(3);
    expect(epochIsCurrent(lockStarted, lockStarted)).toBe(true);
  });
});

describe("boot auth gathering", () => {
  it("starts all three local reads before awaiting any of them", async () => {
    const started: string[] = [];
    let releaseUrl: (value: string | null) => void = () => {};
    let releaseSession: (value: { token: string } | null) => void = () => {};
    const gather = gatherBootAuth({
      refreshQuickUnlock: async () => {
        started.push("quick");
      },
      loadServerUrl: () => {
        started.push("url");
        return new Promise((resolve) => {
          releaseUrl = resolve;
        });
      },
      readSession: () => {
        started.push("session");
        return new Promise((resolve) => {
          releaseSession = resolve;
        });
      },
    });
    // All three calls were issued synchronously, not chained one after one.
    expect(started).toEqual(["quick", "url", "session"]);
    releaseUrl("https://example.test");
    releaseSession({ token: "t" });
    await expect(gather).resolves.toEqual({
      configured: "https://example.test",
      stored: { token: "t" },
    });
  });

  it("treats a failed URL/session read as absent but propagates keychain failure", async () => {
    await expect(
      gatherBootAuth({
        refreshQuickUnlock: async () => undefined,
        loadServerUrl: async () => {
          throw new Error("disk");
        },
        readSession: async () => {
          throw new Error("keystore");
        },
      }),
    ).resolves.toEqual({ configured: null, stored: null });

    await expect(
      gatherBootAuth({
        refreshQuickUnlock: async () => {
          throw new Error("keystore down");
        },
        loadServerUrl: async () => null,
        readSession: async () => null,
      }),
    ).rejects.toThrow("keystore down");
  });
});

describe("prefetched secret disposal", () => {
  it("hands the value over once after the load resolves", async () => {
    const disposed: string[] = [];
    const holder = prefetchValue(
      async () => "dek",
      (value) => disposed.push(value),
    );
    await holder.promise;
    expect(holder.take()).toBe("dek");
    expect(holder.take()).toBeUndefined();
    holder.dispose();
    expect(disposed).toEqual([]);
  });

  it("zeroizes a value that arrives after the caller gave up", async () => {
    const disposed: string[] = [];
    let resolve: (value: string) => void = () => {};
    const holder = prefetchValue(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
      (value) => disposed.push(value),
    );
    holder.dispose();
    resolve("late-key");
    await holder.promise;
    expect(disposed).toEqual(["late-key"]);
    expect(holder.take()).toBeUndefined();
  });

  it("disposes an already-ready value on an early return", async () => {
    const disposed: string[] = [];
    const holder = prefetchValue(async () => "dek", (value) =>
      disposed.push(value),
    );
    await holder.promise;
    holder.dispose();
    expect(disposed).toEqual(["dek"]);
    expect(holder.take()).toBeUndefined();
  });

  it("leaves no value when the load fails", async () => {
    const disposed: string[] = [];
    const holder = prefetchValue(
      async () => {
        throw new Error("no key");
      },
      (value) => disposed.push(value),
    );
    await holder.promise;
    expect(holder.take()).toBeUndefined();
    expect(disposed).toEqual([]);
  });
});

describe("restore prefetch scope", () => {
  it("zeroizes a key that resolves after timeout disposal", async () => {
    const disposed: string[] = [];
    let resolveKey: (value: string) => void = () => {};
    const scope = createPrefetchScope<string>();
    const holder = scope.start(
      () =>
        new Promise<string>((done) => {
          resolveKey = done;
        }),
      (value) => disposed.push(value),
    );
    // The restore deadline expired: the scope is abandoned before the hung
    // keystore/session read settles.
    scope.dispose();
    // The prefetch promise resolves afterwards; the key must be zeroized on
    // arrival and never handed to the caller.
    resolveKey("late-dek");
    await holder.promise;
    expect(disposed).toEqual(["late-dek"]);
    expect(holder.take()).toBeUndefined();
  });

  it("zeroizes an already-ready key when the restore is invalidated", async () => {
    const disposed: string[] = [];
    const scope = createPrefetchScope<string>();
    const holder = scope.start(
      async () => "ready-dek",
      (value) => disposed.push(value),
    );
    await holder.promise;
    scope.dispose();
    expect(disposed).toEqual(["ready-dek"]);
    expect(holder.take()).toBeUndefined();
  });

  it("disposes a previous pending prefetch when a new restore starts", async () => {
    const disposed: string[] = [];
    let resolveOld: (value: string) => void = () => {};
    const scope = createPrefetchScope<string>();
    const old = scope.start(
      () =>
        new Promise<string>((done) => {
          resolveOld = done;
        }),
      (value) => disposed.push(value),
    );
    const next = scope.start(
      async () => "new-dek",
      (value) => disposed.push(value),
    );
    resolveOld("old-dek");
    await Promise.all([old.promise, next.promise]);
    expect(disposed).toEqual(["old-dek"]);
    expect(next.take()).toBe("new-dek");
  });
});

describe("restore on resume", () => {
  it("retries only after a failed restore", () => {
    expect(shouldRetryRestoreOnActive("restore_failed")).toBe(true);
  });

  it("leaves every settled status and a running retry alone", () => {
    // Regression: retrying on locked/signed_out/needs_setup flipped auth to
    // booting on every foreground and unmounted the form.
    expect(shouldRetryRestoreOnActive("unlocked")).toBe(false);
    expect(shouldRetryRestoreOnActive("booting")).toBe(false);
    expect(shouldRetryRestoreOnActive("locked")).toBe(false);
    expect(shouldRetryRestoreOnActive("signed_out")).toBe(false);
    expect(shouldRetryRestoreOnActive("needs_setup")).toBe(false);
  });
});

describe("deciding what a failed restore does", () => {
  const base = {
    hasStoredSession: true,
    storageMode: "plain",
    hasEncryptedVault: false,
    networkOnline: true,
    timedOut: false,
    authRejected: false,
  };

  it("auto-continues a plain session after a timeout or transport failure", () => {
    expect(decideRestoreFailure(base)).toBe("continue-offline");
    expect(
      decideRestoreFailure({ ...base, timedOut: true, networkOnline: true }),
    ).toBe("continue-offline");
    expect(
      decideRestoreFailure({ ...base, timedOut: false, networkOnline: false }),
    ).toBe("continue-offline");
  });

  it("auto-continues an encrypted session with a cached device key", () => {
    expect(
      decideRestoreFailure({
        ...base,
        storageMode: "encrypted",
        hasEncryptedVault: true,
        hasDeviceKey: true,
        timedOut: true,
      }),
    ).toBe("continue-offline");
  });

  it("auto-continues an encrypted session without a device key so offline unlock can run", () => {
    expect(
      decideRestoreFailure({
        ...base,
        storageMode: "encrypted",
        hasEncryptedVault: true,
        hasDeviceKey: false,
        networkOnline: false,
      }),
    ).toBe("continue-offline");
  });

  it("gates an encrypted session whose vault is missing locally", () => {
    expect(
      decideRestoreFailure({
        ...base,
        storageMode: "encrypted",
        hasEncryptedVault: false,
        hasDeviceKey: false,
      }),
    ).toBe("gate");
  });

  it("gates a first run or signed-out device with no stored session", () => {
    expect(decideRestoreFailure({ ...base, hasStoredSession: false })).toBe(
      "gate",
    );
    expect(
      decideRestoreFailure({
        ...base,
        hasStoredSession: false,
        storageMode: "encrypted",
        hasEncryptedVault: true,
        hasDeviceKey: true,
      }),
    ).toBe("gate");
  });

  it("gates a 401 / auth rejection even when local data exists", () => {
    expect(
      decideRestoreFailure({
        ...base,
        storageMode: "encrypted",
        hasEncryptedVault: true,
        hasDeviceKey: true,
        authRejected: true,
      }),
    ).toBe("gate");
    expect(
      decideRestoreFailure({ ...base, timedOut: true, authRejected: true }),
    ).toBe("gate");
  });
});
