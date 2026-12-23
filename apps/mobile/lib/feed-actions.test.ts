import { describe, expect, it } from "vitest";

import type { FeedPost } from "./experimental-feed";
import {
  FEED_LIKES_KEY,
  applyLikeIntent,
  beginLikeRequest,
  classifyFeedActionError,
  createLikeRequestState,
  effectiveLikeState,
  feedActionErrorKey,
  feedLikeMediaId,
  feedOpenActionLabelKey,
  feedOpenFailedKey,
  feedPermalink,
  feedPlatformActionCapabilities,
  feedPostActionCapabilities,
  feedSendRequest,
  feedSendText,
  instagramShortcodeFromMediaId,
  isRetryableFeedActionError,
  parseFeedLikeMap,
  putFeedLikeOverride,
  serializeFeedLikeMap,
  settleLikeRequest,
} from "./feed-actions";

function post(overrides: Partial<FeedPost> = {}): FeedPost {
  return {
    id: "3996242083173720380_42",
    platform: "instagram",
    author: {
      id: "42",
      username: "ada",
      displayName: "Ada",
      avatarUrl: null,
    },
    caption: "hello",
    media: [
      {
        id: "m1",
        kind: "photo",
        url: "https://cdn.example/a.jpg",
        videoUrl: null,
        width: 100,
        height: 100,
        durationMs: null,
      },
    ],
    likeCount: 10,
    sourceRef: "3996242083173720380_42",
    ...overrides,
  };
}

describe("feed like overrides", () => {
  it("keeps the storage key stable", () => {
    expect(FEED_LIKES_KEY).toBe("feed.likes.v1");
  });

  it("parses stored overrides defensively", () => {
    expect(parseFeedLikeMap(null)).toEqual({});
    expect(parseFeedLikeMap("not json")).toEqual({});
    expect(parseFeedLikeMap("[]")).toEqual({});
    expect(
      parseFeedLikeMap(
        JSON.stringify({
          "instagram:a": { liked: true, likeCount: 4, updatedAt: 100 },
          "instagram:b": { liked: "yes", likeCount: 1, updatedAt: 1 },
          "instagram:c": { liked: false, likeCount: -1, updatedAt: 1 },
          "instagram:d": { liked: false, likeCount: 0, updatedAt: "x" },
        }),
      ),
    ).toEqual({
      "instagram:a": { liked: true, likeCount: 4, updatedAt: 100 },
      "instagram:d": { liked: false, likeCount: 0, updatedAt: 0 },
    });
  });

  it("round-trips and bounds the stored map", () => {
    let map = {};
    for (let i = 0; i < 5; i += 1) {
      map = putFeedLikeOverride(
        map,
        `instagram:${i}`,
        { liked: i % 2 === 0, likeCount: i, updatedAt: i },
        3,
      );
    }
    const keys = Object.keys(map).sort();
    expect(keys).toEqual(["instagram:2", "instagram:3", "instagram:4"]);
    expect(parseFeedLikeMap(serializeFeedLikeMap(map))).toEqual(map);
  });

  it("computes optimistic counts and toggles", () => {
    expect(effectiveLikeState(10, undefined)).toEqual({
      liked: false,
      likeCount: 10,
    });
    expect(
      effectiveLikeState(10, { liked: true, likeCount: 11, updatedAt: 1 }),
    ).toEqual({ liked: true, likeCount: 11 });

    const liked = applyLikeIntent(10, false, true, 123);
    expect(liked.changed).toBe(true);
    expect(liked.view).toEqual({ liked: true, likeCount: 11 });
    expect(liked.override).toEqual({
      liked: true,
      likeCount: 11,
      updatedAt: 123,
    });

    const unliked = applyLikeIntent(11, true, false, 124);
    expect(unliked.view).toEqual({ liked: false, likeCount: 10 });
    expect(unliked.changed).toBe(true);

    expect(applyLikeIntent(10, false, false, 125).changed).toBe(false);
    expect(applyLikeIntent(0, true, false, 126).view.likeCount).toBe(0);
  });
});

