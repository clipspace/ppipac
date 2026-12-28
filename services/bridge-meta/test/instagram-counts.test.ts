import { describe, expect, it } from "vitest";

import {
  normalizeInstagramPost,
  normalizeInstagramReel,
} from "../src/instagram-user/browse.js";

function reel(counts: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "5001_42",
    media_type: 2,
    user: { pk: 42, username: "alice" },
    video_versions: [{ url: "https://cdn.example/a.mp4", width: 1, height: 1 }],
    ...counts,
  };
}

describe.each([
  ["reels page", (raw: unknown) => normalizeInstagramReel(raw)],
  ["single media", (raw: unknown) => normalizeInstagramPost(raw)],
])("Instagram counts: %s", (_name, normalize) => {
  it.each([
    [{ play_count: 0, view_count: 0, like_count: 13_900 }, null],
    [{ play_count: 0, like_count: 13_900, ig_play_count: 250_000 }, 250_000],
    [{ play_count: 0, view_count: 90, like_count: 3 }, 90],
    [{ play_count: null, fb_play_count: 12 }, 12],
    [{ play_count: 0 }, null],
    [{ like_count: 0 }, null],
    [{ play_count: 0, like_count: 0 }, 0],
    [{}, null],
  ])("reads the view count of %j as %s", (counts, expected) => {
    expect(normalize(reel(counts))?.play_count).toBe(expected);
  });

  it("delivers the comment count, null when unknown", () => {
    expect(normalize(reel({ comment_count: 27 }))?.comment_count).toBe(27);
    expect(normalize(reel({ comment_count: 0 }))?.comment_count).toBe(0);
    expect(normalize(reel({}))?.comment_count).toBeNull();
  });
});
