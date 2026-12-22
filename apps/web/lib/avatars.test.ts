import { describe, expect, it } from "vitest";

import {
  AvatarFailureCache,
  AvatarUrlCache,
  avatarRetryUrl,
  canFetchSenderAvatar,
  chatAvatarPath,
  clearAvatarFailures,
  forgetAvatarFailure,
  isAvatarMissing,
  markAvatarFailure,
  senderAvatarPath,
  sourceHasProfilePhotos,
} from "@/lib/avatars";

describe("avatar source helpers", () => {
  it("knows which sources deliver profile photos", () => {
    expect(sourceHasProfilePhotos("whatsapp")).toBe(true);
    expect(sourceHasProfilePhotos("instagram")).toBe(true);
    expect(sourceHasProfilePhotos("telegram")).toBe(false);
    expect(sourceHasProfilePhotos("local")).toBe(false);
    expect(sourceHasProfilePhotos("sms")).toBe(false);
    expect(sourceHasProfilePhotos(null)).toBe(false);
  });

  it("only fetches sender photos for addressable network ids", () => {
    expect(canFetchSenderAvatar("15550001111@s.whatsapp.net")).toBe(true);
    expect(canFetchSenderAvatar("88076978274335@lid")).toBe(true);
    expect(canFetchSenderAvatar("42")).toBe(true);
    expect(canFetchSenderAvatar(" 42 ")).toBe(true);
    expect(canFetchSenderAvatar("b7a3c8a0-6f4a-4d09-9b18-3e6f0a1d2c3b")).toBe(
      false,
    );
    expect(canFetchSenderAvatar("alice")).toBe(false);
    expect(canFetchSenderAvatar("42", false)).toBe(false);
  });
});

describe("avatar URL builders", () => {
  it("encodes chat and sender path segments", () => {
    expect(chatAvatarPath("chat 1/2")).toBe("/chats/chat%201%2F2/avatar");
    expect(senderAvatarPath("chat 1", "155@ s.whatsapp.net")).toBe(
      "/chats/chat%201/senders/155%40%20s.whatsapp.net/avatar",
    );
  });

  it("only adds cache-busting on retries", () => {
    expect(avatarRetryUrl("/chats/a/avatar", 0)).toBe("/chats/a/avatar");
    expect(avatarRetryUrl("/chats/a/avatar", -2)).toBe("/chats/a/avatar");
    expect(avatarRetryUrl("/chats/a/avatar", Number.NaN)).toBe(
      "/chats/a/avatar",
    );
    expect(avatarRetryUrl("/chats/a/avatar", 1)).toBe("/chats/a/avatar?v=1");
    expect(avatarRetryUrl("/chats/a/avatar?x=1", 2.9)).toBe(
      "/chats/a/avatar?x=1&v=2",
    );
  });
});

describe("avatar failure TTL cache", () => {
  it("remembers failures for the TTL and then retries", () => {
    const cache = new AvatarFailureCache(60_000, 10);
    cache.mark("chat:a", 1_000);
    expect(cache.isMissing("chat:a", 1_000)).toBe(true);
    expect(cache.retryAfter("chat:a", 31_000)).toBe(30_000);
    expect(cache.isMissing("chat:a", 60_999)).toBe(true);
    expect(cache.retryAfter("chat:a", 61_000)).toBe(0);
    expect(cache.isMissing("chat:a", 61_000)).toBe(false);
    expect(cache.size).toBe(0);
  });

  it("caps its size and evicts the oldest failure", () => {
    const cache = new AvatarFailureCache(60_000, 2);
    cache.mark("a", 1);
    cache.mark("b", 2);
    cache.mark("a", 3);
    cache.mark("c", 4);
    expect(cache.size).toBe(2);
    expect(cache.isMissing("b", 4)).toBe(false);
    expect(cache.isMissing("a", 4)).toBe(true);
    expect(cache.isMissing("c", 4)).toBe(true);
  });

  it("forgets a failure after a successful load and clears on demand", () => {
    const cache = new AvatarFailureCache();
    cache.mark("x");
    cache.forget("x");
    expect(cache.isMissing("x")).toBe(false);
    cache.mark("y");
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.isMissing("y")).toBe(false);
  });

  it("exposes the shared failure cache helpers", () => {
    clearAvatarFailures();
    markAvatarFailure("shared", 100);
    expect(isAvatarMissing("shared", 101)).toBe(true);
    forgetAvatarFailure("shared");
    expect(isAvatarMissing("shared", 101)).toBe(false);
    markAvatarFailure("shared", 100);
    clearAvatarFailures();
    expect(isAvatarMissing("shared", 101)).toBe(false);
  });
});

