/**
 * Pure rules for the Instagram comments panel: payload normalization, page
 * merging, error classification and what the Send button may submit.
 */

import { normalizeInstagramAuthor } from "./experimental-instagram";
import { classifyFeedActionError, feedActionErrorKey } from "./feed-actions";
import type { TranslationKey } from "./i18n/locales";
import type { InstagramComment, InstagramCommentsPage } from "./types";

/** Longest comment the server accepts. */
export const INSTAGRAM_COMMENT_MAX_LENGTH = 2200;
/** Show the remaining-length counter once this little room is left. */
export const INSTAGRAM_COMMENT_COUNTER_FROM = 200;
/** Longest GIF URL the comments sheet will hand to expo-image. */
export const INSTAGRAM_COMMENT_GIF_URL_MAX_LENGTH = 4096;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function idText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

/** Accept only trimmed absolute https GIF URLs; anything else stays unrendered. */
export function normalizeCommentGifUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (
    trimmed === "" ||
    trimmed.length > INSTAGRAM_COMMENT_GIF_URL_MAX_LENGTH
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname !== "" ? trimmed : null;
  } catch {
    return null;
  }
}

export interface CommentVisual {
  /** Text to render, or null when the comment is GIF-only. */
  text: string | null;
  /** Validated GIF URL to render, or null when there is none. */
  gifUrl: string | null;
}

/** What a comment body renders: text, GIF, or both; blank text alone is kept. */
export function commentVisual(
  comment: Pick<InstagramComment, "text" | "gif_url">,
): CommentVisual {
  const gifUrl = normalizeCommentGifUrl(comment.gif_url);
  const text = comment.text;
  return {
    text: gifUrl !== null && text.trim() === "" ? null : text,
    gifUrl,
  };
}

export function normalizeInstagramComment(
  value: unknown,
): InstagramComment | null {
  const record = asRecord(value);
  if (!record) return null;
  const id = idText(record.id);
  if (!id) return null;
  const created = record.created_at;
  return {
    id,
    author: normalizeInstagramAuthor(record.author),
    text: typeof record.text === "string" ? record.text : "",
    gif_url: normalizeCommentGifUrl(record.gif_url),
    created_at:
      typeof created === "number" && Number.isFinite(created) && created > 0
        ? created
        : null,
    like_count: count(record.like_count),
    reply_count: count(record.reply_count) ?? 0,
    parent_id: idText(record.parent_id) || null,
  };
}

export function normalizeInstagramCommentsPage(
  raw: unknown,
): InstagramCommentsPage {
  const record = asRecord(raw);
  const items: InstagramComment[] = [];
  for (const entry of Array.isArray(record?.items) ? record.items : []) {
    const comment = normalizeInstagramComment(entry);
    if (comment) items.push(comment);
  }
  return {
    items: appendComments([], items),
    // Opaque and whitespace sensitive: it goes back exactly as it came.
    next_cursor:
      typeof record?.next_cursor === "string" && record.next_cursor !== ""
        ? record.next_cursor
        : null,
    comment_count: count(record?.comment_count),
  };
}

/** Append a page; comments already listed keep their place. */
export function appendComments(
  existing: readonly InstagramComment[],
  incoming: readonly InstagramComment[],
): InstagramComment[] {
  const ids = new Set(existing.map((comment) => comment.id));
  const next = [...existing];
  for (const comment of incoming) {
    if (ids.has(comment.id)) continue;
    ids.add(comment.id);
    next.push(comment);
  }
  return next;
}

/** One paged list: the top-level comments, or the replies of one comment. */
export interface CommentThread {
  items: InstagramComment[];
  cursor: string | null;
  loading: boolean;
  /** At least one page arrived, so an empty list really is empty. */
  loaded: boolean;
  error: TranslationKey | null;
}

export const EMPTY_COMMENT_THREAD: CommentThread = {
  items: [],
  cursor: null,
  loading: false,
  loaded: false,
  error: null,
};

/**
 * Merge a page into a thread. A page that repeats the cursor it was asked for,
 * or a non-empty page without anything new, ends the paging instead of looping.
 */
