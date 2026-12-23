import { describe, expect, it } from "vitest";

import {
  TIKTOK_FEED_MAX_URLS,
  addTikTokUrl,
  feedPostFromTikTokOEmbed,
  normalizeTikTokOEmbedResponse,
  normalizeTikTokUrl,
  normalizeTikTokUrlList,
  removeTikTokUrl,
  tiktokFeedCacheScope,
  tiktokOEmbedErrorCode,
  tiktokUrlSetKey,
  tiktokUsernameFromUrl,
  tiktokVideoIdFromUrl,
} from "./tiktok-feed";
import type { TikTokOEmbedResponse } from "./types";

describe("TikTok URL validation and normalization", () => {
  it("accepts full video links and short links on the allowlist", () => {
    expect(
      normalizeTikTokUrl(
        " https://www.tiktok.com/@alice/video/1234567890123?is_from=1#x ",
      ),
    ).toBe("https://www.tiktok.com/@alice/video/1234567890123?is_from=1");
    expect(normalizeTikTokUrl("https://tiktok.com/@a.b_c-d/video/42/")).toBe(
      "https://tiktok.com/@a.b_c-d/video/42",
    );
    expect(normalizeTikTokUrl("http://m.tiktok.com/@alice/video/42")).toBe(
      "http://m.tiktok.com/@alice/video/42",
    );
    expect(normalizeTikTokUrl("https://WWW.TIKTOK.COM/@alice/video/42")).toBe(
      "https://www.tiktok.com/@alice/video/42",
    );
    expect(normalizeTikTokUrl("https://vm.tiktok.com/ZM8abc123/")).toBe(
      "https://vm.tiktok.com/ZM8abc123",
    );
    expect(normalizeTikTokUrl("https://vt.tiktok.com/ZS123abc")).toBe(
      "https://vt.tiktok.com/ZS123abc",
    );
    expect(normalizeTikTokUrl("https://www.tiktok.com/@alice/video/42")).toBe(
      "https://www.tiktok.com/@alice/video/42",
    );
    // 256-byte short path (two valid segments) is accepted, matching server.
    expect(
      normalizeTikTokUrl(
        `https://vm.tiktok.com/${"a".repeat(128)}/${"b".repeat(127)}`,
      ),
    ).toBe(`https://vm.tiktok.com/${"a".repeat(128)}/${"b".repeat(127)}`);
  });

  it("rejects other schemes, hosts, credentials, ports and paths", () => {
    for (const bad of [
      "",
      "   ",
      null,
      42,
      "ftp://www.tiktok.com/@alice/video/42",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://evil.com/@alice/video/42",
      "https://www.tiktok.com.evil.com/@alice/video/42",
      "https://sub.www.tiktok.com/@alice/video/42",
      "https://www.tiktok.com@evil.com/@alice/video/42",
      "https://user:pass@www.tiktok.com/@alice/video/42",
      "https://www.tiktok.com:8443/@alice/video/42",
      "https://www.tiktok.com/@alice/photo/42",
      "https://www.tiktok.com/@alice/video/",
      "https://www.tiktok.com/@/video/42",
      "https://www.tiktok.com/@alice/video/42/extra",
      "https://www.tiktok.com/user/alice",
      "https://vm.tiktok.com/",
      "https://vm.tiktok.com/a/b/c/d",
      `https://www.tiktok.com/@alice/video/${"1".repeat(65)}`,
      `https://vm.tiktok.com/${"a".repeat(129)}`,
      // Short path total > 256 bytes even though each segment is <= 128.
      `https://vm.tiktok.com/${"a".repeat(128)}/${"b".repeat(128)}/${"c"}`,
      `https://www.tiktok.com/@alice/video/42?x=${"a".repeat(500)}`,
    ]) {
      expect(normalizeTikTokUrl(bad), String(bad)).toBeNull();
    }
  });

  it("extracts video ids and usernames", () => {
    expect(
      tiktokVideoIdFromUrl(
        "https://www.tiktok.com/@alice/video/1234567890123?is_from=1",
      ),
    ).toBe("1234567890123");
    expect(tiktokVideoIdFromUrl("https://vm.tiktok.com/ZM8abc123/")).toBe(
      "ZM8abc123",
    );
    expect(tiktokVideoIdFromUrl("https://evil.com/@a/video/1")).toBeNull();
    expect(tiktokUsernameFromUrl("https://www.tiktok.com/@alice")).toBe("alice");
    expect(
      tiktokUsernameFromUrl("https://www.tiktok.com/@alice/video/42"),
    ).toBe("alice");
    expect(tiktokUsernameFromUrl("https://vm.tiktok.com/ZM8abc123/")).toBeNull();
    expect(tiktokUsernameFromUrl("https://evil.com/@alice")).toBeNull();
  });
});

