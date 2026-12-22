import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CachePersistScheduler } from "./cache-persist";

describe("cache persist scheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces a burst into one trailing write", () => {
    const persist = vi.fn();
    const scheduler = new CachePersistScheduler(persist, {
      delayMs: 1_000,
      maxWaitMs: 5_000,
    });
    scheduler.schedule();
    vi.advanceTimersByTime(600);
    scheduler.schedule();
    vi.advanceTimersByTime(600);
    scheduler.schedule();
    expect(persist).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(persist).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(scheduler.pending).toBe(false);
  });

  it("forces a write within maxWait during continuous events", () => {
    const persist = vi.fn();
    const scheduler = new CachePersistScheduler(persist, {
      delayMs: 1_000,
      maxWaitMs: 3_000,
    });
    scheduler.schedule();
    // Each tick lands inside the debounce window, so only maxWait can fire it.
    vi.advanceTimersByTime(600);
    scheduler.schedule();
    vi.advanceTimersByTime(600);
    scheduler.schedule();
    vi.advanceTimersByTime(600);
    scheduler.schedule();
    vi.advanceTimersByTime(600);
    scheduler.schedule();
    // 2400ms elapsed; max wait leaves 600ms.
    expect(persist).not.toHaveBeenCalled();
    vi.advanceTimersByTime(599);
    expect(persist).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(scheduler.pending).toBe(false);
  });

  it("flushes immediately on demand, cancelling the pending timer", () => {
    const persist = vi.fn();
    const scheduler = new CachePersistScheduler(persist, { delayMs: 1_000 });
    scheduler.schedule();
    expect(scheduler.pending).toBe(true);
    scheduler.flush();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(scheduler.pending).toBe(false);
    // Nothing new changed: a second flush is a no-op.
    scheduler.flush();
    expect(persist).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("still allows an immediate schedule(0) for purge writes", () => {
    const persist = vi.fn();
    const scheduler = new CachePersistScheduler(persist, { delayMs: 1_000 });
    scheduler.schedule(0);
    expect(persist).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending write without persisting", () => {
    const persist = vi.fn();
    const scheduler = new CachePersistScheduler(persist, { delayMs: 1_000 });
    scheduler.schedule();
    scheduler.cancel();
    expect(scheduler.pending).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(persist).not.toHaveBeenCalled();
    scheduler.schedule();
    vi.advanceTimersByTime(1_000);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("starts a fresh maxWait window after each write", () => {
    const persist = vi.fn();
    const scheduler = new CachePersistScheduler(persist, {
      delayMs: 1_000,
      maxWaitMs: 2_000,
    });
    scheduler.schedule();
    vi.advanceTimersByTime(2_000);
    expect(persist).toHaveBeenCalledTimes(1);
    scheduler.schedule();
    vi.advanceTimersByTime(999);
    expect(persist).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(persist).toHaveBeenCalledTimes(2);
  });
});