export function applyCommentPage(
  thread: CommentThread,
  page: InstagramCommentsPage,
  requestedCursor: string | null,
): CommentThread {
  const items = appendComments(
    requestedCursor === null ? [] : thread.items,
    page.items,
  );
  const stuck =
    page.next_cursor === requestedCursor ||
    (requestedCursor !== null &&
      page.items.length > 0 &&
      items.length === thread.items.length);
  return {
    items,
    cursor: stuck ? null : page.next_cursor,
    loading: false,
    loaded: true,
    error: null,
  };
}

/**
 * Keep comments written in this session visible when a page arrives that does
 * not list them yet, and drop a placeholder once the real comment shows up.
 */
export function withPostedComments(
  items: readonly InstagramComment[],
  posted: readonly InstagramComment[],
  place: "start" | "end",
): InstagramComment[] {
  const twin = (comment: InstagramComment) =>
    items.some(
      (item) =>
        isConfirmedComment(item) &&
        item.text.trim() === comment.text.trim() &&
        item.author.username === comment.author.username,
    );
  const outdated = new Set(
    posted
      .filter((comment) => !isConfirmedComment(comment) && twin(comment))
      .map((comment) => comment.id),
  );
  const listed = items.filter((item) => !outdated.has(item.id));
  const ids = new Set(listed.map((item) => item.id));
  const missing = posted.filter(
    (comment) => !ids.has(comment.id) && !outdated.has(comment.id),
  );
  return place === "start" ? [...missing, ...listed] : [...listed, ...missing];
}

/** Where Instagram files a reply: always below the top-level comment. */
export function commentReplyParentId(comment: InstagramComment): string {
  return comment.parent_id ?? comment.id;
}

/**
 * Instagram can accept a comment without saying which id it got; the server
 * then answers with an `unconfirmed-…` placeholder that cannot be replied to.
 */
export function isConfirmedComment(comment: InstagramComment): boolean {
  return /^\d+$/.test(comment.id);
}

/** Text the Send button may submit, or null when it must stay disabled. */
export function commentSubmitText(draft: string): string | null {
  const text = draft.trim();
  return text !== "" && text.length <= INSTAGRAM_COMMENT_MAX_LENGTH
    ? text
    : null;
}

/** Instagram addresses a reply with a leading mention. */
export function commentReplyPrefix(username: string): string {
  return `@${username} `;
}

/** Draft after picking, changing or cancelling the reply target. */
export function draftForReplyTarget(
  draft: string,
  previousUsername: string | null,
  nextUsername: string | null,
): string {
  const previous = previousUsername ? commentReplyPrefix(previousUsername) : "";
  const body =
    previous && draft.startsWith(previous)
      ? draft.slice(previous.length)
      : draft.trim() === previous.trim()
        ? ""
        : draft;
  return nextUsername ? `${commentReplyPrefix(nextUsername)}${body}` : body;
}

/** Whether the draft says something beyond the automatic reply mention. */
export function commentHasBody(
  draft: string,
  replyUsername: string | null,
): boolean {
  return draftForReplyTarget(draft, replyUsername, null).trim() !== "";
}

/** The server has no comments route yet, as opposed to a missing post. */
export function isCommentsRouteMissing(error: unknown): boolean {
  const record = asRecord(error);
  if (!record) return false;
  if (record.status === 405 || record.status === 501) return true;
  return (
    record.status === 404 &&
    typeof record.message === "string" &&
    /route not found/i.test(record.message)
  );
}

export function commentsLoadErrorKey(error: unknown): TranslationKey {
  if (isCommentsRouteMissing(error)) return "experimental.comments.unavailable";
  const kind = classifyFeedActionError(error);
  if (kind === "unsupported") return "experimental.comments.unavailable";
  return kind === "invalid" || kind === "unknown"
    ? "experimental.comments.loadFailed"
    : feedActionErrorKey(kind);
}

/**
 * After a timeout, a dropped connection or a server fault nobody knows whether
 * Instagram published the comment, so the copy must not invite a blind resend.
 */
export function commentPostErrorKey(error: unknown): TranslationKey {
  if (isCommentsRouteMissing(error)) return "experimental.comments.unavailable";
  const kind = classifyFeedActionError(error);
  switch (kind) {
    case "session-expired":
    case "session-required":
    case "rate-limited":
    case "not-found":
      return feedActionErrorKey(kind);
    case "unsupported":
      return "experimental.comments.unavailable";
    case "invalid":
      return "experimental.comments.postFailed";
    case "unavailable":
    case "offline":
    case "unknown":
      return "experimental.comments.postUncertain";
  }
}