describe("curated URL list helpers", () => {
  const a = "https://www.tiktok.com/@alice/video/1001";
  const b = "https://www.tiktok.com/@bob/video/1002";

  it("adds, dedupes, validates and reports status", () => {
    expect(addTikTokUrl([], ` ${a}/ `)).toEqual({
      urls: [a],
      status: "added",
      url: a,
    });
    expect(addTikTokUrl([a], a)).toEqual({ urls: [a], status: "duplicate" });
    expect(addTikTokUrl([a], "https://example.com/x")).toEqual({
      urls: [a],
      status: "invalid",
    });
    expect(addTikTokUrl([a], "")).toEqual({ urls: [a], status: "invalid" });
  });

  it("bounds the list at 50 unique URLs", () => {
    const many = Array.from(
      { length: TIKTOK_FEED_MAX_URLS },
      (_, index) => `https://www.tiktok.com/@user/video/${1000 + index}`,
    );
    expect(addTikTokUrl(many, b)).toEqual({
      urls: many,
      status: "limit",
    });
    const overflowing = normalizeTikTokUrlList([...many, b]);
    expect(overflowing).toHaveLength(TIKTOK_FEED_MAX_URLS);
  });

  it("removes one URL and changes the cache scope", () => {
    const list = normalizeTikTokUrlList([a, a, b, "bad"]);
    expect(list).toEqual([a, b]);
    expect(removeTikTokUrl(list, `${a}/`)).toEqual([b]);
    expect(tiktokUrlSetKey([a, b])).not.toBe(tiktokUrlSetKey([a]));
    expect(tiktokUrlSetKey([b, a])).not.toBe(tiktokUrlSetKey([a, b]));
    expect(tiktokFeedCacheScope([a])).toContain("curated-1-");
    expect(tiktokUrlSetKey(["bad"])).toBe(tiktokUrlSetKey([]));
  });
});

