import { describe, expect, it } from "vitest";

import {
  AVATAR_MAX_ATTEMPTS,
  AvatarLoadTracker,
  avatarLoadUri,
  avatarRetryDelayMs,
  beginAvatarLoad,
  clearAvatarLoadStates,
  isFinalAvatarAttempt,
  peekAvatarLoad,
  recordAvatarFailure,
  resetAvatarLoad,
} from "./avatar-load";
import {
  AvatarFailureCache,
  avatarFailureRetryAfter,
  clearAvatarFailures,
  isAvatarMissing,
  markAvatarFailure,
  resetAvatarCaches,
  subscribeAvatarFailures,
} from "./avatars";

describe("avatar retry policy", () => {
  it("uses bounded quick delays of 1s and 3s before giving up", () => {
    expect(AVATAR_MAX_ATTEMPTS).toBe(3);
    expect(avatarRetryDelayMs(0)).toBe(1_000);
    expect(avatarRetryDelayMs(1)).toBe(3_000);
    expect(avatarRetryDelayMs(2)).toBeNull();
    expect(avatarRetryDelayMs(3)).toBeNull();
    expect(avatarRetryDelayMs(100)).toBeNull();
  });

  it("rejects invalid attempt numbers and floors fractions", () => {
    expect(avatarRetryDelayMs(-1)).toBeNull();
    expect(avatarRetryDelayMs(Number.NaN)).toBeNull();
    expect(avatarRetryDelayMs(Number.POSITIVE_INFINITY)).toBeNull();
    expect(avatarRetryDelayMs(0.9)).toBe(1_000);
    expect(avatarRetryDelayMs(1.9)).toBe(3_000);
  });

  it("flags only the last attempt as final", () => {
    expect(isFinalAvatarAttempt(0)).toBe(false);
    expect(isFinalAvatarAttempt(1)).toBe(false);
    expect(isFinalAvatarAttempt(2)).toBe(true);
    expect(isFinalAvatarAttempt(3)).toBe(true);
    expect(isFinalAvatarAttempt(-1)).toBe(true);
  });
});

describe("avatar attempt URL", () => {
  it("leaves the first attempt URI untouched", () => {
    expect(avatarLoadUri("https://x/avatar?s=64", 0)).toBe(
      "https://x/avatar?s=64",
    );
    expect(avatarLoadUri("https://x/avatar?s=64", -1)).toBe(
      "https://x/avatar?s=64",
    );
    expect(avatarLoadUri("https://x/avatar?s=64", Number.NaN)).toBe(
      "https://x/avatar?s=64",
    );
  });

  it("cache-busts retries without clobbering size or group version params", () => {
    expect(avatarLoadUri("https://x/avatar", 1)).toBe("https://x/avatar?r=1");
    expect(avatarLoadUri("https://x/avatar?v=group-v2&s=128", 1)).toBe(
      "https://x/avatar?v=group-v2&s=128&r=1",
    );
    expect(avatarLoadUri("https://x/avatar?s=64", 2)).toBe(
      "https://x/avatar?s=64&r=2",
    );
    expect(avatarLoadUri("https://x/avatar?s=64", 2.9)).toBe(
      "https://x/avatar?s=64&r=2",
    );
  });
});

