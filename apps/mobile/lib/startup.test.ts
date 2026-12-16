import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BOOT_DEADLINE_MS,
  RESTORE_DEADLINE_MS,
  advanceEpoch,
  epochIsCurrent,
  resolveBoot,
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
    expect(RESTORE_DEADLINE_MS).toBeLessThanOrEqual(15_000);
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
