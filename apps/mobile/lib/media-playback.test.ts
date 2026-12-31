import { describe, expect, it } from "vitest";

import {
  absolutizeInstagramFeedPage,
  absolutizeInstagramReelsPage,
  classifyPlaybackError,
  expoVideoSource,
  hasSignedStreamToken,
  logPlaybackFailure,
  mediaPlaybackUrlCandidates,
  mediaRequestHeaders,
  pickStreamUrl,
  planPlaybackRetry,
  playbackErrorDiagnostic,
  playbackErrorMessageKey,
  resolveMediaPlaybackSource,
  resolvePlaybackUrl,
  withCacheBust,
} from "./media-playback";
import { feedPermalink } from "./feed-actions";
import type { InstagramFeedPage, InstagramReelsPage } from "./types";

const STREAM_BASE = "https://ppipac.test/api/v1/instagram/media/stream";
const PROXY =
  `${STREAM_BASE}?account_id=a&url=https%3A%2F%2Fscontent.cdninstagram.com%2Fv.mp4` +
  "&shortcode=AbCdE12345&index=0&token=1a2b.abcdef";
const CDN = "https://scontent.cdninstagram.com/v.mp4?oe=EXPIRED";

describe("playback URL resolution", () => {
  it("picks stream URLs from all supported server field aliases", () => {
    expect(pickStreamUrl({ stream_url: PROXY })).toBe(PROXY);
    expect(pickStreamUrl({ streamUrl: PROXY })).toBe(PROXY);
    expect(pickStreamUrl({ media_proxy_url: PROXY })).toBe(PROXY);
    expect(pickStreamUrl({ mediaProxyUrl: PROXY })).toBe(PROXY);
    expect(pickStreamUrl({ proxy_url: PROXY })).toBe(PROXY);
    expect(pickStreamUrl({ proxyUrl: PROXY })).toBe(PROXY);
    expect(pickStreamUrl({ stream_url: "/api/v1/instagram/media/stream?token=x" })).toBe(
      "/api/v1/instagram/media/stream?token=x",
    );
    expect(pickStreamUrl({ stream_url: null })).toBeNull();
    expect(pickStreamUrl({ stream_url: "javascript:alert(1)" })).toBeNull();
    expect(pickStreamUrl({ stream_url: "//evil.example/x.mp4" })).toBeNull();
    expect(pickStreamUrl({ stream_url: "file:///sdcard/x.mp4" })).toBeNull();
  });

  it("resolves relative stream URLs against the API base and preserves tokens", () => {
    expect(
      resolvePlaybackUrl("/api/v1/instagram/media/stream?token=abc", "https://ppipac.test/"),
    ).toBe("https://ppipac.test/api/v1/instagram/media/stream?token=abc");
    expect(resolvePlaybackUrl(PROXY, "https://ppipac.test")).toBe(PROXY);
    expect(resolvePlaybackUrl("/api/v1/x", null)).toBeNull();
    expect(resolvePlaybackUrl("not a url", "https://ppipac.test")).toBeNull();
  });

  it("prefers the stable proxy URL over the expiring direct CDN URL", () => {
    const source = resolveMediaPlaybackSource(
      { kind: "video", videoUrl: CDN, streamUrl: PROXY },
      { baseUrl: "https://ppipac.test" },
    );
    expect(source).toEqual({ uri: PROXY, proxy: true });
  });

  it("falls back to the direct CDN URL on an old server without a proxy", () => {
    const source = resolveMediaPlaybackSource(
      { kind: "video", videoUrl: CDN },
      { baseUrl: "https://ppipac.test", token: "bearer-secret" },
    );
    expect(source).toEqual({ uri: CDN, proxy: false });
    expect(source?.headers).toBeUndefined();
  });

  it("adds a bearer header only for an unsigned same-origin proxy", () => {
    const relative = resolveMediaPlaybackSource(
      { kind: "video", videoUrl: CDN, streamUrl: "/api/v1/instagram/media/stream?url=x" },
      { baseUrl: "https://ppipac.test", token: "bearer-secret" },
    );
    expect(relative).toEqual({
      uri: "https://ppipac.test/api/v1/instagram/media/stream?url=x",
      proxy: true,
      headers: { Authorization: "Bearer bearer-secret" },
    });
    expect(expoVideoSource(relative!)).toEqual({
      uri: "https://ppipac.test/api/v1/instagram/media/stream?url=x",
      headers: { Authorization: "Bearer bearer-secret" },
    });
    // Signed proxy tokens authenticate themselves; no credential is attached.
    const signed = resolveMediaPlaybackSource(
      { kind: "video", videoUrl: CDN, streamUrl: PROXY },
      { baseUrl: "https://ppipac.test", token: "bearer-secret" },
    );
    expect(signed?.headers).toBeUndefined();
    expect(expoVideoSource(signed!)).toBe(PROXY);
    // Foreign proxy hosts never receive the app bearer token.
    const foreign = resolveMediaPlaybackSource(
      {
        kind: "video",
        videoUrl: CDN,
        streamUrl: "https://proxy.other.example/stream?url=x",
      },
      { baseUrl: "https://ppipac.test", token: "bearer-secret" },
    );
    expect(foreign?.headers).toBeUndefined();
    expect(mediaRequestHeaders(CDN, "https://ppipac.test", "bearer-secret")).toBeUndefined();
    expect(hasSignedStreamToken(PROXY)).toBe(true);
    expect(hasSignedStreamToken("https://ppipac.test/stream?exp=1&sig=2")).toBe(true);
    expect(hasSignedStreamToken("https://ppipac.test/stream?url=x")).toBe(false);
  });

  it("resolves relative proxy URLs for photos and keeps them proxy-flagged", () => {
    const source = resolveMediaPlaybackSource(
      {
        kind: "photo",
        url: "https://cdn.example/p.jpg",
        streamUrl: "/api/v1/instagram/media/stream?url=p",
      },
      { baseUrl: "https://ppipac.test" },
    );
    expect(source?.uri).toBe(
      "https://ppipac.test/api/v1/instagram/media/stream?url=p",
    );
    expect(source?.proxy).toBe(true);
  });

  it("cache-busts retried URLs without destroying query tokens", () => {
    const busted = withCacheBust(PROXY, 2);
    expect(busted).toContain("token=1a2b.abcdef");
    expect(busted).toContain("pp_t=2");
    expect(withCacheBust(busted, 3)).toContain("pp_t=3");
    expect(withCacheBust(busted, 3)).not.toContain("pp_t=2");
    expect(withCacheBust(CDN, null)).toBe(CDN);
    expect(withCacheBust(CDN, 0)).toBe(CDN);
    expect(withCacheBust("https://x.test/v.mp4#t=1", 4)).toBe(
      "https://x.test/v.mp4?pp_t=4#t=1",
    );
  });

  it("lists proxy then legacy CDN cache candidates without duplicates", () => {
    expect(
      mediaPlaybackUrlCandidates(
        { kind: "video", videoUrl: CDN, streamUrl: PROXY },
        { baseUrl: "https://ppipac.test" },
      ),
    ).toEqual([PROXY, CDN]);
    expect(
      mediaPlaybackUrlCandidates(
        { kind: "video", videoUrl: CDN },
        { baseUrl: "https://ppipac.test" },
      ),
    ).toEqual([CDN]);
    // Same URL in both fields appears once.
    expect(
      mediaPlaybackUrlCandidates({ kind: "video", videoUrl: CDN, streamUrl: CDN }),
    ).toEqual([CDN]);
  });

  it("exposes relative stream URLs as absolute at the API boundary", () => {
    const feed: InstagramFeedPage = {
      items: [
        {
          id: "p1",
          kind: "video",
          caption: "",
          author: { pk: "1", username: "a", full_name: "A", avatar_url: null },
          taken_at: null,
          like_count: 0,
          comment_count: 0,
          media: [
            {
              id: "m1",
              kind: "video",
              url: null,
              width: 1,
              height: 1,
              video_url: CDN,
              duration_ms: null,
              stream_url: "/api/v1/instagram/media/stream?url=v&token=t",
            },
          ],
          stream_url: "/api/v1/instagram/media/stream?url=v&token=t",
        },
      ],
      next_cursor: null,
    };
    const absolute = absolutizeInstagramFeedPage(feed, "https://ppipac.test/");
    expect(absolute.items[0]?.stream_url).toBe(
      "https://ppipac.test/api/v1/instagram/media/stream?url=v&token=t",
    );
    expect(absolute.items[0]?.media[0]?.stream_url).toBe(
      "https://ppipac.test/api/v1/instagram/media/stream?url=v&token=t",
    );
    expect(absolutizeInstagramFeedPage(feed, "")).toBe(feed);

    const reels: InstagramReelsPage = {
      items: [
        {
          id: "r1",
          caption: "",
          author: { pk: "1", username: "a", full_name: "A", avatar_url: null },
          taken_at: null,
          play_count: 0,
          like_count: 0,
          video_url: CDN,
          thumbnail_url: null,
          width: 1,
          height: 1,
          duration_ms: 1,
          stream_url: "/api/v1/instagram/media/stream?url=r",
        },
      ],
      next_cursor: null,
    };
    expect(
      absolutizeInstagramReelsPage(reels, "https://ppipac.test").items[0]?.stream_url,
    ).toBe("https://ppipac.test/api/v1/instagram/media/stream?url=r");
  });
});