describe("avatar object URL cache", () => {
  function makeCache(
    overrides: {
      ttlMs?: number;
      maxConcurrent?: number;
      maxEntries?: number;
      now?: () => number;
    } = {},
  ) {
    let created = 0;
    const revoked: string[] = [];
    const cache = new AvatarUrlCache({
      ttlMs: overrides.ttlMs ?? 1_000,
      maxConcurrent: overrides.maxConcurrent ?? 4,
      maxEntries: overrides.maxEntries ?? 200,
      now: overrides.now ?? (() => 0),
      createUrl: () => `blob:${++created}`,
      revokeUrl: (url) => {
        revoked.push(url);
      },
    });
    return { cache, revoked, createdCount: () => created };
  }

  it("deduplicates concurrent loads and keeps the URL until it expires", async () => {
    const { cache, revoked } = makeCache();
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return {} as Blob;
    };

    const [first, second] = await Promise.all([
      cache.acquire("chat:a", loader),
      cache.acquire("chat:a", loader),
    ]);

    expect(loads).toBe(1);
    expect(first.url).toBe(second.url);
    expect(first.url).toBe("blob:1");

    first.release();
    second.release();
    // Retained for the TTL so a remount does not refetch.
    expect(revoked).toEqual([]);
    expect(cache.size).toBe(1);

    // Releasing twice must not revoke twice.
    second.release();
    cache.clear();
    expect(revoked).toEqual(["blob:1"]);
    expect(cache.size).toBe(0);
  });

  it("refetches after a cached URL reaches its TTL", async () => {
    let now = 100;
    const { cache, revoked, createdCount } = makeCache({
      ttlMs: 500,
      now: () => now,
    });
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return {} as Blob;
    };

    const first = await cache.acquire("chat:a", loader);
    expect(loads).toBe(1);
    now = 200;
    const cached = await cache.acquire("chat:a", loader);
    expect(loads).toBe(1);
    expect(cached.url).toBe(first.url);
    cached.release();

    now = 600;
    const second = await cache.acquire("chat:a", loader);
    expect(loads).toBe(2);
    expect(second.url).not.toBe(first.url);
    expect(createdCount()).toBe(2);
    // The expired entry was handed to a mounted avatar; it revokes on release.
    expect(revoked).toEqual([]);
    first.release();
    expect(revoked).toEqual(["blob:1"]);
    second.release();
    expect(revoked).toEqual(["blob:1"]);
    cache.clear();
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });

  it("does not cache failures", async () => {
    const { cache, revoked } = makeCache();
    let attempts = 0;
    const failing = async () => {
      attempts += 1;
      throw new Error("offline");
    };
    await expect(cache.acquire("chat:a", failing)).rejects.toThrow("offline");
    expect(cache.size).toBe(0);
    expect(cache.pending).toBe(0);
    const working = await cache.acquire("chat:a", async () => {
      attempts += 1;
      return {} as Blob;
    });
    expect(attempts).toBe(2);
    working.release();
    expect(revoked).toEqual([]);
    cache.clear();
    expect(revoked).toEqual(["blob:1"]);
  });

  it("evicts the oldest unreferenced URL beyond the entry cap", async () => {
    const { cache, revoked } = makeCache({ maxEntries: 2 });
    const loader = async () => ({}) as Blob;
    for (const key of ["a", "b", "c"]) {
      const handle = await cache.acquire(key, loader);
      handle.release();
    }
    expect(cache.size).toBe(2);
    expect(revoked).toEqual(["blob:1"]);
  });

  it("invalidates a cached URL so a retry actually refetches", async () => {
    const { cache, revoked } = makeCache();
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return {} as Blob;
    };
    const handle = await cache.acquire("chat:a", loader);
    cache.invalidate("chat:a");
    const again = await cache.acquire("chat:a", loader);
    expect(loads).toBe(2);
    handle.release();
    expect(revoked).toEqual(["blob:1"]);
    again.release();
    cache.clear();
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });

  it("aborts the shared request when its last consumer cancels", async () => {
    const { cache } = makeCache({ maxConcurrent: 1 });
    const controller = new AbortController();
    const sharedSignals: AbortSignal[] = [];
    const first = cache.acquire(
      "a",
      (signal) => {
        sharedSignals.push(signal);
        return new Promise<Blob>((_, reject) => {
          signal.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      },
      controller.signal,
    );
    const second = cache.acquire("b", async () => ({}) as Blob);
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(sharedSignals[0]?.aborted).toBe(true);
    const handle = await second;
    expect(handle.url).toBe("blob:1");
    handle.release();
  });

  it("caps simultaneous loads", async () => {
    const { cache } = makeCache({ maxConcurrent: 2 });
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    let started = 0;
    const pending: Array<() => void> = [];
    const loader = () =>
      new Promise<Blob>((resolve) => {
        started += 1;
        pending.push(() => resolve({} as Blob));
      });

    const one = cache.acquire("a", loader);
    const two = cache.acquire("b", loader);
    const three = cache.acquire("c", loader);

    await flush();
    expect(started).toBe(2);

    pending.shift()?.();
    await flush();
    expect(started).toBe(3);

    pending.shift()?.();
    pending.shift()?.();
    await Promise.all([one, two, three]);
  });
});
