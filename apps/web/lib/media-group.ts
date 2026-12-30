import type { Message } from "@ppipac/contracts";

/** Server-reserved client-id namespaces that a user retry must never post. */
const RESERVED_CLIENT_ID_PREFIXES = ["ppipac:", "caption:"] as const;

export type MediaGroupRole = "media" | "caption";

export interface MediaGroupInfo {
  groupId: string;
  role: MediaGroupRole;
  captionOf: string | null;
}

function metadataRecord(
  message: Pick<Message, "raw_metadata"> | null | undefined,
): Record<string, unknown> | null {
  const raw = message?.raw_metadata;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Read split-caption link metadata, or null when the row is not linked. */
export function mediaGroupInfo(
  message: Pick<Message, "raw_metadata"> | null | undefined,
): MediaGroupInfo | null {
  const metadata = metadataRecord(message);
  if (!metadata) return null;
  const groupId = textValue(metadata.media_group_id);
  const rawRole = textValue(metadata.media_group_role);
  if (!groupId) return null;
  if (rawRole !== "media" && rawRole !== "caption") return null;
  return { groupId, role: rawRole, captionOf: textValue(metadata.caption_of) };
}

export function isLinkedMediaMessage(
  message: Pick<Message, "raw_metadata" | "media"> | null | undefined,
): boolean {
  if (!message?.media) return false;
  return mediaGroupInfo(message)?.role === "media";
}

export function isLinkedCaptionMessage(
  message: Pick<Message, "raw_metadata"> | null | undefined,
): boolean {
  return mediaGroupInfo(message)?.role === "caption";
}

/** Whether a caption row explicitly names this media row. */
export function captionLinksToMedia(
  media: Pick<Message, "id" | "client_id">,
  caption: Pick<Message, "raw_metadata">,
): boolean {
  const info = mediaGroupInfo(caption);
  if (!info || info.role !== "caption" || !info.captionOf) return false;
  return (
    info.captionOf === media.id ||
    (media.client_id ? info.captionOf === media.client_id : false)
  );
}

/**
 * Drop the local-only residual caption text from linked media rows once the
 * real caption row is in the same message list. Done on a copied list, never
 * in place, so a deleted caption leaves only the media row without a duplicate
 * caption and the caption's own deleted row.
 */
export function stripResidualMediaCaptions<
  T extends Pick<Message, "text" | "raw_metadata" | "media">,
>(messages: readonly T[]): T[] {
  const captionGroups = new Set<string>();
  for (const message of messages) {
    if (!isLinkedCaptionMessage(message)) continue;
    const info = mediaGroupInfo(message);
    if (info) captionGroups.add(info.groupId);
  }
  if (captionGroups.size === 0) return messages as T[];
  let changed = false;
  const next = messages.map((message) => {
    if (!isLinkedMediaMessage(message) || message.text == null) return message;
    const info = mediaGroupInfo(message);
    if (!info || !captionGroups.has(info.groupId)) return message;
    changed = true;
    return { ...message, text: null };
  });
  return changed ? next : (messages as T[]);
}

/**
 * Keep the optimistic caption text on a text-less linked media row. Split
 * sends return only the media row first (and a failed media send never creates
 * the caption row), so keeping the local caption prevents a flash and lets a
 * retry POST media + caption text together.
 */
export function preserveLocalMediaCaption<T extends Message>(
  incoming: T,
  existing: Pick<Message, "text" | "raw_metadata" | "media"> | null | undefined,
): T {
  if (!isLinkedMediaMessage(incoming)) return incoming;
  if (incoming.text != null && incoming.text.trim() !== "") return incoming;
  const text = existing?.text;
  if (typeof text !== "string" || text.trim() === "") return incoming;
  return { ...incoming, text };
}

export function canPairMediaCaption(
  media: Message | null | undefined,
  caption: Message | null | undefined,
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

/** Find the media row a caption belongs to, preferring explicit `caption_of`. */
export function findMediaForCaption<T extends Pick<
  Message,
  "id" | "client_id" | "raw_metadata" | "media" | "deleted"
>>(
  caption: Pick<Message, "raw_metadata" | "deleted">,
  mediaCandidates: readonly T[],
): T | null {
  const info = mediaGroupInfo(caption);
  if (!info || info.role !== "caption" || caption.deleted) return null;
  const matching = mediaCandidates.filter((candidate) => {
    if (candidate.deleted || !candidate.media) return false;
    const candidateInfo = mediaGroupInfo(candidate);
    return (
      candidateInfo?.role === "media" && candidateInfo.groupId === info.groupId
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

export function isReservedClientId(clientId: string | null | undefined): boolean {
  const trimmed = clientId?.trim() ?? "";
  if (trimmed === "") return false;
  return RESERVED_CLIENT_ID_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export interface CaptionRetryTarget {
  clientId: string;
  mediaId: string;
  replyTo: string | null;
  threadId: string | null;
  viewOnce: boolean;
}

/** Retry target for a failed linked caption: resume via its media send. */
export function captionRetryTarget(
  caption: Pick<
    Message,
    "raw_metadata" | "direction" | "status" | "deleted" | "text"
  > | null | undefined,
  media: Pick<
    Message,
    | "id"
    | "client_id"
    | "raw_metadata"
    | "media"
    | "deleted"
    | "status"
    | "reply_to"
    | "view_once"
  > & { thread_id?: string | null } | null | undefined,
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
  if (media.deleted || media.status === "failed" || !media.media?.id) return null;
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

export function groupedMediaForDisplay(
  media: Message,
  caption: Message,
): Message {
  const captionReactions = caption.reactions ?? [];
  if (!media.text && captionReactions.length === 0) return media;
  return {
    ...media,
    text: null,
    reactions: [...(media.reactions ?? []), ...captionReactions],
  };
}

export interface MediaPair<T extends Message> {
  media: T;
  caption: T | null;
}

/**
 * Pair split media+caption rows for rendering while leaving the raw message
 * array untouched. Paired caption ids are exposed so callers hide the second
 * row; a deleted or unpaired row still renders on its own.
 */
export function pairMediaCaptions<T extends Message>(
  messages: readonly T[],
): { pairs: Map<string, MediaPair<T>>; hiddenCaptionIds: Set<string> } {
  const pairs = new Map<string, MediaPair<T>>();
  const hiddenCaptionIds = new Set<string>();
  for (const caption of messages) {
    if (!isLinkedCaptionMessage(caption)) continue;
    if (caption.deleted) continue;
    const media = findMediaForCaption(caption, messages);
    if (!media) continue;
    if (!canPairMediaCaption(media, caption)) continue;
    if (pairs.has(media.id)) continue;
    pairs.set(media.id, { media, caption });
    hiddenCaptionIds.add(caption.id);
  }
  return { pairs, hiddenCaptionIds };
}

/** Join a media row with its linked caption's text for display. */
export function mediaCaptionText(
  media: Pick<Message, "text" | "raw_metadata" | "deleted" | "media">,
  caption: Pick<Message, "text" | "raw_metadata" | "deleted"> | null | undefined,
): string | null {
  if (canPairMediaCaption(media as Message, caption as Message)) {
    return caption?.text ?? null;
  }
  return media.text;
}