describe("playback error classification", () => {
  const rawExo =
    "A playback exception has occurred: Source error java.io.IOException: " +
    "java.util.concurrent.ExecutionException: java.net.UnknownHostException: " +
    "Unable to resolve host \"scontent.cdninstagram.com\": No address associated with hostname";

  it("maps raw ExoPlayer/Java failures to classes, never raw strings", () => {
    expect(classifyPlaybackError(rawExo)).toBe("offline");
    expect(classifyPlaybackError({ message: rawExo })).toBe("offline");
    expect(classifyPlaybackError(new Error("UnknownHostException"))).toBe("offline");
    expect(
      classifyPlaybackError({ message: "Source error", code: "ENOTFOUND" }),
    ).toBe("offline");
    expect(
      classifyPlaybackError({ message: "The Internet connection appears to be offline." }),
    ).toBe("offline");
    // Make sure classification only ever returns a closed enum value.
    const kinds = new Set([
      "offline",
      "expired",
      "not_found",
      "unsupported",
      "generic",
    ]);
    expect(kinds.has(classifyPlaybackError(rawExo))).toBe(true);
  });

  it("detects expired links and HTTP 401/403/410", () => {
    expect(classifyPlaybackError({ status: 403, message: "Forbidden" })).toBe("expired");
    expect(classifyPlaybackError({ status: 401 })).toBe("expired");
    expect(classifyPlaybackError({ status: 410 })).toBe("expired");
    expect(
      classifyPlaybackError({
        message: 'Source error: Response code: 403 for https://cdn/x?token=abc',
      }),
    ).toBe("expired");
    expect(
      classifyPlaybackError({ message: '{"code":"media_token_expired","message":"token expired"}' }),
    ).toBe("expired");
    expect(classifyPlaybackError("HTTP 403 Forbidden")).toBe("expired");
  });

  it("detects missing videos, unsupported codecs and generic failures", () => {
    expect(classifyPlaybackError({ status: 404, message: "Not Found" })).toBe("not_found");
    expect(classifyPlaybackError("Response code: 404")).toBe("not_found");
    expect(classifyPlaybackError("This video is no longer available")).toBe("not_found");
    expect(
      classifyPlaybackError("MediaCodecRenderer: unsupported codec av1"),
    ).toBe("unsupported");
    expect(
      classifyPlaybackError("A playback exception has occurred: Source error"),
    ).toBe("generic");
    expect(classifyPlaybackError(null)).toBe("generic");
    expect(classifyPlaybackError({})).toBe("generic");
  });

  it("maps error classes to localized keys for reels and fullscreen video", () => {
    expect(playbackErrorMessageKey("offline", "reel")).toBe("playback.error.offline");
    expect(playbackErrorMessageKey("offline", "video")).toBe("playback.error.offline");
    expect(playbackErrorMessageKey("expired", "reel")).toBe("playback.error.expired");
    expect(playbackErrorMessageKey("not_found", "video")).toBe("playback.error.notFound");
    expect(playbackErrorMessageKey("unsupported", "reel")).toBe(
      "playback.error.unsupported",
    );
    expect(playbackErrorMessageKey("generic", "reel")).toBe(
      "experimental.reels.playbackFailed",
    );
    expect(playbackErrorMessageKey("generic", "video")).toBe(
      "a11y.videoCouldNotPlay",
    );
  });

  it("logs only sanitized diagnostics without URLs, tokens or PII", () => {
    const leaky = new Error(
      `UnknownHostException https://user:pass@cdn.example/v.mp4?token=SECRET_123 ` +
        "email alice@example.com Authorization: Bearer TOPSECRET",
    );
    const kind = classifyPlaybackError(leaky);
    const diagnostic = playbackErrorDiagnostic(leaky, kind);
    expect(diagnostic).toBe("kind=offline");
    expect(diagnostic).not.toContain("SECRET");
    expect(diagnostic).not.toContain("cdn.example");
    expect(diagnostic).not.toContain("alice");
    expect(diagnostic).not.toContain("TOPSECRET");
    const statusDiagnostic = playbackErrorDiagnostic({ status: 403, message: "secret" });
    expect(statusDiagnostic).toBe("kind=expired status=403");
    const originalWarn = console.warn;
    const logged: string[] = [];
    console.warn = (...args: unknown[]) => logged.push(String(args[0]));
    try {
      expect(logPlaybackFailure("reel", leaky)).toBe("offline");
    } finally {
      console.warn = originalWarn;
    }
    expect(logged).toEqual(["[playback] reel kind=offline"]);
  });

  it("plans retry cache-busting/alias/invalidation decisions", () => {
    expect(
      planPlaybackRetry({ failedUri: PROXY, freshUri: PROXY, wasLocal: false }),
    ).toEqual({
      invalidateLocal: false,
      aliasFrom: null,
      aliasTo: null,
      cacheBust: "increment",
    });
    expect(
      planPlaybackRetry({
        failedUri: PROXY,
        freshUri: `${PROXY}&v=2`,
        wasLocal: false,
      }),
    ).toEqual({
      invalidateLocal: false,
      aliasFrom: PROXY,
      aliasTo: `${PROXY}&v=2`,
      cacheBust: "reset",
    });
    expect(
      planPlaybackRetry({ failedUri: PROXY, freshUri: PROXY, wasLocal: true }),
    ).toEqual({
      invalidateLocal: true,
      aliasFrom: null,
      aliasTo: null,
      cacheBust: "increment",
    });
  });

  it("extracts an Open in Instagram permalink from reel shortcodes/media ids", () => {
    expect(
      feedPermalink({
        platform: "instagram",
        id: "3996242083173720380_7",
        sourceRef: "3996242083173720380_7",
        isReel: true,
        media: [],
      }),
    ).toBe("https://www.instagram.com/reel/Dd1gQBsCWE8/");
    expect(
      feedPermalink({
        platform: "instagram",
        id: "p1",
        shortcode: "Dd1gQBsCWE8",
        media: [],
      }),
    ).toBe("https://www.instagram.com/p/Dd1gQBsCWE8/");
    expect(
      feedPermalink({
        platform: "instagram",
        id: "p1",
        permalink: "https://www.instagram.com/p/AbCdE12345/",
        media: [],
      }),
    ).toBe("https://www.instagram.com/p/AbCdE12345/");
    expect(
      feedPermalink({ platform: "instagram", id: "x", media: [] }),
    ).toBeNull();
  });
});
