import { describe, expect, it } from "vitest";

import {
  appendComments,
  applyCommentPage,
  commentHasBody,
  commentPostErrorKey,
  commentReplyParentId,
  commentsLoadErrorKey,
  commentSubmitText,
  commentVisual,
  draftForReplyTarget,
  EMPTY_COMMENT_THREAD,
  INSTAGRAM_COMMENT_GIF_URL_MAX_LENGTH,
  INSTAGRAM_COMMENT_MAX_LENGTH,
  isConfirmedComment,
  normalizeCommentGifUrl,
  normalizeInstagramComment,
  normalizeInstagramCommentsPage,
  withPostedComments,
} from "./instagram-comments";

function raw(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    author: { pk: "1", username: "ada", full_name: "Ada", avatar_url: null },
    text: `text ${id}`,
    created_at: 1_765_000_000,
    like_count: null,
    reply_count: 0,
    parent_id: null,
    ...extra,
  };
}

function page(ids: string[], next: string | null) {
  return normalizeInstagramCommentsPage({
    items: ids.map((id) => raw(id)),
    next_cursor: next,
    comment_count: 9,
  });
}

describe("comment payloads", () => {
  it("normalizes a page and drops malformed or repeated entries", () => {
    const result = normalizeInstagramCommentsPage({
      items: [raw("1"), null, { text: "no id" }, raw("1"), raw("2")],
      next_cursor: "",
      comment_count: null,
    });
    expect(result.items.map((item) => item.id)).toEqual(["1", "2"]);
    expect(result.next_cursor).toBeNull();
    expect(result.comment_count).toBeNull();
  });

  it("keeps unknown likes unknown and rejects non-http avatars", () => {
    const comment = normalizeInstagramComment(
      raw("1", {
        like_count: null,
        created_at: 0,
        author: { username: "eve", avatar_url: "javascript:alert(1)" },
      }),
    );
    expect(comment?.like_count).toBeNull();
    expect(comment?.created_at).toBeNull();
    expect(comment?.author.avatar_url).toBeNull();
  });

  it("survives a payload that is not an object", () => {
    expect(normalizeInstagramCommentsPage(null).items).toEqual([]);
  });

  it("keeps an https GIF URL on a comment whose text is empty", () => {
    const gif = "https://cdn.fbsbx.com/v/t59/gif.gif?sig=abc";
    const comment = normalizeInstagramComment(
      raw("1", { text: "", gif_url: `  ${gif}  ` }),
    );
    expect(comment?.text).toBe("");
    expect(comment?.gif_url).toBe(gif);
    expect(normalizeInstagramComment(raw("2"))?.gif_url).toBeNull();
  });

  it("rejects non-https, malformed and oversized GIF URLs", () => {
    for (const gif_url of [
      "http://cdn.fbsbx.com/gif.gif",
      "javascript:alert(1)",
      "data:image/gif;base64,AAAA",
      "not a url",
      "",
      5,
      null,
      `https://cdn.example/${"x".repeat(INSTAGRAM_COMMENT_GIF_URL_MAX_LENGTH)}`,
    ]) {
      expect(normalizeCommentGifUrl(gif_url), String(gif_url)).toBeNull();
      expect(
        normalizeInstagramComment(raw("1", { gif_url }))?.gif_url,
      ).toBeNull();
    }
  });

  it("picks text, GIF or both for rendering", () => {
    const gif = "https://cdn.fbsbx.com/gif.gif";
    expect(
      commentVisual({ text: "", gif_url: gif }),
    ).toEqual({ text: null, gifUrl: gif });
    expect(commentVisual({ text: "  ", gif_url: gif })).toEqual({
      text: null,
      gifUrl: gif,
    });
    expect(commentVisual({ text: "look", gif_url: gif })).toEqual({
      text: "look",
      gifUrl: gif,
    });
    expect(commentVisual({ text: "plain", gif_url: null })).toEqual({
      text: "plain",
      gifUrl: null,
    });
    expect(commentVisual({ text: "", gif_url: "http://unsafe.example/g.gif" })).toEqual({
      text: "",
      gifUrl: null,
    });
  });
});

