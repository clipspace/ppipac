import { randomUUID } from "node:crypto";

import type {
  InstagramBrowseAuthor,
  InstagramComment,
  InstagramCommentRepliesPage,
  InstagramCommentsPage,
} from "../types.js";
import {
  asArray,
  asCount,
  asId,
  asRecord,
  normalizeInstagramAuthor,
  stateString,
  takenAtSeconds,
} from "./browse.js";
import type { InstagramClient } from "./client.js";

type Json = Record<string, unknown>;

export const MAX_COMMENT_CURSOR_LENGTH = 4_096;
/** Longest media URL accepted from Instagram's comment payloads. */
export const MAX_COMMENT_GIF_URL_LENGTH = 4_096;

const CURSOR_PATTERN = /^(min|max):([\s\S]+)$/;

const GIF_VARIANT_KEYS = [
  "fixed_height",
  "fixed_height_small",
  "fixed_height_downsampled",
  "fixed_width",
  "fixed_width_small",
  "downsized",
  "downsized_medium",
  "original",
] as const;

/** Only absolute https URLs leave the bridge unchanged. */
function httpsMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > MAX_COMMENT_GIF_URL_LENGTH) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.hostname === "") return null;
    return trimmed;
  } catch {
    return null;
  }
}

function gifVariantUrl(value: unknown): string | null {
  const direct = httpsMediaUrl(value);
  if (direct !== null) return direct;
  const record = asRecord(value);
  if (record === null) return null;
  const ownUrl = httpsMediaUrl(record["url"]);
  if (ownUrl !== null) return ownUrl;
  const keys = [
    ...GIF_VARIANT_KEYS.filter((key) => key in record),
    ...Object.keys(record).filter(
      (key) =>
        !(GIF_VARIANT_KEYS as readonly string[]).includes(key) &&
        /^(fixed_(height|width)|downsized|original)/i.test(key),
    ),
  ];
  for (const key of keys) {
    const variant = record[key];
    const url =
      httpsMediaUrl(variant) ?? httpsMediaUrl(asRecord(variant)?.["url"]);
    if (url !== null) return url;
  }
  return null;
}

/**
 * GIF comments carry `giphy_media_info` instead of text. Prefer Instagram's
 * proxied copy (signed cdn.fbsbx.com URL), then the static variant map; ignore
 * malformed or non-https values instead of rendering an unsafe source.
 */
export function extractInstagramGifUrl(value: unknown): string | null {
  const info = asRecord(value);
  if (info === null) return null;
  return (
    gifVariantUrl(info["first_party_cdn_proxied_images"]) ??
    gifVariantUrl(info["images"]) ??
    gifVariantUrl(info)
  );
}

type CursorDirection = "min" | "max";

interface CommentCursor {
  direction: CursorDirection;
  id: string;
}

/**
 * Instagram pages comments with either `min_id` or `max_id`, and the value may
 * itself be a JSON document. Clients get one opaque `<direction>:<id>` string.
 * Returns null for anything this bridge did not produce.
 */
export function parseInstagramCommentCursor(value: string): CommentCursor | null {
  if (value.length > MAX_COMMENT_CURSOR_LENGTH) return null;
  const match = CURSOR_PATTERN.exec(value);
  if (match === null) return null;
  return { direction: match[1] as CursorDirection, id: match[2]! };
}

function cursorQuery(cursor: string | null): Record<string, string> {
  const parsed = cursor === null ? null : parseInstagramCommentCursor(cursor);
  return parsed === null ? {} : { [`${parsed.direction}_id`]: parsed.id };
}

/**
 * Pick the next page from the two cursors Instagram may send. Paging keeps its
 * direction; a repeated cursor or two explicit "no more" flags end the list.
 */
function nextCommentCursor(
  current: string | null,
  max: { id: unknown; more: unknown },
  min: { id: unknown; more: unknown },
): string | null {
  if (max.more === false && min.more === false) return null;
  const candidates = [
    { direction: "max", ...max },
    { direction: "min", ...min },
  ]
    .map(({ direction, id, more }) => {
      const value = asId(id);
      return {
        direction,
        more,
        cursor: value === null ? null : `${direction}:${value}`,
      };
    })
    .filter(
      (entry) =>
        entry.cursor !== null &&
        entry.cursor !== current &&
        entry.cursor.length <= MAX_COMMENT_CURSOR_LENGTH,
    );
  const direction =
    current === null ? null : parseInstagramCommentCursor(current)?.direction;
  const next =
    candidates.find((entry) => entry.direction === direction) ??
    candidates.find((entry) => entry.more === true) ??
    candidates[0];
  return next?.cursor ?? null;
}

