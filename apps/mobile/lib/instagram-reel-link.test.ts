import { describe, expect, it } from "vitest";

import {
  clampInstagramPage,
  instagramMediaIsSingleVideo,
  instagramPostUrlFromMetadata,
  instagramReelErrorKind,
  instagramReelShortcode,
  isInstagramReelUrl,
  normalizeInstagramMediaResponse,
  reelInlineShouldPlay,
} from "./instagram-reel-link";
import {
  instagramFeatureGate,
  parseInstagramTab,
  reelsEntryVisible,
} from "./experimental-instagram";
import type { BridgeAccount } from "./types";

function account(overrides: Partial<BridgeAccount> = {}): BridgeAccount {
  return {
    id: "acc-1",
    source: "instagram",
    display_name: "IG",
    remote_account_id: "1",
    status: "connected",
    last_error: null,
    capabilities: {
      text: true,
      media: true,
      attachments: false,
      reactions: false,
      replies: false,
      threads: false,
      edits: false,
      deletes: false,
      native_polls: false,
      local_polls: false,
      read_receipts: false,
      typing: false,
      presence: false,
      voice: false,
      stickers: false,
      mentions: false,
      private_reply: false,
      pin: false,
    },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const MEDIA_ITEM = {
  id: "5001_42",
  caption: "  reel one  ",
  author: {
    pk: "42",
    username: "@alice",
    full_name: "Alice",
    avatar_url: null,
  },
  taken_at: "2026-12-18T10:00:00Z",
  play_count: 1200,
  like_count: 34,
  video_url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
  thumbnail_url:
    "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg",
  width: 1080,
  height: 1920,
  duration_ms: 15_200,
};

describe("isInstagramReelUrl", () => {
  it("accepts Instagram reel, reels, post and tv links", () => {
    expect(isInstagramReelUrl("https://www.instagram.com/reel/Dd4130dzCrh/")).toBe(
      true,
    );
    expect(isInstagramReelUrl("https://instagram.com/reels/Dd4130dzCrh")).toBe(
      true,
    );
    expect(
      isInstagramReelUrl("https://m.instagram.com/p/Dd4130dzCrh/?igsh=abc"),
    ).toBe(true);
    expect(isInstagramReelUrl("https://www.instagram.com/tv/Dd4130dzCrh/")).toBe(
      true,
    );
    expect(instagramReelShortcode("https://www.instagram.com/reel/Dd4130dzCrh/")).toBe(
      "Dd4130dzCrh",
    );
  });

  it("rejects other hosts, paths and malformed links", () => {
    for (const url of [
      "",
      "not a url",
      "https://example.com/reel/Dd4130dzCrh/",
      "https://www.instagram.com/",
      "https://www.instagram.com/alice/",
      "https://www.instagram.com/explore/",
      "https://www.instagram.com/reel/",
      "https://www.instagram.com/reel/abc/",
      "https://www.instagram.com/reel/Dd4130dzCrh/extra",
      "https://www.instagram.com/reel/Dd4130dzCrh!",
      "https://user:pass@www.instagram.com/reel/Dd4130dzCrh/",
      "https://www.instagram.com:8443/reel/Dd4130dzCrh/",
      "ftp://www.instagram.com/reel/Dd4130dzCrh/",
    ]) {
      expect(isInstagramReelUrl(url), url).toBe(false);
    }
  });
});

describe("normalizeInstagramMediaResponse", () => {
  it("maps the legacy items[0] shape and synthesizes one video slide", () => {
    expect(normalizeInstagramMediaResponse({ items: [MEDIA_ITEM] })).toEqual({
      id: "5001_42",
      kind: "reel",
      shortcode: null,
      mediaId: "5001_42",
      author: "alice",
      authorFullName: "Alice",
      authorAvatarUrl: null,
      caption: "reel one",
      videoUrl: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
      thumbnailUrl:
        "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg",
      width: 1080,
      height: 1920,
      durationMs: 15_200,
      media: [
        {
          type: "video",
          url: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
          thumbnailUrl:
            "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg",
          width: 1080,
          height: 1920,
          durationMs: 15_200,
        },
      ],
    });
    expect(
      instagramMediaIsSingleVideo(
        normalizeInstagramMediaResponse({ items: [MEDIA_ITEM] }),
      ),
    ).toBe(true);
  });

  it("normalizes the new superset carousel with images and video", () => {
    const response = normalizeInstagramMediaResponse({
      items: [
        {
          id: "7001_9",
          kind: "post",
          shortcode: "Dd4130dzCrh",
          media_id: "7001_9",
          caption: "  carousel caption  ",
          author: {
            pk: "9",
            username: "@bob",
            full_name: "Bob B",
            avatar_url: "https://cdn.example/avatar.jpg",
          },
          video_url: "https://cdn.example/video.mp4",
          thumbnail_url: "https://cdn.example/cover.jpg",
          width: 1080,
          height: 1350,
          duration_ms: 0,
          media: [
            {
              type: "image",
              url: "https://cdn.example/img1.jpg",
              thumbnail_url: null,
              width: 1080,
              height: 1350,
              duration_ms: null,
            },
            {
              type: "image",
              url: "https://cdn.example/img2.jpg",
              width: 1080,
              height: 1350,
            },
            {
              type: "video",
              url: "https://cdn.example/video.mp4",
              thumbnail_url: "https://cdn.example/video-poster.jpg",
              width: 720,
              height: 1280,
              duration_ms: 12_345,
            },
          ],
        },
      ],
    });
    expect(response).toMatchObject({
      id: "7001_9",
      kind: "post",
      shortcode: "Dd4130dzCrh",
      mediaId: "7001_9",
      author: "bob",
      authorFullName: "Bob B",
      authorAvatarUrl: "https://cdn.example/avatar.jpg",
      caption: "carousel caption",
      videoUrl: "https://cdn.example/video.mp4",
      thumbnailUrl: "https://cdn.example/cover.jpg",
      width: 1080,
      height: 1350,
      durationMs: 0,
    });
    expect(response?.media).toEqual([
      {
        type: "image",
        url: "https://cdn.example/img1.jpg",
        thumbnailUrl: null,
        width: 1080,
        height: 1350,
        durationMs: null,
      },
      {
        type: "image",
        url: "https://cdn.example/img2.jpg",
        thumbnailUrl: null,
        width: 1080,
        height: 1350,
        durationMs: null,
      },
      {
        type: "video",
        url: "https://cdn.example/video.mp4",
        thumbnailUrl: "https://cdn.example/video-poster.jpg",
        width: 720,
        height: 1280,
        durationMs: 12_345,
      },
    ]);
    expect(instagramMediaIsSingleVideo(response)).toBe(false);
  });

  it("accepts a bare superset item and photo-only posts without video_url", () => {
    const photo = normalizeInstagramMediaResponse({
      kind: "post",
      shortcode: "AbC123xyz",
      media_id: "8001_1",
      caption: null,
      author: { username: "carol" },
      video_url: "",
      thumbnail_url: "https://cdn.example/photo.jpg",
      width: 0,
      height: 0,
      media: [
        {
          type: "image",
          url: "https://cdn.example/photo.jpg",
          width: 1080,
          height: 1080,
        },
      ],
    });
    expect(photo).toMatchObject({
      id: "8001_1",
      kind: "post",
      shortcode: "AbC123xyz",
      mediaId: "8001_1",
      author: "carol",
      authorFullName: null,
      authorAvatarUrl: null,
      caption: "",
      videoUrl: "",
      width: null,
      height: null,
      durationMs: null,
    });
    expect(photo?.media).toHaveLength(1);
    expect(photo?.media[0]?.type).toBe("image");

    const legacyPhoto = normalizeInstagramMediaResponse({
      items: [
        {
          id: "8001_2",
          video_url: "",
          thumbnail_url: "https://cdn.example/photo2.jpg",
          author: { username: "dana" },
          caption: "legacy photo",
        },
      ],
    });
    expect(legacyPhoto?.videoUrl).toBe("");
    expect(legacyPhoto?.media).toEqual([
      {
        type: "image",
        url: "https://cdn.example/photo2.jpg",
        thumbnailUrl: null,
        width: null,
        height: null,
        durationMs: null,
      },
    ]);
  });

  it("filters invalid/unsafe media entries and rejects unsafe legacy URLs", () => {
    const mixed = normalizeInstagramMediaResponse({
      items: [
        {
          ...MEDIA_ITEM,
          media: [
            { type: "image", url: "http://cdn.example/a.jpg" },
            { type: "image", url: "javascript:alert(1)" },
            { type: "video", url: "https://cdn.example/ok.mp4" },
            { type: "audio", url: "https://cdn.example/no.mp3" },
            "nope",
          ],
        },
      ],
    });
    expect(mixed?.media).toEqual([
      {
        type: "video",
        url: "https://cdn.example/ok.mp4",
        thumbnailUrl: null,
        width: 1080,
        height: 1920,
        durationMs: 15_200,
      },
    ]);
    expect(
      normalizeInstagramMediaResponse({
        items: [
          {
            ...MEDIA_ITEM,
            video_url: "http://cdn.example/reel.mp4",
            thumbnail_url: null,
          },
        ],
      }),
    ).toBeNull();
    expect(
      normalizeInstagramMediaResponse({
        items: [{ id: "x", media: [{ type: "image", url: "data:image/png;base64,xx" }] }],
      }),
    ).toBeNull();
  });

  it("requires an absolute https video URL for legacy single reels", () => {
    expect(
      normalizeInstagramMediaResponse({
        items: [{ ...MEDIA_ITEM, video_url: "http://cdn.example/reel.mp4" }],
      }),
    ).toBeNull();
    expect(
      normalizeInstagramMediaResponse({
        items: [{ ...MEDIA_ITEM, video_url: "/relative/reel.mp4" }],
      }),
    ).toBeNull();
    expect(
      normalizeInstagramMediaResponse({
        items: [{ ...MEDIA_ITEM, video_url: "javascript:alert(1)" }],
      }),
    ).toBeNull();
  });

  it("drops a non-https thumbnail but keeps the video", () => {
    const media = normalizeInstagramMediaResponse({
      items: [{ ...MEDIA_ITEM, thumbnail_url: "http://cdn.example/thumb.jpg" }],
    });
    expect(media?.videoUrl).toBe(MEDIA_ITEM.video_url);
    expect(media?.thumbnailUrl).toBeNull();
    expect(media?.media[0]?.thumbnailUrl).toBeNull();
  });

  it("rejects media URLs carrying credentials and falls back to top-level dims", () => {
    const media = normalizeInstagramMediaResponse({
      items: [
        {
          id: "9002_1",
          width: 720,
          height: 1280,
          duration_ms: 3000,
          media: [
            { type: "video", url: "https://user:pass@cdn.example/v.mp4" },
            { type: "image", url: "https://cdn.example/no-dims.jpg" },
            {
              type: "video",
              url: "https://cdn.example/v.mp4",
              thumbnail_url: "https://user@cdn.example/thumb.jpg",
            },
          ],
          author: { username: "eve", avatar_url: "https://u:p@cdn.example/a.jpg" },
        },
      ],
    });
    expect(media?.media).toEqual([
      {
        type: "image",
        url: "https://cdn.example/no-dims.jpg",
        thumbnailUrl: null,
        width: 720,
        height: 1280,
        durationMs: null,
      },
      {
        type: "video",
        url: "https://cdn.example/v.mp4",
        thumbnailUrl: null,
        width: 720,
        height: 1280,
        durationMs: 3000,
      },
    ]);
    expect(media?.authorAvatarUrl).toBeNull();
  });

  it("defaults missing or zero dimensions to null instead of NaN/zero", () => {
    const media = normalizeInstagramMediaResponse({
      items: [
        {
          id: "9001_1",
          video_url: "https://cdn.example/video.mp4",
          media: [
            {
              type: "video",
              url: "https://cdn.example/video.mp4",
              width: "1080",
              height: 0,
              duration_ms: 4200.6,
            },
          ],
          width: "",
          height: -4,
          duration_ms: "nope",
        },
      ],
    });
    expect(media?.width).toBeNull();
    expect(media?.height).toBeNull();
    expect(media?.durationMs).toBeNull();
    expect(media?.media[0]).toMatchObject({
      width: 1080,
      height: null,
      durationMs: 4201,
    });
  });

  it("returns null for empty or malformed envelopes", () => {
    expect(normalizeInstagramMediaResponse(null)).toBeNull();
    expect(normalizeInstagramMediaResponse([])).toBeNull();
    expect(normalizeInstagramMediaResponse({ items: [] })).toBeNull();
    expect(normalizeInstagramMediaResponse({ items: ["nope"] })).toBeNull();
    expect(normalizeInstagramMediaResponse({})).toBeNull();
    expect(normalizeInstagramMediaResponse({ foo: "bar" })).toBeNull();
  });
});

describe("shared Instagram metadata helpers", () => {
  it("reads instagram_post_url and falls back to instagram_shortcode", () => {
    expect(
      instagramPostUrlFromMetadata({
        instagram_post_url: "https://www.instagram.com/reel/DhDxPLFNzUY/",
        instagram_shortcode: "DhDxPLFNzUY",
      }),
    ).toBe("https://www.instagram.com/reel/DhDxPLFNzUY/");
    expect(
      instagramPostUrlFromMetadata({ instagram_shortcode: "DhDxPLFNzUY" }),
    ).toBe("https://www.instagram.com/p/DhDxPLFNzUY/");
    for (const raw of [
      null,
      undefined,
      "nope",
      {},
      { instagram_post_url: "https://example.com/reel/DhDxPLFNzUY/" },
      { instagram_post_url: "javascript:alert(1)" },
      { instagram_shortcode: "abc" },
      { instagram_shortcode: "bad code!" },
    ]) {
      expect(instagramPostUrlFromMetadata(raw), String(raw)).toBeNull();
    }
  });

  it("clamps carousel page indices safely", () => {
    expect(clampInstagramPage(0, 0)).toBe(0);
    expect(clampInstagramPage(3, 0)).toBe(0);
    expect(clampInstagramPage(-2, 3)).toBe(0);
    expect(clampInstagramPage(2, 3)).toBe(2);
    expect(clampInstagramPage(9, 3)).toBe(2);
    expect(clampInstagramPage(1.9, 3)).toBe(1);
    expect(clampInstagramPage(Number.NaN, 3)).toBe(0);
  });
});

describe("instagramReelErrorKind", () => {
  it("maps session, rate limit, not found, offline and unknown failures", () => {
    expect(instagramReelErrorKind({ status: 401 })).toBe("session-expired");
    expect(
      instagramReelErrorKind({ code: "instagram_session_expired", status: 401 }),
    ).toBe("session-expired");
    expect(instagramReelErrorKind({ status: 409 })).toBe("unavailable");
    expect(
      instagramReelErrorKind({
        status: 409,
        code: "unsupported_capability",
        message: "requires a personal instagram session",
      }),
    ).toBe("personal-session");
    expect(instagramReelErrorKind({ status: 429 })).toBe("rate-limited");
    expect(instagramReelErrorKind({ status: 404, code: "not_found" })).toBe(
      "not-found",
    );
    expect(
      instagramReelErrorKind({ status: 404, code: "instagram_media_not_playable" }),
    ).toBe("unavailable");
    expect(instagramReelErrorKind({ status: 0 })).toBe("offline");
    expect(instagramReelErrorKind(new Error("boom"))).toBe("unavailable");
  });
});

describe("reelInlineShouldPlay", () => {
  const base = {
    started: true,
    failed: false,
    inViewport: true,
    appActive: true,
    screenFocused: true,
  };

  it("plays only when started, healthy, visible, foreground and focused", () => {
    expect(reelInlineShouldPlay(base)).toBe(true);
    expect(reelInlineShouldPlay({ ...base, started: false })).toBe(false);
    expect(reelInlineShouldPlay({ ...base, failed: true })).toBe(false);
    expect(reelInlineShouldPlay({ ...base, inViewport: false })).toBe(false);
    expect(reelInlineShouldPlay({ ...base, appActive: false })).toBe(false);
    expect(reelInlineShouldPlay({ ...base, screenFocused: false })).toBe(false);
  });
});

describe("Reels entry and tab param", () => {
  it("parses the route tab param and defaults to feed", () => {
    expect(parseInstagramTab("reels")).toBe("reels");
    expect(parseInstagramTab("REELS")).toBe("reels");
    expect(parseInstagramTab(["reels"])).toBe("reels");
    expect(parseInstagramTab("feed")).toBe("feed");
    expect(parseInstagramTab(undefined)).toBe("feed");
    expect(parseInstagramTab("other")).toBe("feed");
  });

  it("shows the home Reels entry only when the feature gate is enabled", () => {
    const connected = account();
    expect(reelsEntryVisible(true, [connected])).toBe(true);
    expect(reelsEntryVisible(false, [connected])).toBe(false);
    expect(reelsEntryVisible(true, [])).toBe(false);
    expect(reelsEntryVisible(true, [account({ status: "disconnected" })])).toBe(
      false,
    );
    expect(instagramFeatureGate(true, [connected])).toMatchObject({
      enabled: true,
      reason: "enabled",
      account: { id: connected.id },
    });
  });
});

describe("proxy stream URLs on shared reels", () => {
  it("normalizes stream_url/media_proxy_url onto the media item and primary video", () => {
    const proxy =
      "https://ppipac.test/api/v1/instagram/media/stream?url=cdn&token=abc";
    const media = normalizeInstagramMediaResponse({
      items: [
        {
          ...MEDIA_ITEM,
          stream_url: proxy,
          media_proxy_url: proxy,
          media: [
            {
              type: "video",
              url: MEDIA_ITEM.video_url,
              thumbnail_url: MEDIA_ITEM.thumbnail_url,
              width: 720,
              height: 1280,
              stream_url: proxy,
            },
          ],
        },
      ],
    });
    expect(media?.streamUrl).toBe(proxy);
    expect(media?.media[0]?.streamUrl).toBe(proxy);
    expect(media?.videoUrl).toBe(MEDIA_ITEM.video_url);

    const legacy = normalizeInstagramMediaResponse({
      items: [
        {
          ...MEDIA_ITEM,
          media: undefined,
          media_proxy_url: proxy,
        },
      ],
    });
    expect(legacy?.streamUrl).toBe(proxy);
    expect(legacy?.media[0]?.streamUrl).toBe(proxy);
  });
});