describe("TikTok oEmbed response and FeedPost normalization", () => {
  const requestUrl = "https://www.tiktok.com/@alice/video/1234567890123";
  const response: TikTokOEmbedResponse = {
    status: "ok",
    url: requestUrl,
    title: "  A cool clip  ",
    author_name: "Alice",
    author_url: "https://www.tiktok.com/@alice",
    thumbnail_url: "https://p16.tiktokcdn.example/poster.jpg",
    width: 720,
    height: 1280,
    html: "<blockquote/>",
  };

  it("maps full oEmbed metadata to a TikTok FeedPost", () => {
    const post = feedPostFromTikTokOEmbed(response, requestUrl);
    expect(post).toEqual({
      id: "tiktok:1234567890123",
      platform: "tiktok",
      author: {
        id: "alice",
        username: "alice",
        displayName: "Alice",
        avatarUrl: null,
        url: "https://www.tiktok.com/@alice",
      },
      caption: "A cool clip",
      media: [
        {
          id: "1234567890123-poster",
          kind: "photo",
          url: "https://p16.tiktokcdn.example/poster.jpg",
          videoUrl: null,
          width: 720,
          height: 1280,
          durationMs: null,
        },
      ],
      permalink: requestUrl,
      sourceRef: "1234567890123",
    });
    expect(post?.likeCount).toBeUndefined();
    expect(post?.commentCount).toBeUndefined();
  });

  it("handles missing optional fields and insecure thumbnails", () => {
    const post = feedPostFromTikTokOEmbed(
      {
        status: "ok",
        url: requestUrl,
        title: "",
        thumbnail_url: "http://insecure.example/p.jpg",
      },
      requestUrl,
    );
    expect(post?.id).toBe("tiktok:1234567890123");
    expect(post?.author).toEqual({
      id: "alice",
      username: "alice",
      displayName: "alice",
      avatarUrl: null,
    });
    expect(post?.caption).toBe("");
    expect(post?.media).toEqual([]);

    for (const bad of [
      "javascript:alert(1)",
      "ftp://cdn.example/p.jpg",
      "data:image/png;base64,abc",
      "",
    ]) {
      const withoutPoster = feedPostFromTikTokOEmbed(
        { ...response, thumbnail_url: bad },
        requestUrl,
      );
      expect(withoutPoster?.media, bad).toEqual([]);
    }
  });

  it("resolves short links from the embed cite, not the echoed short URL", () => {
    const shortUrl = "https://vm.tiktok.com/ZM8abc123";
    const canonical = "https://www.tiktok.com/@alice/video/987654321";
    const post = feedPostFromTikTokOEmbed(
      {
        status: "ok",
        // Server echoes the canonical request URL (the short link here).
        url: shortUrl,
        title: "short",
        author_name: "Alice",
        author_url: "https://www.tiktok.com/@alice",
        thumbnail_url: "https://cdn.example/p.jpg",
        html: `<blockquote class="tiktok-embed" cite="${canonical}" data-video-id="987654321"><section></section></blockquote>`,
      },
      shortUrl,
    );
    expect(post?.id).toBe("tiktok:987654321");
    expect(post?.sourceRef).toBe("987654321");
    expect(post?.author.username).toBe("alice");
    expect(post?.permalink).toBe(canonical);
    expect(post?.media[0]?.id).toBe("987654321-poster");

    const escaped = feedPostFromTikTokOEmbed(
      {
        status: "ok",
        url: shortUrl,
        title: "short",
        author_name: "Alice",
        author_url: "https://www.tiktok.com/@alice",
        html: `<blockquote cite='https://www.tiktok.com/@alice/video/987654321?lang=en&amp;x=1'></blockquote>`,
      },
      shortUrl,
    );
    expect(escaped?.id).toBe("tiktok:987654321");
    expect(escaped?.permalink).toBe(
      "https://www.tiktok.com/@alice/video/987654321?lang=en&x=1",
    );

    const viaDataId = feedPostFromTikTokOEmbed(
      {
        status: "ok",
        url: shortUrl,
        title: "short",
        author_name: "Alice",
        author_url: "https://www.tiktok.com/@alice",
        html: `<blockquote data-video-id="555444333"></blockquote>`,
      },
      shortUrl,
    );
    expect(viaDataId?.id).toBe("tiktok:555444333");
    expect(viaDataId?.sourceRef).toBe("555444333");
    expect(viaDataId?.permalink).toBe(shortUrl);

    // A full request URL still beats html metadata and uses the numeric id.
    const full = feedPostFromTikTokOEmbed(
      {
        status: "ok",
        url: canonical,
        title: "short",
        author_name: "Alice",
        author_url: "https://www.tiktok.com/@alice",
      },
      canonical,
    );
    expect(full?.id).toBe("tiktok:987654321");
    expect(full?.permalink).toBe(canonical);
  });

  it("falls back to a metadata hash so two short links dedupe", () => {
    const base = {
      status: "ok" as const,
      title: "same clip",
      author_name: "Alice",
      author_url: "https://www.tiktok.com/@alice",
      thumbnail_url: "https://cdn.example/same.jpg",
      html: "<blockquote/>",
    };
    const first = feedPostFromTikTokOEmbed(
      { ...base, url: "https://vm.tiktok.com/AAA111" },
      "https://vm.tiktok.com/AAA111",
    );
    const second = feedPostFromTikTokOEmbed(
      { ...base, url: "https://vt.tiktok.com/BBB222" },
      "https://vt.tiktok.com/BBB222",
    );
    const different = feedPostFromTikTokOEmbed(
      { ...base, url: "https://vm.tiktok.com/CCC333", title: "other clip" },
      "https://vm.tiktok.com/CCC333",
    );
    expect(first?.id).toMatch(/^tiktok:meta-[0-9a-f]{16}$/);
    expect(second?.id).toBe(first?.id);
    expect(second?.sourceRef).toBe(first?.sourceRef);
    expect(second?.media[0]?.id).toBe(first?.media[0]?.id);
    expect(different?.id).not.toBe(first?.id);
    expect(first?.permalink).toBe("https://vm.tiktok.com/AAA111");
    expect(second?.author.username).toBe("alice");
  });

  it("still produces a stable id from the request when fields are missing", () => {
    const post = feedPostFromTikTokOEmbed(
      {
        status: "ok",
        url: "",
        title: "only title",
        author_name: "Some One",
        thumbnail_url: "https://cdn.example/p.jpg",
      },
      `${requestUrl}/`,
    );
    expect(post?.id).toBe("tiktok:1234567890123");
    expect(post?.author.username).toBe("alice");
    expect(post?.author.displayName).toBe("Some One");
    expect(post?.permalink).toBe(requestUrl);
    expect(post?.media[0]?.width).toBeNull();
    expect(post?.media[0]?.height).toBeNull();
    expect(feedPostFromTikTokOEmbed(null, requestUrl)).toBeNull();
  });

  it("validates the proxy envelope defensively", () => {
    expect(normalizeTikTokOEmbedResponse(response)).toEqual({
      status: "ok",
      url: requestUrl,
      title: "A cool clip",
      author_name: "Alice",
      author_url: "https://www.tiktok.com/@alice",
      thumbnail_url: "https://p16.tiktokcdn.example/poster.jpg",
      width: 720,
      height: 1280,
      html: "<blockquote/>",
    });
    expect(
      normalizeTikTokOEmbedResponse({
        status: "ok",
        url: requestUrl,
        title: "t",
        author_name: "  ",
        width: -1,
        height: "abc",
      }),
    ).toEqual({ status: "ok", url: requestUrl, title: "t" });
    expect(normalizeTikTokOEmbedResponse(null)).toBeNull();
    expect(normalizeTikTokOEmbedResponse({ status: "error", url: requestUrl })).toBeNull();
    expect(normalizeTikTokOEmbedResponse({ status: "ok", url: "  " })).toBeNull();
  });

  it("maps oEmbed proxy HTTP statuses to contract error codes", () => {
    expect(tiktokOEmbedErrorCode(400, "bad_request")).toBe("invalid_request");
    expect(tiktokOEmbedErrorCode(404, "http_error")).toBe("not_found");
    expect(tiktokOEmbedErrorCode(429, "http_error")).toBe("rate_limited");
    expect(tiktokOEmbedErrorCode(502, "internal_error")).toBe(
      "bridge_unavailable",
    );
    expect(tiktokOEmbedErrorCode(401, "unauthorized")).toBe("unauthorized");
    expect(tiktokOEmbedErrorCode(0, "network_error")).toBe("network_error");
  });
});
