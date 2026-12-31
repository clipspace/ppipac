import { describe, expect, it } from "vitest";

import {
  AvatarFailureCache,
  avatarQueryString,
  avatarVariantKey,
  avatarVariantSize,
  canFetchSenderAvatar,
  canonicalAvatarUri,
  chatAvatarApiUri,
  chatAvatarCacheKey,
  chatAvatarVersion,
  firstLoadable,
  fullAvatarUri,
  isServerAvatarUri,
  senderAvatarApiUri,
  senderAvatarCacheKey,
  sourceHasProfilePhotos,
} from "./avatars";

describe("avatar source rules", () => {
  it("allows profile photos for WhatsApp and Instagram", () => {
    expect(sourceHasProfilePhotos("whatsapp")).toBe(true);
    expect(sourceHasProfilePhotos("instagram")).toBe(true);
    expect(sourceHasProfilePhotos("telegram")).toBe(false);
    expect(sourceHasProfilePhotos("snapchat")).toBe(false);
    expect(sourceHasProfilePhotos("local")).toBe(false);
    expect(sourceHasProfilePhotos("sms")).toBe(false);
    expect(sourceHasProfilePhotos(null)).toBe(false);
  });

  it("accepts WhatsApp JIDs and Instagram numeric sender ids", () => {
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

describe("avatar variant sizing and URL query params", () => {
  it("maps display sizes to the server's 64/128/256 variants", () => {
    expect(avatarVariantSize(28)).toBe(64);
    expect(avatarVariantSize(20)).toBe(64);
    expect(avatarVariantSize(36)).toBe(128);
    expect(avatarVariantSize(44)).toBe(128);
    expect(avatarVariantSize(64)).toBe(128);
    expect(avatarVariantSize(96)).toBe(256);
    expect(avatarVariantSize(0)).toBe(64);
    expect(avatarVariantSize(Number.NaN)).toBe(64);
  });

  it("builds query strings for version and size without breaking either param", () => {
    expect(avatarQueryString({})).toBe("");
    expect(avatarQueryString({ version: null, size: null })).toBe("");
    expect(avatarQueryString({ size: 44 })).toBe("?s=128");
    expect(avatarQueryString({ size: 28 })).toBe("?s=64");
    expect(avatarQueryString({ version: "group-v2" })).toBe("?v=group-v2");
    expect(avatarQueryString({ version: "group v2", size: 44 })).toBe(
      "?v=group%20v2&s=128",
    );
  });
});

describe("avatar failure cache", () => {
  it("remembers a failure only until the TTL expires", () => {
    const cache = new AvatarFailureCache(60_000, 10);
    cache.mark("chat:1", 1_000);
    expect(cache.isMissing("chat:1", 1_000)).toBe(true);
    expect(cache.isMissing("chat:1", 60_999)).toBe(true);
    expect(cache.retryAfter("chat:1", 60_999)).toBe(1);
    expect(cache.isMissing("chat:1", 61_000)).toBe(false);
    expect(cache.retryAfter("chat:1", 61_000)).toBe(0);
    expect(cache.size).toBe(0);
  });

  it("is bounded and evicts the least recently failed key", () => {
    const cache = new AvatarFailureCache(60_000, 2);
    cache.mark("a", 1);
    cache.mark("b", 2);
    cache.mark("a", 3);
    cache.mark("c", 4);
    expect(cache.size).toBe(2);
    expect(cache.isMissing("b", 5)).toBe(false);
    expect(cache.isMissing("a", 5)).toBe(true);
    expect(cache.isMissing("c", 5)).toBe(true);
  });

  it("backs off exponentially on repeated failures, capped at the maximum", () => {
    const cache = new AvatarFailureCache(60_000, 10, 5 * 60_000);
    cache.mark("chat:1", 0);
    expect(cache.retryAfter("chat:1", 0)).toBe(60_000);
    cache.mark("chat:1", 60_000); // second failure: 2 min
    expect(cache.retryAfter("chat:1", 60_000)).toBe(120_000);
    cache.mark("chat:1", 180_000); // third: 4 min
    expect(cache.retryAfter("chat:1", 180_000)).toBe(240_000);
    cache.mark("chat:1", 420_000); // fourth: capped at 5 min
    expect(cache.retryAfter("chat:1", 420_000)).toBe(300_000);
  });

  it("clears all failures so avatars can retry after invalidation", () => {
    const cache = new AvatarFailureCache();
    cache.mark("chat:1", 100);
    cache.mark("sender:1:42", 100);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.isMissing("chat:1", 101)).toBe(false);
    expect(cache.isMissing("sender:1:42", 101)).toBe(false);
    // A failure can be recorded again after a clear.
    cache.mark("chat:1", 102);
    expect(cache.isMissing("chat:1", 103)).toBe(true);
  });

  it("keeps escalating backoff after an expired entry was pruned", () => {
    const cache = new AvatarFailureCache(60_000, 10, 10 * 60_000);
    cache.mark("chat:1", 0);
    expect(cache.retryAfter("chat:1", 60_000)).toBe(0);
    expect(cache.size).toBe(0);
    // The streak survives pruning, so the next failure doubles the TTL.
    cache.mark("chat:1", 60_001);
    expect(cache.retryAfter("chat:1", 60_001)).toBe(120_000);
    expect(cache.retryAfter("chat:1", 180_001)).toBe(0);
    cache.mark("chat:1", 180_002);
    expect(cache.retryAfter("chat:1", 180_002)).toBe(240_000);
    // A successful load forgets the streak and starts back at 60 s.
    cache.forget("chat:1");
    cache.mark("chat:1", 500_000);
    expect(cache.retryAfter("chat:1", 500_000)).toBe(60_000);
  });
});

describe("group avatar version", () => {
  it("changes when the participant list changes and stays stable otherwise", () => {
    const group = { kind: "group", avatar_url: null };
    const members = [
      { id: "7", name: "Friend" },
      { id: "8", name: "Other" },
    ];
    const first = chatAvatarVersion(group, members);
    expect(first).toBeTruthy();
    expect(chatAvatarVersion(group, [...members].reverse())).toBe(first);
    expect(
      chatAvatarVersion(group, [...members, { id: "9", name: "New" }]),
    ).not.toBe(first);
    expect(
      chatAvatarVersion(group, [
        { id: "7", name: "Renamed" },
        { id: "8", name: "Other" },
      ]),
    ).not.toBe(first);
    expect(
      chatAvatarVersion({ ...group, avatar_url: "https://x/photo" }, members),
    ).not.toBe(first);
  });

  it("gives a versioned group avatar its own failure cache key", () => {
    const first = chatAvatarCacheKey("chat-1", "version-a");
    const second = chatAvatarCacheKey("chat-1", "version-b");
    expect(first).toBe("chat:chat-1:version-a");
    expect(second).not.toBe(first);
    expect(chatAvatarCacheKey("chat-1", null)).toBe("chat:chat-1");
    expect(chatAvatarCacheKey("chat-1", "")).toBe("chat:chat-1");
  });

  it("gives each avatar size variant its own failure cache key", () => {
    expect(chatAvatarCacheKey("chat-1", "version-a", 28)).toBe(
      "chat:chat-1:version-a:s=64",
    );
    expect(chatAvatarCacheKey("chat-1", "version-a", 44)).toBe(
      "chat:chat-1:version-a:s=128",
    );
    expect(chatAvatarCacheKey("chat-1", null, 44)).toBe("chat:chat-1:s=128");
    expect(chatAvatarCacheKey("chat-1", null, 96)).toBe("chat:chat-1:s=256");
    expect(chatAvatarCacheKey("chat-1", "version-a")).toBe(
      "chat:chat-1:version-a",
    );
    const small = senderAvatarCacheKey("chat-1", "42", 28);
    const large = senderAvatarCacheKey("chat-1", "42", 44);
    expect(small).toBe("sender:chat-1:42:s=64");
    expect(large).toBe("sender:chat-1:42:s=128");
    expect(small).not.toBe(large);
    expect(avatarVariantKey("sender:chat-1:42", null)).toBe(
      "sender:chat-1:42",
    );
  });

  it("has no version for direct chats or before participants are known", () => {
    expect(chatAvatarVersion({ kind: "direct" }, [{ id: "7", name: "A" }])).toBeNull();
    expect(chatAvatarVersion({ kind: "group" }, [])).toBeNull();
    expect(chatAvatarVersion({ kind: "group" }, undefined)).toBeNull();
    expect(chatAvatarVersion(null, [{ id: "7" }])).toBeNull();
  });
});

describe("canonical avatar URLs for notification seeds", () => {
  const base = "https://ppipac.example";
  const senderHex = "616e6e6140732e77686174736170702e6e6574";

  it("rewrites signed notify routes to canonical API routes without the token", () => {
    expect(
      canonicalAvatarUri(
        `${base}/api/v1/notify/avatar/user-1/chat-1/secret-token?v=abc123`,
      ),
    ).toBe(`${base}/api/v1/chats/chat-1/avatar?v=abc123`);
    expect(
      canonicalAvatarUri(
        `${base}/api/v1/notify/sender/user-1/chat-1/${senderHex}/secret-token?v=def456`,
      ),
    ).toBe(
      `${base}/api/v1/chats/chat-1/senders/anna%40s.whatsapp.net/avatar?v=def456`,
    );
  });

  it("uses the configured API origin and keeps other URLs untouched", () => {
    expect(
      canonicalAvatarUri(
        `${base}/api/v1/notify/avatar/u/c/t?v=1`,
        "https://api.ppipac.example/",
      ),
    ).toBe("https://api.ppipac.example/api/v1/chats/c/avatar?v=1");
    expect(canonicalAvatarUri("https://cdn.example/a.jpg?v=2")).toBe(
      "https://cdn.example/a.jpg?v=2",
    );
    expect(canonicalAvatarUri("  https://cdn.example/a.jpg  ")).toBe(
      "https://cdn.example/a.jpg",
    );
    expect(canonicalAvatarUri("")).toBeNull();
    expect(canonicalAvatarUri(null)).toBeNull();
  });

  it("builds the same canonical route shape the API uses", () => {
    expect(chatAvatarApiUri(base, "chat-1", { version: "v2", size: 44 })).toBe(
      `${base}/api/v1/chats/chat-1/avatar?v=v2&s=128`,
    );
    expect(
      senderAvatarApiUri(base, "chat-1", "anna@s.whatsapp.net", { size: 28 }),
    ).toBe(
      `${base}/api/v1/chats/chat-1/senders/anna%40s.whatsapp.net/avatar?s=64`,
    );
  });
});

describe("full-size avatar", () => {
  const base = "https://ppipac.example";
  const chat = `${base}/api/v1/chats/c%401/avatar`;

  it("replaces the thumbnail parameters and keeps the version", () => {
    expect(fullAvatarUri(`${chat}?v=abc&s=128&r=2`, base)).toBe(
      `${chat}?v=abc&size=full`,
    );
    expect(fullAvatarUri(chat, `${base}/`)).toBe(`${chat}?size=full`);
    expect(
      fullAvatarUri(`${base}/api/v1/chats/c/senders/42/avatar?s=64`, base),
    ).toBe(`${base}/api/v1/chats/c/senders/42/avatar?size=full`);
  });

  it("never treats a foreign URL as the server's own", () => {
    for (const uri of [
      "https://cdn.example/a.jpg?s=1",
      "https://ppipac.example.evil.com/api/v1/chats/c/avatar",
      `${base}/api/v1/chats/c/media/1`,
      `https://evil.example/?u=${chat}`,
    ]) {
      expect(isServerAvatarUri(uri, base)).toBe(false);
      expect(fullAvatarUri(uri, base)).toBeNull();
    }
    expect(isServerAvatarUri("/api/v1/chats/c/avatar", "")).toBe(false);
  });

  it("falls back to the thumbnail when the full photo fails", async () => {
    const tried: string[] = [];
    const result = await firstLoadable(["full", "small"], async (uri) => {
      tried.push(uri);
      if (uri === "full") throw new Error("503");
      return uri;
    });
    expect(result).toBe("small");
    expect(tried).toEqual(["full", "small"]);
    await expect(
      firstLoadable(["full", "small"], async (uri) => {
        throw new Error(uri);
      }),
    ).rejects.toThrow("small");
  });
});
