import { describe, expect, it } from "vitest";

import {
  AVATAR_MAX_ATTEMPTS,
  avatarLoadUri,
  avatarRetryDelayMs,
  isFinalAvatarAttempt,
} from "./avatar-load";
import { AvatarFailureCache } from "./avatars";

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
    expect(
      avatarLoadUri("https://x/avatar?v=group-v2&s=128", 1),
    ).toBe("https://x/avatar?v=group-v2&s=128&r=1");
    expect(
      avatarLoadUri("https://x/avatar?s=64", 2),
    ).toBe("https://x/avatar?s=64&r=2");
    expect(avatarLoadUri("https://x/avatar?s=64", 2.9)).toBe(
      "https://x/avatar?s=64&r=2",
    );
  });
});

describe("avatar failure burst dedupe", () => {
  it("does not escalate backoff when several avatars report the same failure burst", () => {
    const cache = new AvatarFailureCache(60_000, 10, 5 * 60_000);
    cache.mark("sender:chat-1:42:s=64", 0);
    cache.mark("sender:chat-1:42:s=64", 100);
    cache.mark("sender:chat-1:42:s=64", 500);
    expect(cache.retryAfter("sender:chat-1:42:s=64", 500)).toBe(59_500);
    cache.mark("sender:chat-1:42:s=64", 60_000);
    expect(cache.retryAfter("sender:chat-1:42:s=64", 60_000)).toBe(120_000);
  });
});