describe("feed like request reducer", () => {
  it("sends one request for a like and blocks duplicate while in flight", () => {
    const started = beginLikeRequest(createLikeRequestState(false), true);
    expect(started.changed).toBe(true);
    expect(started.send).toBe(true);
    expect(started.state).toMatchObject({
      confirmed: false,
      liked: true,
      pending: true,
      queued: null,
    });

    const duplicate = beginLikeRequest(started.state, true);
    expect(duplicate.changed).toBe(false);
    expect(duplicate.send).toBe(false);
    expect(duplicate.state).toBe(started.state);
  });

  it("serializes the last intent while a request is in flight", () => {
    const like = beginLikeRequest(createLikeRequestState(false), true);
    const queuedUnlike = beginLikeRequest(like.state, false);
    expect(queuedUnlike.changed).toBe(true);
    expect(queuedUnlike.send).toBe(false);
    expect(queuedUnlike.state).toMatchObject({
      confirmed: false,
      liked: false,
      pending: true,
      queued: false,
    });

    // Tapping back to the pending target cancels the queued opposite.
    const backToLike = beginLikeRequest(queuedUnlike.state, true);
    expect(backToLike.send).toBe(false);
    expect(backToLike.state.queued).toBeNull();
    expect(backToLike.state.liked).toBe(true);

    // Queueing an unlike again and letting the like succeed sends unlike next.
    const again = beginLikeRequest(backToLike.state, false);
    const settled = settleLikeRequest(again.state, {
      ok: true,
      confirmedLiked: true,
    });
    expect(settled.next).toBe(false);
    expect(settled.state).toMatchObject({
      confirmed: true,
      liked: false,
      pending: false,
      queued: null,
    });

    const unliked = settleLikeRequest(settled.state, { ok: true });
    expect(unliked.next).toBeNull();
    expect(unliked.state).toMatchObject({
      confirmed: false,
      liked: false,
      pending: null,
      queued: null,
    });
  });

  it("rolls back to the confirmed state when a request fails", () => {
    const like = beginLikeRequest(createLikeRequestState(false), true);
    const failed = settleLikeRequest(like.state, { ok: false });
    expect(failed.previousLiked).toBe(true);
    expect(failed.next).toBeNull();
    expect(failed.state).toMatchObject({
      confirmed: false,
      liked: false,
      pending: null,
      queued: null,
    });

    const confirmed = createLikeRequestState(true);
    const unlike = beginLikeRequest(confirmed, false);
    const failedUnlike = settleLikeRequest(unlike.state, { ok: false });
    expect(failedUnlike.state.liked).toBe(true);
    expect(failedUnlike.state.confirmed).toBe(true);
  });

  it("drops a queued intent that matches the new confirmed state", () => {
    const like = beginLikeRequest(createLikeRequestState(false), true);
    const queued = beginLikeRequest(like.state, false);
    const settled = settleLikeRequest(queued.state, {
      ok: true,
      confirmedLiked: true,
    });
    // queued false differs from confirmed true, so it still needs sending.
    expect(settled.next).toBe(false);
    const unlike = beginLikeRequest(createLikeRequestState(true), false);
    const settledAgain = settleLikeRequest(unlike.state, {
      ok: true,
      confirmedLiked: false,
    });
    expect(settledAgain.next).toBeNull();
    expect(settledAgain.state.confirmed).toBe(false);
  });

  it("ignores intent that matches the confirmed state", () => {
    const step = beginLikeRequest(createLikeRequestState(false), false);
    expect(step.changed).toBe(false);
    expect(step.send).toBe(false);
  });
});

describe("feed action errors", () => {
  it("classifies HTTP status and bridge codes", () => {
    expect(classifyFeedActionError({ status: 401 })).toBe("session-expired");
    expect(
      classifyFeedActionError({ code: "instagram_session_expired", status: 401 }),
    ).toBe("session-expired");
    expect(classifyFeedActionError({ status: 409, code: "unsupported_capability" })).toBe(
      "session-required",
    );
    expect(classifyFeedActionError({ status: 429 })).toBe("rate-limited");
    expect(classifyFeedActionError({ status: 501 })).toBe("unsupported");
    expect(classifyFeedActionError({ code: "unsupported_source" })).toBe(
      "unsupported",
    );
    expect(classifyFeedActionError({ status: 502 })).toBe("unavailable");
    expect(classifyFeedActionError({ status: 404 })).toBe("not-found");
    expect(classifyFeedActionError({ status: 400 })).toBe("invalid");
    expect(classifyFeedActionError({ status: 0 })).toBe("offline");
    expect(classifyFeedActionError(new Error("something else"))).toBe("unknown");
  });

  it("maps each kind to an existing translation key and retry policy", () => {
    expect(feedActionErrorKey("session-expired")).toBe(
      "settings.experimental.sessionExpired",
    );
    expect(feedActionErrorKey("session-required")).toBe(
      "settings.experimental.personalSessionRequired",
    );
    expect(feedActionErrorKey("rate-limited")).toBe("reels.rateLimited");
    expect(feedActionErrorKey("offline")).toBe("reels.offline");
    expect(feedActionErrorKey("unsupported")).toBe(
      "experimental.actions.errorUnsupported",
    );
    expect(feedActionErrorKey("unavailable")).toBe(
      "experimental.actions.errorUnavailable",
    );
    expect(feedActionErrorKey("not-found")).toBe(
      "experimental.actions.errorNotFound",
    );
    expect(feedActionErrorKey("unknown")).toBe(
      "experimental.actions.errorFailed",
    );
    expect(isRetryableFeedActionError("unavailable")).toBe(true);
    expect(isRetryableFeedActionError("offline")).toBe(true);
    expect(isRetryableFeedActionError("rate-limited")).toBe(false);
    expect(isRetryableFeedActionError("unsupported")).toBe(false);
    expect(isRetryableFeedActionError("session-expired")).toBe(false);
  });
});

