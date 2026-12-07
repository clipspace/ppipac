import { describe, expect, it } from "vitest";

import { createCachedAsync } from "./cached-async";

describe("createCachedAsync", () => {
  it("shares one in-flight load between concurrent callers", async () => {
    let calls = 0;
    const cache = createCachedAsync(async () => {
      calls += 1;
      await Promise.resolve();
      return "https://ppipac.solta.tech";
    });

    const [first, second, third] = await Promise.all([
      cache.get(),
      cache.get(),
      cache.get(),
    ]);

    expect(first).toBe("https://ppipac.solta.tech");
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(calls).toBe(1);
    expect(cache.peek()).toBe(first);
  });

  it("caches null, so an unconfigured device stays unconfigured", async () => {
    let calls = 0;
    const cache = createCachedAsync(async () => {
      calls += 1;
      return null;
    });

    expect(await cache.get()).toBeNull();
    expect(await cache.get()).toBeNull();
    expect(calls).toBe(1);
    expect(cache.peek()).toBeNull();
  });

  it("retries after a rejection", async () => {
    let calls = 0;
    const cache = createCachedAsync(async () => {
      calls += 1;
      if (calls === 1) throw new Error("sqlite busy");
      return "http://ppipac.local";
    });

    await expect(cache.get()).rejects.toThrow("sqlite busy");
    expect(cache.peek()).toBeUndefined();
    expect(await cache.get()).toBe("http://ppipac.local");
    expect(calls).toBe(2);
  });

  it("set and reset replace the cached value", async () => {
    let calls = 0;
    const cache = createCachedAsync(async () => {
      calls += 1;
      return `load-${calls}`;
    });

    cache.set("explicit");
    expect(cache.peek()).toBe("explicit");
    expect(await cache.get()).toBe("explicit");
    expect(calls).toBe(0);

    cache.reset();
    expect(cache.peek()).toBeUndefined();
    expect(await cache.get()).toBe("load-1");
  });
});
