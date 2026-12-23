import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../settings", () => ({
  readLocale: vi.fn(async () => null),
  writeLocale: vi.fn(async () => {}),
}));
vi.mock("../kv", () => ({ kv: {} }));

import { ensureLocaleLoaded, type LocaleRetryState } from "./provider";

function makeRetry(initialLocale: "cs" = "cs"): {
  retry: LocaleRetryState;
  clearSpy: ReturnType<typeof vi.fn>;
} {
  const clearSpy = vi.fn(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  });
  const timerRef: LocaleRetryState["timer"] = { current: null };
  return {
    retry: {
      timer: timerRef,
      attempts: { current: 0 },
      clear: clearSpy,
      localeRef: { current: initialLocale },
    },
    clearSpy,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ensureLocaleLoaded teardown safety", () => {
  it("does not schedule a retry or setState when the import rejects after unmount", async () => {
    vi.useFakeTimers();
    let resolveLoad!: (ok: boolean) => void;
    const load = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const onLoaded = vi.fn();
    const { retry } = makeRetry();
    let disposed = false;

    ensureLocaleLoaded(
      "cs",
      () => true,
      retry,
      () => disposed,
      onLoaded,
      load,
    );

    // Provider unmounts while the dictionary import is still pending.
    disposed = true;
    resolveLoad(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.timer.current).toBeNull();
    expect(retry.attempts.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(onLoaded).not.toHaveBeenCalled();
  });

  it("does not setState when the import succeeds after unmount", async () => {
    let resolveLoad!: (ok: boolean) => void;
    const load = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const onLoaded = vi.fn();
    const { retry } = makeRetry();
    let disposed = false;

    ensureLocaleLoaded(
      "cs",
      () => true,
      retry,
      () => disposed,
      onLoaded,
      load,
    );

    disposed = true;
    resolveLoad(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(onLoaded).not.toHaveBeenCalled();
    expect(retry.timer.current).toBeNull();
  });

  it("stops retrying after unmount clears a pending retry timer", async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => false);
    const onLoaded = vi.fn();
    const { retry } = makeRetry();
    let disposed = false;

    ensureLocaleLoaded(
      "cs",
      () => true,
      retry,
      () => disposed,
      onLoaded,
      load,
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.timer.current).not.toBeNull();

    // Mirrors the provider effect cleanup.
    disposed = true;
    retry.clear();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(retry.timer.current).toBeNull();
    expect(onLoaded).not.toHaveBeenCalled();
  });

  it("schedules a retry while mounted and succeeds on the next attempt", async () => {
    vi.useFakeTimers();
    const load = vi
      .fn<(locale: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const onLoaded = vi.fn();
    const { retry } = makeRetry();
    let disposed = false;

    ensureLocaleLoaded(
      "cs",
      () => true,
      retry,
      () => disposed,
      onLoaded,
      load,
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(retry.timer.current).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(retry.timer.current).toBeNull();
  });
});