describe("avatar load tracker", () => {
  it("dedupes in-flight attempts across mounted copies and remounts", () => {
    const tracker = new AvatarLoadTracker();
    const first = tracker.begin("k", 0);
    expect(first).toMatchObject({
      action: "load",
      attempt: 0,
      waitMs: 0,
      leader: true,
    });
    const second = tracker.begin("k", 50);
    expect(second).toMatchObject({
      action: "load",
      attempt: 0,
      waitMs: 0,
      leader: false,
    });
    expect(tracker.peek("k", 100)).toMatchObject({
      action: "load",
      attempt: 0,
    });
    expect(tracker.size).toBe(1);
  });

  it("keeps backoff state across unmount/remount without restarting a burst", () => {
    const tracker = new AvatarLoadTracker();
    expect(tracker.begin("k", 0).leader).toBe(true);
    const failure = tracker.recordFailure("k", 0, 100);
    expect(failure).toMatchObject({
      duplicate: false,
      final: false,
      retryInMs: 1_000,
      nextAttempt: 1,
    });

    // The row unmounts during backoff; a remount at t=500 must wait, not load.
    expect(tracker.peek("k", 500)).toMatchObject({
      action: "wait",
      attempt: 1,
      waitMs: 600,
    });
    expect(tracker.begin("k", 500)).toMatchObject({
      action: "wait",
      attempt: 1,
      waitMs: 600,
      leader: false,
    });

    // At the due time it starts attempt 1 (cache-busted r=1), not attempt 0.
    expect(tracker.peek("k", 1_100)).toMatchObject({
      action: "load",
      attempt: 1,
    });
    expect(tracker.begin("k", 1_100)).toMatchObject({
      action: "load",
      attempt: 1,
      leader: true,
    });
    expect(tracker.state("k")).toMatchObject({
      failures: 1,
      nextAttempt: 2,
      inFlight: 1,
    });
  });

  it("coalesces duplicate errors but refreshes the failure window timestamp", () => {
    const tracker = new AvatarLoadTracker();
    tracker.begin("k", 0);
    expect(tracker.recordFailure("k", 0, 100)).toMatchObject({
      duplicate: false,
      retryInMs: 1_000,
    });
    const duplicate = tracker.recordFailure("k", 0, 600);
    expect(duplicate).toMatchObject({
      ignored: false,
      duplicate: true,
      final: false,
      retryInMs: 1_000,
      nextAttempt: 1,
    });
    expect(tracker.state("k")).toMatchObject({
      failures: 1,
      lastFailedAttempt: 0,
      lastFailureAt: 600,
      nextRetryAt: 1_600,
    });
    expect(tracker.peek("k", 1_000)).toMatchObject({
      action: "wait",
      waitMs: 600,
    });
  });

  it("enforces the three-attempt cap and ignores stale attempt errors", () => {
    const tracker = new AvatarLoadTracker();
    tracker.begin("k", 0);
    expect(tracker.recordFailure("k", 0, 0)).toMatchObject({
      final: false,
      retryInMs: 1_000,
    });
    expect(tracker.begin("k", 1_000)).toMatchObject({
      action: "load",
      attempt: 1,
      leader: true,
    });
    expect(tracker.recordFailure("k", 1, 1_000)).toMatchObject({
      final: false,
      retryInMs: 3_000,
    });
    // A late duplicate from the already-superseded attempt 0 is ignored.
    expect(tracker.recordFailure("k", 0, 2_000)).toMatchObject({
      ignored: true,
      final: false,
    });
    expect(tracker.state("k")?.failures).toBe(2);
    expect(tracker.begin("k", 4_000)).toMatchObject({
      action: "load",
      attempt: 2,
      leader: true,
    });
    expect(tracker.recordFailure("k", 2, 4_000)).toMatchObject({
      ignored: false,
      duplicate: false,
      final: true,
      retryInMs: 0,
      nextAttempt: 3,
    });
    expect(tracker.begin("k", 4_001)).toMatchObject({
      action: "exhausted",
      attempt: 3,
      leader: false,
    });
    const duplicateFinal = tracker.recordFailure("k", 2, 4_500);
    expect(duplicateFinal).toMatchObject({
      ignored: false,
      duplicate: true,
      final: true,
    });
    expect(tracker.state("k")).toMatchObject({
      failures: 3,
      lastFailureAt: 4_500,
    });
    expect(tracker.begin("k", 4_600)).toMatchObject({
      action: "exhausted",
      attempt: 3,
      leader: false,
    });
  });

  it("success resets failures while reusing the successful URL and bust counter", () => {
    const tracker = new AvatarLoadTracker();
    tracker.begin("k", 0);
    tracker.recordFailure("k", 0, 0);
    tracker.begin("k", 1_000);
    tracker.recordSuccess("k", 1);
    expect(tracker.state("k")).toMatchObject({
      failures: 0,
      inFlight: 1,
      nextAttempt: 2,
      nextRetryAt: 0,
      lastFailedAttempt: null,
    });
    expect(tracker.peek("k", 1_100)).toMatchObject({
      action: "load",
      attempt: 1,
    });
    expect(tracker.begin("k", 1_100)).toMatchObject({
      action: "load",
      attempt: 1,
      leader: false,
    });
    // A later failure gets a fresh quick-retry cycle and a new cache-buster.
    expect(tracker.recordFailure("k", 1, 2_000)).toMatchObject({
      final: false,
      retryInMs: 1_000,
      nextAttempt: 2,
    });
    expect(tracker.begin("k", 3_000)).toMatchObject({
      action: "load",
      attempt: 2,
      leader: true,
    });
  });

  it("ignores a late success from a superseded attempt", () => {
    const tracker = new AvatarLoadTracker();
    tracker.begin("k", 0);
    tracker.recordFailure("k", 0, 0);
    tracker.begin("k", 1_000);
    // Stale success for attempt 0 must not reset the attempt 1 state.
    tracker.recordSuccess("k", 0);
    expect(tracker.state("k")).toMatchObject({
      failures: 1,
      inFlight: 1,
      nextAttempt: 2,
      lastFailedAttempt: 0,
    });
    tracker.recordSuccess("k", 1);
    expect(tracker.state("k")).toMatchObject({
      failures: 0,
      inFlight: 1,
      nextAttempt: 2,
      lastFailedAttempt: null,
    });
  });

  it("starts a fresh cycle after long-TTL reset while preserving cache-busting", () => {
    const tracker = new AvatarLoadTracker();
    tracker.begin("k", 0);
    tracker.recordFailure("k", 0, 0);
    tracker.begin("k", 1_000);
    tracker.recordFailure("k", 1, 1_000);
    tracker.begin("k", 4_000);
    tracker.recordFailure("k", 2, 4_000);
    expect(tracker.state("k")?.failures).toBe(3);
    expect(tracker.resetCycle("k")).toBe(true);
    expect(tracker.state("k")).toMatchObject({
      failures: 0,
      inFlight: null,
      nextAttempt: 3,
      nextRetryAt: 0,
    });
    expect(tracker.begin("k", 60_000)).toMatchObject({
      action: "load",
      attempt: 3,
      leader: true,
    });
  });

  it("invalidation resets waiting retries but keeps healthy in-flight attempts", () => {
    const tracker = new AvatarLoadTracker();
    tracker.begin("waiting", 0);
    tracker.recordFailure("waiting", 0, 0);
    tracker.begin("healthy", 0);
    tracker.begin("recovered", 0);
    tracker.recordFailure("recovered", 0, 0);
    tracker.begin("recovered", 1_000);
    tracker.recordSuccess("recovered", 1);
    tracker.begin("retrying", 0);
    tracker.recordFailure("retrying", 0, 0);
    tracker.begin("retrying", 1_000);

    expect(tracker.invalidateRetries()).toBe(2);
    expect(tracker.state("waiting")).toMatchObject({
      failures: 0,
      inFlight: null,
      nextAttempt: 1,
    });
    expect(tracker.state("healthy")).toMatchObject({
      failures: 0,
      inFlight: 0,
      nextAttempt: 1,
    });
    expect(tracker.state("recovered")).toMatchObject({
      failures: 0,
      inFlight: 1,
      nextAttempt: 2,
    });
    expect(tracker.state("retrying")).toMatchObject({
      failures: 0,
      inFlight: 1,
      nextAttempt: 2,
    });
    expect(tracker.begin("waiting", 100)).toMatchObject({
      action: "load",
      attempt: 1,
      leader: true,
    });
  });

  it("bounds remembered load state", () => {
    const tracker = new AvatarLoadTracker(2);
    tracker.begin("a", 0);
    tracker.begin("b", 0);
    tracker.begin("c", 0);
    expect(tracker.size).toBe(2);
    expect(tracker.state("a")).toBeUndefined();
    expect(tracker.state("b")).toBeDefined();
    expect(tracker.state("c")).toBeDefined();
  });
});

