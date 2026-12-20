import { describe, expect, it } from "vitest";

import {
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
  it("maps items[0] to the inline card shape", () => {
    expect(normalizeInstagramMediaResponse({ items: [MEDIA_ITEM] })).toEqual({
      id: "5001_42",
      videoUrl: "https://scontent-lhr.cdninstagram.com/v/t51/reel_1080.mp4",
      thumbnailUrl:
        "https://scontent-lhr.cdninstagram.com/v/t51/reel_thumb.jpg?stp=dst-jpg",
      width: 1080,
      height: 1920,
      durationMs: 15_200,
      author: "alice",
      caption: "reel one",
    });
  });

  it("requires an absolute https video URL", () => {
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
  });

  it("returns null for empty or malformed envelopes", () => {
    expect(normalizeInstagramMediaResponse(null)).toBeNull();
    expect(normalizeInstagramMediaResponse([])).toBeNull();
    expect(normalizeInstagramMediaResponse({ items: [] })).toBeNull();
    expect(normalizeInstagramMediaResponse({ items: ["nope"] })).toBeNull();
    expect(normalizeInstagramMediaResponse({})).toBeNull();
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