describe("comment paging", () => {
  it("hands an opaque cursor back untouched, however long", () => {
    const cursor = ` Ab+/=${"x".repeat(4000)}\n `;
    expect(page(["1"], cursor).next_cursor).toBe(cursor);
    expect(page(["1"], "null").next_cursor).toBe("null");
  });

  it("appends pages without duplicates", () => {
    const first = applyCommentPage(EMPTY_COMMENT_THREAD, page(["1", "2"], "a"), null);
    const second = applyCommentPage(first, page(["2", "3"], "b"), "a");
    expect(second.items.map((item) => item.id)).toEqual(["1", "2", "3"]);
    expect(second.cursor).toBe("b");
    expect(second.loaded).toBe(true);
  });

  it("stops on a repeated cursor and on a page with nothing new", () => {
    const first = applyCommentPage(EMPTY_COMMENT_THREAD, page(["1"], "a"), null);
    expect(applyCommentPage(first, page(["2"], "a"), "a").cursor).toBeNull();
    expect(applyCommentPage(first, page(["1"], "b"), "a").cursor).toBeNull();
  });

  it("starts over when the first page is loaded again", () => {
    const first = applyCommentPage(EMPTY_COMMENT_THREAD, page(["1"], "a"), null);
    const again = applyCommentPage(first, page(["5"], null), null);
    expect(again.items.map((item) => item.id)).toEqual(["5"]);
  });

  it("keeps a comment posted before the page arrived", () => {
    const [mine] = page(["77"], null).items;
    const listed = page(["1", "2"], null).items;
    const ids = (place: "start" | "end") =>
      withPostedComments(listed, [mine!], place).map((item) => item.id);
    expect(ids("start")).toEqual(["77", "1", "2"]);
    expect(ids("end")).toEqual(["1", "2", "77"]);
    expect(withPostedComments([...listed, mine!], [mine!], "start")).toHaveLength(3);
  });

  it("replaces a placeholder with the real comment", () => {
    const placeholder = normalizeInstagramComment(
      raw("unconfirmed-1", { text: "text 5" }),
    )!;
    const listed = page(["5"], null).items;
    expect(
      withPostedComments([placeholder, ...listed], [placeholder], "start").map(
        (item) => item.id,
      ),
    ).toEqual(["5"]);
  });

  it("leaves an existing comment in place", () => {
    const [one] = page(["1"], null).items;
    expect(appendComments([one!], [one!])).toHaveLength(1);
  });
});

describe("writing a comment", () => {
  it("submits trimmed text only when there is some and it fits", () => {
    expect(commentSubmitText("  hi  ")).toBe("hi");
    expect(commentSubmitText("   ")).toBeNull();
    expect(
      commentSubmitText("x".repeat(INSTAGRAM_COMMENT_MAX_LENGTH + 1)),
    ).toBeNull();
  });

  it("files a reply to a reply under the top-level comment", () => {
    expect(commentReplyParentId(normalizeInstagramComment(raw("1"))!)).toBe("1");
    expect(
      commentReplyParentId(normalizeInstagramComment(raw("2", { parent_id: "1" }))!),
    ).toBe("1");
  });

  it("knows a placeholder id from a real comment", () => {
    expect(isConfirmedComment(normalizeInstagramComment(raw("17900"))!)).toBe(true);
    expect(
      isConfirmedComment(normalizeInstagramComment(raw("unconfirmed-0b1c"))!),
    ).toBe(false);
  });

  it("swaps the mention with the reply target and keeps the text", () => {
    expect(draftForReplyTarget("", null, "ada")).toBe("@ada ");
    expect(draftForReplyTarget("@ada hello", "ada", "bob")).toBe("@bob hello");
    expect(draftForReplyTarget("@ada hello", "ada", null)).toBe("hello");
    expect(draftForReplyTarget("@ada", "ada", null)).toBe("");
    expect(draftForReplyTarget("hello", null, "ada")).toBe("@ada hello");
  });

  it("does not treat the bare mention as a comment", () => {
    expect(commentHasBody("@ada ", "ada")).toBe(false);
    expect(commentHasBody("@ada ok", "ada")).toBe(true);
    expect(commentHasBody("@ada", null)).toBe(true);
  });
});

describe("comment errors", () => {
  it("understands how the server maps bridge errors", () => {
    const unsupported = { status: 422, code: "unsupported_source", message: "" };
    expect(commentsLoadErrorKey(unsupported)).toBe("experimental.comments.unavailable");
    expect(commentPostErrorKey(unsupported)).toBe("experimental.comments.unavailable");
    expect(
      commentPostErrorKey({ status: 502, code: "bridge_unavailable", message: "" }),
    ).toBe("experimental.comments.postUncertain");
    expect(
      commentPostErrorKey({ status: 0, code: "timeout", message: "Request timed out" }),
    ).toBe("experimental.comments.postUncertain");
  });

  it("separates an older server from a missing post", () => {
    expect(
      commentsLoadErrorKey({ status: 404, code: "not_found", message: "route not found" }),
    ).toBe("experimental.comments.unavailable");
    expect(
      commentsLoadErrorKey({ status: 404, code: "not_found", message: "Instagram media not found." }),
    ).toBe("experimental.actions.errorNotFound");
    expect(
      commentsLoadErrorKey({ status: 501, code: "unsupported_source", message: "" }),
    ).toBe("experimental.comments.unavailable");
  });

  it("admits when it is unknown whether the comment was published", () => {
    for (const status of [0, 500, 502, 503]) {
      expect(
        commentPostErrorKey({ status, code: "x", message: "" }),
        String(status),
      ).toBe("experimental.comments.postUncertain");
    }
    expect(commentPostErrorKey({ status: 400, code: "bad_request", message: "" })).toBe(
      "experimental.comments.postFailed",
    );
    expect(
      commentPostErrorKey({ status: 401, code: "instagram_session_expired", message: "" }),
    ).toBe("settings.experimental.sessionExpired");
  });
});