export function normalizeInstagramComment(
  raw: unknown,
  parentId: string | null = null,
): InstagramComment | null {
  const comment = asRecord(raw);
  if (comment === null) return null;
  const id = asId(comment["pk"]) ?? asId(comment["id"]);
  const author = normalizeInstagramAuthor(comment["user"]);
  if (id === null || author === null) return null;
  const rawParent = asId(comment["parent_comment_id"]);
  return {
    id,
    author,
    text: typeof comment["text"] === "string" ? comment["text"] : "",
    gif_url: extractInstagramGifUrl(comment["giphy_media_info"]),
    created_at: takenAtSeconds(comment["created_at_utc"] ?? comment["created_at"]),
    like_count: asCount(comment["comment_like_count"]),
    reply_count: asCount(comment["child_comment_count"]) ?? 0,
    parent_id: rawParent !== null && rawParent !== "0" ? rawParent : parentId,
  };
}

function normalizeComments(
  entries: unknown[],
  parentId: string | null,
): InstagramComment[] {
  const byId = new Map<string, InstagramComment>();
  for (const entry of entries) {
    const comment = normalizeInstagramComment(entry, parentId);
    if (comment !== null && !byId.has(comment.id)) byId.set(comment.id, comment);
  }
  return [...byId.values()];
}

async function requestBody(
  ig: InstagramClient,
  url: string,
  qs: Record<string, string>,
): Promise<Json> {
  const response = await ig.request.send({ url, method: "GET", qs });
  const body = asRecord(asRecord(response)?.["body"] ?? response);
  if (body === null) {
    throw new Error("Instagram returned an unexpected comments response");
  }
  return body;
}

/** One page of top-level comments (`GET /api/v1/media/<pk>/comments/`). */
export async function fetchInstagramComments(
  ig: InstagramClient,
  mediaId: string,
  cursor: string | null,
): Promise<InstagramCommentsPage> {
  const body = await requestBody(ig, `/api/v1/media/${mediaId}/comments/`, {
    can_support_threading: "true",
    ...cursorQuery(cursor),
  });
  return {
    items: normalizeComments(asArray(body["comments"]), null),
    next_cursor: nextCommentCursor(
      cursor,
      { id: body["next_max_id"], more: body["has_more_comments"] },
      { id: body["next_min_id"], more: body["has_more_headload_comments"] },
    ),
    comment_count: asCount(body["comment_count"]),
  };
}

/** One page of replies (`GET .../comments/<id>/inline_child_comments/`). */
export async function fetchInstagramCommentReplies(
  ig: InstagramClient,
  mediaId: string,
  commentId: string,
  cursor: string | null,
): Promise<InstagramCommentRepliesPage> {
  const body = await requestBody(
    ig,
    `/api/v1/media/${mediaId}/comments/${commentId}/inline_child_comments/`,
    cursorQuery(cursor),
  );
  return {
    items: normalizeComments(asArray(body["child_comments"]), commentId),
    next_cursor: nextCommentCursor(
      cursor,
      {
        id: body["next_max_child_cursor"],
        more: body["has_more_tail_child_comments"],
      },
      {
        id: body["next_min_child_cursor"],
        more: body["has_more_head_child_comments"],
      },
    ),
  };
}

/**
 * Publish a comment with exactly one request; the library adds an
 * `idempotence_token`. Once Instagram answered ok the comment is public, so an
 * unreadable reply is still reported as success: an error would invite the
 * person to send it again.
 */
export async function postInstagramComment(
  ig: InstagramClient,
  mediaId: string,
  text: string,
  replyToCommentId: string | null,
  self: InstagramBrowseAuthor,
): Promise<InstagramComment> {
  const raw: unknown = await ig.media.comment({
    mediaId,
    text,
    ...(replyToCommentId === null ? {} : { replyToCommentId }),
  });
  const posted = asRecord(raw);
  const comment = normalizeInstagramComment(
    { ...posted, user: asRecord(posted?.["user"]) ?? self },
    replyToCommentId,
  );
  return {
    id: comment?.id ?? `unconfirmed-${randomUUID()}`,
    author: comment?.author ?? self,
    text: comment?.text || text,
    gif_url: comment?.gif_url ?? null,
    created_at: comment?.created_at || Math.floor(Date.now() / 1_000),
    like_count: comment?.like_count ?? 0,
    reply_count: comment?.reply_count ?? 0,
    parent_id: comment?.parent_id ?? replyToCommentId,
  };
}

/**
 * Report watched reels. The endpoint and `impressions` field are not part of
 * the client library and could not be checked against a live account; the
 * signed form mirrors the library's `igtv/write_seen_state/` call. Stories are
 * never reported.
 */
export async function writeInstagramReelsSeen(
  ig: InstagramClient,
  mediaIds: string[],
): Promise<void> {
  await ig.request.send({
    url: "/api/v1/clips/write_seen_state/",
    method: "POST",
    form: ig.request.sign({
      impressions: JSON.stringify(mediaIds),
      _csrftoken: stateString(ig, "cookieCsrfToken"),
      _uid: stateString(ig, "cookieUserId"),
      _uuid: stateString(ig, "uuid"),
    }),
  });
}