describe("feed permalinks and send payloads", () => {
  it("derives Instagram shortcodes from numeric media pks", () => {
    expect(instagramShortcodeFromMediaId("3996242083173720380")).toBe(
      "Dd1gQBsCWE8",
    );
    expect(instagramShortcodeFromMediaId("3996242083173720380_99")).toBe(
      "Dd1gQBsCWE8",
    );
    expect(instagramShortcodeFromMediaId("Dd1gQBsCWE8")).toBeNull();
    expect(instagramShortcodeFromMediaId("0")).toBeNull();
    expect(instagramShortcodeFromMediaId("bad!")).toBeNull();
  });

  it("prefers a stored permalink and builds p/reel links otherwise", () => {
    expect(
      feedPermalink(
        post({ permalink: "https://www.instagram.com/p/stored/" }),
      ),
    ).toBe("https://www.instagram.com/p/stored/");
    expect(feedPermalink(post())).toBe(
      "https://www.instagram.com/p/Dd1gQBsCWE8/",
    );
    expect(feedPermalink(post({ isReel: true }))).toBe(
      "https://www.instagram.com/reel/Dd1gQBsCWE8/",
    );
    expect(feedPermalink(post({ shortcode: "AbCdE_123" }))).toBe(
      "https://www.instagram.com/p/AbCdE_123/",
    );
    expect(feedPermalink(post({ platform: "tiktok" }))).toBeNull();
    expect(
      feedPermalink(post({ id: "x", sourceRef: "y", shortcode: undefined })),
    ).toBeNull();
  });

  it("builds the send-to-chat payload only when a link exists", () => {
    const text = feedSendText(post());
    expect(text).toBe("https://www.instagram.com/p/Dd1gQBsCWE8/");
    expect(feedSendRequest("chat-1", post())).toEqual({
      chatId: "chat-1",
      text,
    });
    expect(feedSendRequest("  ", post())).toBeNull();
    expect(
      feedSendRequest(
        "chat-1",
        post({ platform: "tiktok", shortcode: undefined }),
      ),
    ).toBeNull();
  });

  it("gates actions per platform: likes and save are Instagram-only", () => {
    expect(feedPlatformActionCapabilities("instagram")).toEqual({
      like: true,
      save: true,
      open: true,
    });
    expect(feedPlatformActionCapabilities("tiktok")).toEqual({
      like: false,
      save: false,
      open: true,
    });
    expect(feedPostActionCapabilities(post())).toEqual({
      like: true,
      save: true,
      open: true,
    });
    expect(
      feedPostActionCapabilities(post({ platform: "tiktok" })),
    ).toEqual({
      like: false,
      save: false,
      open: true,
    });
    expect(feedOpenActionLabelKey("instagram")).toBe(
      "experimental.actions.openInstagram",
    );
    expect(feedOpenActionLabelKey("tiktok")).toBe(
      "experimental.actions.openTiktok",
    );
    expect(feedOpenFailedKey("instagram")).toBe(
      "experimental.actions.openFailed",
    );
    expect(feedOpenFailedKey("tiktok")).toBe(
      "experimental.actions.openFailedTiktok",
    );
  });

  it("uses sourceRef or id as the media action identifier", () => {
    expect(feedLikeMediaId(post())).toBe("3996242083173720380_42");
    expect(
      feedLikeMediaId({ id: "pk-1", sourceRef: undefined }),
    ).toBe("pk-1");
    expect(
      feedLikeMediaId({ id: "reel-ada-1700-0", sourceRef: undefined }),
    ).toBeNull();
  });
});
