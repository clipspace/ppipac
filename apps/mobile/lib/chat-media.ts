/**
 * Pure helpers for the chat info Media tab.
 *
 * Classification mirrors the server (`storage::classify_chat_media`) so the
 * mobile filter chips and the endpoint agree on photo/video/sticker/file/
 * audio/link, and URL extraction mirrors `linkify` so a link shown in a
 * message bubble is the same link listed in the Media tab.
 */

import type {
  ChatMediaCounts,
  ChatMediaFilter,
  ChatMediaItem,
  ChatMediaItemKind,
  MediaKind,
  MediaRef,
  MessageKind,
} from "@ppipac/contracts";

export const CHAT_MEDIA_FILTERS: ReadonlyArray<{
  id: ChatMediaFilter;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "photo", label: "Photos" },
  { id: "video", label: "Videos" },
  { id: "sticker", label: "Stickers" },
  { id: "link", label: "Links" },
  { id: "file", label: "Files" },
  { id: "audio", label: "Audio" },
];

export const EMPTY_CHAT_MEDIA_COUNTS: ChatMediaCounts = {
  all: 0,
  photo: 0,
  video: 0,
  sticker: 0,
  link: 0,
  file: 0,
  audio: 0,
};

/**
 * Map a message/media pair onto the Media tab filter it belongs to. Sticker
 * wins over image (WhatsApp stickers are image/webp), and a MIME type is the
 * fallback when a bridge stored a generic message kind.
 */
export function classifyChatMedia(
  messageKind: MessageKind | string | null | undefined,
  mediaKind: MediaKind | string | null | undefined,
  mimeType?: string | null,
): ChatMediaItemKind | null {
  if (messageKind === "sticker" || mediaKind === "sticker") return "sticker";
  if (messageKind === "video" || mediaKind === "video") return "video";
  const mime = (mimeType ?? "").toLowerCase();
  if (
    messageKind === "audio" ||
    messageKind === "voice" ||
    mediaKind === "audio" ||
    mime.startsWith("audio/")
  ) {
    return "audio";
  }
  if (messageKind === "document" || mediaKind === "document") return "file";
  if (
    messageKind === "image" ||
    mediaKind === "image" ||
    mime.startsWith("image/")
  ) {
    return "photo";
  }
  return null;
}

export function matchesChatMediaFilter(
  kind: ChatMediaItemKind,
  filter: ChatMediaFilter,
): boolean {
  return filter === "all" || kind === filter;
}

/** Host shown as a link row's label: no userinfo, port, `www.` or trailing dot. */
export function linkHost(url: string): string {
  const rest = url.replace(/^https?:\/\//i, "");
  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  const hostPort = authority.includes("@")
    ? authority.slice(authority.lastIndexOf("@") + 1)
    : authority;
  const bracketed = /^\[([^\]]+)\]/.exec(hostPort);
  const host = bracketed
    ? (bracketed[1] ?? "")
    : (hostPort.split(":")[0] ?? "");
  return host.replace(/\.+$/, "").replace(/^www\./i, "").toLowerCase();
}

export interface ExtractedChatLink {
  url: string;
  label: string;
}

/**
 * Extract unique http(s) URLs from text in order, trimming trailing sentence
 * punctuation (and a wrapping `>`) the same way `linkify` does.
 */
export function extractChatLinks(text: string): ExtractedChatLink[] {
  const pattern = /https?:\/\/[^\s<]*[^\s.,;:!?)\]>]/gi;
  const links: ExtractedChatLink[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const url = match[0] ?? "";
    if (!url || seen.has(url)) continue;
    const label = linkHost(url);
    if (!label) continue;
    seen.add(url);
    links.push({ url, label });
  }
  return links;
}

export function chatMediaEmptyCopy(filter: ChatMediaFilter): {
  title: string;
  body: string;
} {
  switch (filter) {
    case "photo":
      return {
        title: "No photos yet",
        body: "Photos shared in this chat appear here.",
      };
    case "video":
      return {
        title: "No videos yet",
        body: "Videos shared in this chat appear here.",
      };
    case "sticker":
      return {
        title: "No stickers yet",
        body: "Stickers shared in this chat appear here.",
      };
    case "link":
      return {
        title: "No links yet",
        body: "Messages containing web links appear here.",
      };
    case "file":
      return {
        title: "No files yet",
        body: "Documents shared in this chat appear here.",
      };
    case "audio":
      return {
        title: "No audio yet",
        body: "Voice notes and audio files appear here.",
      };
    default:
      return {
        title: "No media yet",
        body: "Photos, videos, stickers, links, files and audio from this chat will show up here.",
      };
  }
}

/** Build the MediaRef shape the existing download/share actions expect. */
export function chatMediaAsMediaRef(item: ChatMediaItem): MediaRef | null {
  if (!item.media_id) return null;
  const kind: MediaKind =
    item.media_kind ??
    (item.kind === "photo"
      ? "image"
      : item.kind === "video"
        ? "video"
        : item.kind === "sticker"
          ? "sticker"
          : item.kind === "audio"
            ? "audio"
            : "document");
  return {
    id: item.media_id,
    kind,
    mime_type: item.mime_type ?? "application/octet-stream",
    file_name: item.file_name,
    size_bytes: item.size_bytes ?? 0,
    width: null,
    height: null,
    duration_ms: item.duration_ms,
    thumbnail_available: item.thumbnail_available,
  };
}
