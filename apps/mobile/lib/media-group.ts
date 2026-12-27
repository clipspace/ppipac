/**
 * Pure helpers for Instagram's split media + caption rows.
 *
 * Sources whose network API cannot attach a caption to a photo/video
 * (`Capabilities.media_captions === false`) make the server store two linked
 * rows: the media row (older, `media_group_role: "media"`, keeps the reply /
 * thread metadata) and a text caption row (newer, `media_group_role:
 * "caption"`, `caption_of` the media row id). Both share `media_group_id`.
 * The raw message arrays stay untouched for reply previews, unread counts and
 * the media viewer queue; grouping happens only when the conversation list is
 * built and rendered.
 */

import type { BetaMessage } from "./types";

/** Server-reserved client-id namespaces that a user retry must never post. */
const RESERVED_CLIENT_ID_PREFIXES = ["ppipac:", "caption:"] as const;

export type MediaGroupRole = "media" | "caption";

export interface MediaGroupInfo {
  groupId: string;
  role: MediaGroupRole;
  /** Local message id of the linked media row, when the caption names it. */
  captionOf: string | null;
}

function metadataRecord(message: Pick<BetaMessage, "raw_metadata"> | null | undefined): Record<string, unknown> | null {
  const raw = message?.raw_metadata;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Read the split-caption link metadata, or null when a row is not linked. */
export function mediaGroupInfo(
  message: Pick<BetaMessage, "raw_metadata"> | null | undefined,
): MediaGroupInfo | null {
  const metadata = metadataRecord(message);
  if (!metadata) return null;
  const groupId = textValue(metadata.media_group_id);
  const rawRole = textValue(metadata.media_group_role);
  if (!groupId) return null;
  if (rawRole !== "media" && rawRole !== "caption") return null;
  return {
    groupId,
    role: rawRole,
    captionOf: textValue(metadata.caption_of),
  };
}

/** The visual half of a split send: a media row carrying a group link. */
export function isLinkedMediaMessage(
  message: Pick<BetaMessage, "raw_metadata" | "media"> | null | undefined,
): boolean {
  if (!message?.media) return false;
  return mediaGroupInfo(message)?.role === "media";
}

/** The text half of a split send. */
export function isLinkedCaptionMessage(
  message: Pick<BetaMessage, "raw_metadata"> | null | undefined,
): boolean {
  return mediaGroupInfo(message)?.role === "caption";
}

/** Whether a caption row explicitly names this media row. */
export function captionLinksToMedia(
  media: Pick<BetaMessage, "id" | "client_id">,
  caption: Pick<BetaMessage, "raw_metadata">,
): boolean {
  const info = mediaGroupInfo(caption);
  if (!info || info.role !== "caption" || !info.captionOf) return false;
  return (
    info.captionOf === media.id ||
    (media.client_id ? info.captionOf === media.client_id : false)
  );
}

/**
 * Whether an older media row and a newer caption row form one visual bubble.
 *
 * Both rows must be live (a deleted placeholder keeps its own honest row),
 * share a `media_group_id`, the media row must actually carry media, and the
 * caption must carry text. `caption_of` is preferred when resolving a pair,
 * but an unresolved id (for example an optimistic local id before the server
 * swap) is tolerated because the group id is unique to the send.
 */
export function canPairMediaCaption(
  media: BetaMessage | null | undefined,
  caption: BetaMessage | null | undefined,
): boolean {
  if (!media || !caption) return false;
  if (media.deleted || caption.deleted) return false;
  if (!media.media) return false;
  if (!caption.text || caption.text.trim() === "") return false;
  const mediaInfo = mediaGroupInfo(media);
  const captionInfo = mediaGroupInfo(caption);
  if (!mediaInfo || !captionInfo) return false;
  if (mediaInfo.role !== "media" || captionInfo.role !== "caption") return false;
  return mediaInfo.groupId === captionInfo.groupId;
}

/**
 * Find the media row a caption belongs to, preferring an explicit
 * `caption_of` match (id or client id) and falling back to the first media row
 * sharing the group id when the id is unresolved.
 */
export function findMediaForCaption<T extends Pick<BetaMessage, "id" | "client_id" | "raw_metadata" | "media" | "deleted">>(
  caption: Pick<BetaMessage, "raw_metadata" | "deleted">,
  mediaCandidates: readonly T[],
): T | null {
  const info = mediaGroupInfo(caption);
  if (!info || info.role !== "caption" || caption.deleted) return null;
  const matching = mediaCandidates.filter((candidate) => {
    if (candidate.deleted || !candidate.media) return false;
    const candidateInfo = mediaGroupInfo(candidate);
    return (
      candidateInfo?.role === "media" &&
      candidateInfo.groupId === info.groupId
    );
  });
  if (matching.length === 0) return null;
  if (info.captionOf) {
    const preferred = matching.find(
      (candidate) =>
        candidate.id === info.captionOf ||
        (candidate.client_id ? candidate.client_id === info.captionOf : false),
    );
    if (preferred) return preferred;
  }
  return matching[0] ?? null;
}

/** Whether a client id uses a server-reserved namespace (for example a caption row). */
export function isReservedClientId(
  clientId: string | null | undefined,
): boolean {
  const trimmed = clientId?.trim() ?? "";
  if (trimmed === "") return false;
  return RESERVED_CLIENT_ID_PREFIXES.some((prefix) =>
    trimmed.startsWith(prefix),
  );
}

export interface CaptionRetryTarget {
  /** The media row's user idempotency key the server resumes the pair by. */
  clientId: string;
  mediaId: string;
  replyTo: string | null;
  threadId: string | null;
  viewOnce: boolean;
}

/**
 * Build the retry target for a failed linked caption.
 *
 * The server reserves caption client ids (`ppipac:caption:<uuid>`), so posting
 * the caption row directly is rejected with `invalid client_id`. Retrying the
 * linked media send instead (its original client id + media id + caption text)
 * makes the server find the same pair and resend only the failed caption.
 * Returns null when the caption cannot be retried safely.
 */
export function captionRetryTarget(
  caption:
    | Pick<
        BetaMessage,
        "raw_metadata" | "direction" | "status" | "deleted" | "text"
      >
    | null
    | undefined,
  media:
    | Pick<
        BetaMessage,
        | "id"
        | "client_id"
        | "raw_metadata"
        | "media"
        | "deleted"
        | "status"
        | "reply_to"
        | "thread_id"
        | "view_once"
      >
    | null
    | undefined,
): CaptionRetryTarget | null {
  if (!caption || !media) return null;
  const captionInfo = mediaGroupInfo(caption);
  if (!captionInfo || captionInfo.role !== "caption") return null;
  if (
    caption.direction !== "outgoing" ||
    caption.status !== "failed" ||
    caption.deleted
  ) {
    return null;
  }
  if (!caption.text || caption.text.trim() === "") return null;
  if (media.deleted || media.status === "failed" || !media.media?.id) {
    return null;
  }
  const mediaInfo = mediaGroupInfo(media);
  if (
    !mediaInfo ||
    mediaInfo.role !== "media" ||
    mediaInfo.groupId !== captionInfo.groupId
  ) {
    return null;
  }
  const clientId = (media.client_id ?? "").trim();
  if (!clientId || isReservedClientId(clientId)) return null;
  return {
    clientId,
    mediaId: media.media.id,
    replyTo: media.reply_to ?? null,
    threadId: media.thread_id ?? null,
    viewOnce: Boolean(media.view_once),
  };
}

/**
 * Drop the local-only residual caption text from linked media rows once the
 * real caption row is in the same message list. Done on the copied list, never
 * on the cached/raw objects in place, so a deleted caption leaves only the
 * media row without a duplicate caption and the caption's own deleted row.
 */
export function stripResidualMediaCaptions(
  messages: readonly BetaMessage[],
): BetaMessage[] {
  const captionGroups = new Set<string>();
  for (const message of messages) {
    if (!isLinkedCaptionMessage(message)) continue;
    const info = mediaGroupInfo(message);
    if (info) captionGroups.add(info.groupId);
  }
  if (captionGroups.size === 0) return messages as BetaMessage[];
  let changed = false;
  const next = messages.map((message) => {
    if (!isLinkedMediaMessage(message) || message.text == null) return message;
    const info = mediaGroupInfo(message);
    if (!info || !captionGroups.has(info.groupId)) return message;
    changed = true;
    return { ...message, text: null };
  });
  return changed ? next : (messages as BetaMessage[]);
}

/**
 * The media row as it should be drawn inside a grouped bubble.
 *
 * While the server response has arrived but the linked caption row is still in
 * flight (or the media send failed before a caption row existed), the media row
 * keeps the optimistic caption text locally. When the real caption row is
 * present the grouped view draws that row instead, so the residual text on the
 * media row is hidden to avoid a duplicate. Reaction chips from both halves
 * are merged (same sender keeps their newest via `groupReactions`).
 */
export function groupedMediaForDisplay(
  media: BetaMessage,
  caption: BetaMessage,
): BetaMessage {
  const captionReactions = caption.reactions ?? [];
  const captionReads = caption.reads ?? [];
  if (!media.text && captionReactions.length === 0 && captionReads.length === 0) {
    return media;
  }
  return {
    ...media,
    text: null,
    reactions: [...(media.reactions ?? []), ...captionReactions],
    ...((media.reads?.length ?? 0) > 0 || captionReads.length > 0
      ? { reads: [...(media.reads ?? []), ...captionReads] }
      : {}),
  };
}