describe("avatar failure burst dedupe", () => {
  it("does not escalate backoff when several avatars report the same failure burst", () => {
    const cache = new AvatarFailureCache(60_000, 10, 5 * 60_000);
    const key = "sender:chat-1:42:s=64";
    cache.mark(key, 0);
    cache.mark(key, 100);
    cache.mark(key, 500);
    // Window refreshed to the latest duplicate report, not stuck at t=0.
    expect(cache.retryAfter(key, 500)).toBe(60_000);
    cache.mark(key, 60_000);
    expect(cache.retryAfter(key, 60_000)).toBe(60_000);
    // A real retry after the refreshed window expires escalates once.
    cache.mark(key, 120_100);
    expect(cache.retryAfter(key, 120_100)).toBe(120_000);
  });

  it("clearAvatarFailures also wakes waiting retry state", () => {
    clearAvatarLoadStates();
    const key = "sender:test-clear:42:s=64";
    resetAvatarLoad(key);
    beginAvatarLoad(key, 0);
    recordAvatarFailure(key, 0, 100);
    expect(peekAvatarLoad(key, 200)).toMatchObject({
      action: "wait",
      attempt: 1,
    });
    markAvatarFailure(key, 100);
    expect(isAvatarMissing(key, 100)).toBe(true);

    clearAvatarFailures();
    expect(avatarFailureRetryAfter(key, 200)).toBe(0);
    expect(isAvatarMissing(key, 200)).toBe(false);
    expect(peekAvatarLoad(key, 200)).toMatchObject({
      action: "load",
      attempt: 1,
    });
    resetAvatarLoad(key);
  });

  it("resetAvatarCaches wipes failure streaks and tracker state on logout/account change", () => {
    clearAvatarLoadStates();
    clearAvatarFailures();
    const key = "sender:reset-test:42:s=64";
    beginAvatarLoad(key, 0);
    recordAvatarFailure(key, 0, 0);
    beginAvatarLoad(key, 1_000);
    recordAvatarFailure(key, 1, 1_000);
    beginAvatarLoad(key, 4_000);
    expect(recordAvatarFailure(key, 2, 4_000).final).toBe(true);
    markAvatarFailure(key, 4_000);
    expect(isAvatarMissing(key, 4_000)).toBe(true);
    expect(peekAvatarLoad(key, 4_000).action).toBe("exhausted");

    let notified = 0;
    const unsubscribe = subscribeAvatarFailures(() => {
      notified += 1;
    });
    resetAvatarCaches();
    unsubscribe();

    expect(notified).toBe(1);
    expect(isAvatarMissing(key, 4_000)).toBe(false);
    expect(avatarFailureRetryAfter(key, 4_000)).toBe(0);
    expect(peekAvatarLoad(key, 4_000)).toMatchObject({
      action: "load",
      attempt: 0,
    });
    expect(beginAvatarLoad(key, 4_000)).toMatchObject({
      action: "load",
      attempt: 0,
      leader: true,
    });
    resetAvatarLoad(key);
  });
});
