"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChatMediaCounts,
  ChatMediaFilter,
  ChatMediaItem,
  ChatParticipant,
  Message,
} from "@ppipac/contracts";

import {
  EMPTY_MEDIA_COUNTS,
  fetchChatMedia,
  hasChatMediaApi,
  memberDisplayName,
} from "@/components/details-api";
import {
  DetailNotice,
  LinkIcon,
  MusicIcon,
  VideoIcon,
} from "@/components/details-ui";
import { FileIcon, ImageIcon, PlayIcon } from "@/components/ui/icons";
import { api, isApiError } from "@/lib/api";
import {
  formatBytes,
  formatDuration,
  formatFullTimestamp,
  linkify,
} from "@/lib/format";
import { resolveLinkTarget } from "@/lib/link-preview";

const PAGE_SIZE = 60;
const MESSAGE_PAGE_SIZE = 100;

const FILTERS: Array<{ id: ChatMediaFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "photo", label: "Photos" },
  { id: "video", label: "Videos" },
  { id: "sticker", label: "Stickers" },
  { id: "link", label: "Links" },
  { id: "file", label: "Files" },
  { id: "audio", label: "Audio" },
];

const EMPTY_COPY: Record<ChatMediaFilter, string> = {
  all: "No media or links in this chat yet.",
  photo: "No photos in this chat yet.",
  video: "No videos in this chat yet.",
  sticker: "No stickers in this chat yet.",
  link: "No links in this chat yet.",
  file: "No files in this chat yet.",
  audio: "No audio in this chat yet.",
};

function entryKey(item: ChatMediaItem): string {
  return `${item.message_id}:${item.kind}:${item.media_id ?? item.url ?? ""}`;
}

function errorText(cause: unknown): string {
  if (isApiError(cause)) return cause.displayMessage;
  return "The media could not be loaded.";
}

function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function mediaItemKind(media: NonNullable<Message["media"]>): ChatMediaItem["kind"] {
  switch (media.kind) {
    case "image":
      return "photo";
    case "video":
      return "video";
    case "sticker":
      return "sticker";
    case "audio":
      return "audio";
    default:
      return "file";
  }
}

/** Build the Media tab from the messages loaded through the ordinary endpoint. */
function entriesFromMessages(messages: readonly Message[]): ChatMediaItem[] {
  const entries: ChatMediaItem[] = [];
  for (const message of messages) {
    if (message.deleted || !message.id) continue;
    if (message.media) {
      entries.push({
        message_id: message.id,
        kind: mediaItemKind(message.media),
        sender_id: message.sender_id,
        sender_name: message.sender_name ?? null,
        timestamp: message.timestamp,
        media_id: message.media.id,
        media_kind: message.media.kind,
        mime_type: message.media.mime_type,
        file_name: message.media.file_name,
        size_bytes: message.media.size_bytes,
        duration_ms: message.media.duration_ms,
        thumbnail_available: message.media.thumbnail_available,
        text: message.text ?? null,
        url: null,
        label: null,
      });
    }
    const text = message.text?.trim();
    if (!text) continue;
    for (const part of linkify(text)) {
      const href = part.href;
      if (part.type !== "link" || !href) continue;
      entries.push({
        message_id: message.id,
        kind: "link",
        sender_id: message.sender_id,
        sender_name: message.sender_name ?? null,
        timestamp: message.timestamp,
        media_id: null,
        media_kind: null,
        mime_type: null,
        file_name: null,
        size_bytes: null,
        duration_ms: null,
        thumbnail_available: false,
        text,
        url: href,
        label: linkHost(href),
      });
    }
  }
  return entries.sort(
    (a, b) =>
      (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0),
  );
}

function countsFor(entries: readonly ChatMediaItem[]): ChatMediaCounts {
  const counts: ChatMediaCounts = { ...EMPTY_MEDIA_COUNTS };
  for (const entry of entries) {
    counts.all += 1;
    counts[entry.kind] += 1;
  }
  return counts;
}

function itemTitle(item: ChatMediaItem): string {
  if (item.kind === "link") {
    return item.label || (item.url ? linkHost(item.url) : "Link");
  }
  if (item.kind === "file") return item.file_name || "File";
  if (item.kind === "audio") return item.file_name || "Audio";
  const caption = item.text?.trim();
  if (caption) return caption;
  switch (item.kind) {
    case "photo":
      return "Photo";
    case "video":
      return "Video";
    case "sticker":
      return "Sticker";
    default:
      return "Media";
  }
}

function kindLabel(kind: ChatMediaItem["kind"]): string {
  switch (kind) {
    case "photo":
      return "Photo";
    case "video":
      return "Video";
    case "sticker":
      return "Sticker";
    case "audio":
      return "Audio";
    case "file":
      return "File";
    default:
      return "Link";
  }
}

function itemDetail(item: ChatMediaItem): string {
  if (item.kind === "link") return item.text?.trim() || item.url || "";
  if (item.kind === "file") {
    return [formatBytes(item.size_bytes ?? 0), item.mime_type]
      .filter(Boolean)
      .join(" · ");
  }
  if (item.kind === "audio") {
    return [
      formatDuration(item.duration_ms),
      formatBytes(item.size_bytes ?? 0),
      item.mime_type,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const parts: string[] = [];
  if (item.text?.trim()) parts.push(kindLabel(item.kind));
  if (item.kind === "video" && item.duration_ms) {
    parts.push(formatDuration(item.duration_ms));
  }
  return parts.join(" · ");
}

function MediaThumb({ item }: { item: ChatMediaItem }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const canShowImage =
    (item.kind === "photo" ||
      item.kind === "video" ||
      item.kind === "sticker") &&
    Boolean(item.media_id) &&
    item.thumbnail_available;

  useEffect(() => {
    if (!canShowImage || !item.media_id) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    api
      .mediaBlob(item.media_id, { thumbnail: true })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [canShowImage, item.media_id]);

  const showImage = canShowImage && !failed && url !== null;

  return (
    <span
      className={`relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-[var(--radius-control)] border border-rule text-moss ${
        item.kind === "sticker" ? "bg-paper-sunk" : "bg-paper-raised"
      }`}
      aria-hidden="true"
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          draggable={false}
          className={`h-full w-full ${
            item.kind === "sticker" ? "object-contain" : "object-cover"
          }`}
        />
      ) : item.kind === "photo" ? (
        <ImageIcon className="h-6 w-6" />
      ) : item.kind === "video" ? (
        <VideoIcon className="h-6 w-6" />
      ) : item.kind === "sticker" ? (
        <ImageIcon className="h-6 w-6" />
      ) : item.kind === "link" ? (
        <LinkIcon className="h-6 w-6" />
      ) : item.kind === "audio" ? (
        <MusicIcon className="h-6 w-6" />
      ) : (
        <FileIcon className="h-6 w-6" />
      )}
      {item.kind === "video" ? (
        <span className="absolute grid h-6 w-6 place-items-center rounded-full bg-[color-mix(in_srgb,var(--color-backdrop)_55%,transparent)] text-[var(--color-spine-ink)]">
          <PlayIcon className="h-3 w-3" />
        </span>
      ) : null}
    </span>
  );
}

interface MediaTabProps {
  chatId: string;
  participants: readonly ChatParticipant[];
  onOpenMessage: (messageId: string) => void;
}

/**
 * The Media tab inside chat details. Chips filter media, files, audio and
 * extracted links; tapping an attachment jumps to its message, a link opens
 * in a new tab and files download through the authenticated media route.
 * Uses the server media endpoint when the web API exposes it and otherwise
 * derives the same list from the chat's loaded message pages.
 */
export function MediaTab({
  chatId,
  participants,
  onOpenMessage,
}: MediaTabProps) {
  const serverMode = useMemo(() => hasChatMediaApi(), []);
  const [filter, setFilter] = useState<ChatMediaFilter>("all");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Server media endpoint state.
  const [serverItems, setServerItems] = useState<ChatMediaItem[]>([]);
  const [serverCounts, setServerCounts] =
    useState<ChatMediaCounts>(EMPTY_MEDIA_COUNTS);
  const [serverHasMore, setServerHasMore] = useState(false);
  const [serverCursor, setServerCursor] = useState<string | null>(null);
  const [serverLoading, setServerLoading] = useState(serverMode);
  const [serverMoreLoading, setServerMoreLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverUnsupported, setServerUnsupported] = useState(false);
  const [fallbackToMessages, setFallbackToMessages] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Loaded-messages fallback state.
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesCursor, setMessagesCursor] = useState<string | null>(null);
  const [messagesHasMore, setMessagesHasMore] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(!serverMode);
  const [messagesMoreLoading, setMessagesMoreLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const useServer = serverMode && !fallbackToMessages;

  useEffect(() => {
    setFilter("all");
    setActionError(null);
    setBusyKey(null);
    setFallbackToMessages(false);
    setServerUnsupported(false);
    setMessages([]);
    setMessagesCursor(null);
    setMessagesHasMore(false);
    setMessagesError(null);
    setServerItems([]);
    setServerCounts(EMPTY_MEDIA_COUNTS);
    setServerHasMore(false);
    setServerCursor(null);
    setServerError(null);
  }, [chatId]);

  // Server endpoint: refetch on filter change.
  useEffect(() => {
    if (!useServer) return;
    let active = true;
    const request = ++requestRef.current;
    setServerLoading(true);
    setServerError(null);
    setServerUnsupported(false);
    fetchChatMedia(chatId, { kind: filter, limit: PAGE_SIZE })
      .then((page) => {
        if (!active || request !== requestRef.current) return;
        setServerItems(page.items);
        setServerCounts(page.counts);
        setServerHasMore(page.has_more);
        setServerCursor(page.next_cursor);
      })
      .catch((cause: unknown) => {
        if (!active || request !== requestRef.current) return;
        const status = isApiError(cause) ? cause.status : 0;
        if (status === 405 || status === 501) {
          setServerUnsupported(true);
          setFallbackToMessages(true);
          return;
        }
        setServerError(errorText(cause));
      })
      .finally(() => {
        if (active && request === requestRef.current) {
          setServerLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [chatId, filter, useServer, reloadKey]);

  // Messages fallback: load the newest page once per chat.
  useEffect(() => {
    if (useServer) return;
    let active = true;
    setMessagesLoading(true);
    setMessagesError(null);
    api
      .listMessages(chatId, { limit: MESSAGE_PAGE_SIZE })
      .then((page) => {
        if (!active) return;
        setMessages(page.messages);
        setMessagesHasMore(page.has_more);
        setMessagesCursor(page.next_cursor);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        const status = isApiError(cause) ? cause.status : 0;
        setMessagesError(
          status === 405 || status === 501
            ? "This server does not support the media tab yet."
            : errorText(cause),
        );
      })
      .finally(() => {
        if (active) setMessagesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [chatId, useServer, reloadKey]);

  const derivedEntries = useMemo(
    () => entriesFromMessages(messages),
    [messages],
  );
  const derivedCounts = useMemo(
    () => countsFor(derivedEntries),
    [derivedEntries],
  );
  const derivedFiltered = useMemo(
    () =>
      filter === "all"
        ? derivedEntries
        : derivedEntries.filter((entry) => entry.kind === filter),
    [derivedEntries, filter],
  );

  const items = useServer ? serverItems : derivedFiltered;
  const counts = useServer ? serverCounts : derivedCounts;
  const loading = useServer ? serverLoading : messagesLoading;
  const moreLoading = useServer ? serverMoreLoading : messagesMoreLoading;
  const error = useServer ? serverError : messagesError;
  const hasMore = useServer ? serverHasMore : messagesHasMore;

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const participant of participants) {
      map.set(participant.id, memberDisplayName(participant));
    }
    return map;
  }, [participants]);

  async function loadMore() {
    if (moreLoading || !hasMore) return;
    if (useServer) {
      if (!serverCursor) return;
      setServerMoreLoading(true);
      try {
        const page = await fetchChatMedia(chatId, {
          kind: filter,
          before: serverCursor,
          limit: PAGE_SIZE,
        });
        setServerItems((current) => {
          const seen = new Set(current.map(entryKey));
          return [
            ...current,
            ...page.items.filter((item) => !seen.has(entryKey(item))),
          ];
        });
        setServerCounts(page.counts);
        setServerHasMore(page.has_more);
        setServerCursor(page.next_cursor);
      } catch (cause) {
        setServerError(errorText(cause));
      } finally {
        setServerMoreLoading(false);
      }
      return;
    }
    if (!messagesCursor) return;
    setMessagesMoreLoading(true);
    setMessagesError(null);
    try {
      const page = await api.listMessages(chatId, {
        before: messagesCursor,
        limit: MESSAGE_PAGE_SIZE,
      });
      setMessages((current) => {
        const seen = new Set(current.map((message) => message.id));
        return [
          ...current,
          ...page.messages.filter((message) => !seen.has(message.id)),
        ];
      });
      setMessagesHasMore(page.has_more);
      setMessagesCursor(page.next_cursor);
    } catch (cause) {
      setMessagesError(errorText(cause));
    } finally {
      setMessagesMoreLoading(false);
    }
  }

  async function openItem(item: ChatMediaItem) {
    setActionError(null);
    if (item.kind === "link") {
      if (!item.url) return;
      const target = resolveLinkTarget(item.url);
      if (!target) {
        setActionError("This link cannot be opened safely.");
        return;
      }
      window.open(target.href, "_blank", "noopener,noreferrer");
      return;
    }
    if (
      item.kind === "photo" ||
      item.kind === "video" ||
      item.kind === "sticker"
    ) {
      onOpenMessage(item.message_id);
      return;
    }
    if (!item.media_id) {
      setActionError("This file is no longer available.");
      return;
    }
    if (busyKey !== null) return;
    const key = entryKey(item);
    setBusyKey(key);
    try {
      const blob = await api.mediaBlob(item.media_id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download =
        item.file_name ??
        (item.kind === "audio" ? "audio" : "attachment");
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (cause) {
      setActionError(errorText(cause));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-3">
      <div
        className="flex gap-2 overflow-x-auto pb-1"
        role="tablist"
        aria-label="Media filters"
      >
        {FILTERS.map((entry) => {
          const active = filter === entry.id;
          const count = counts[entry.id] ?? 0;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={`${entry.label}, ${count} ${
                count === 1 ? "item" : "items"
              }`}
              onClick={() => {
                setActionError(null);
                setFilter(entry.id);
              }}
              className={`yord-chip min-h-11 shrink-0 px-3 text-ui md:min-h-9 ${
                active ? "yord-chip-active" : ""
              } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper`}
            >
              <span>{entry.label}</span>
              <span
                className={`inline-grid min-w-4 place-items-center rounded-full px-1 text-micro tabular-nums ${
                  active
                    ? "bg-[color-mix(in_srgb,var(--color-accent-ink)_18%,transparent)] text-[var(--color-accent-ink)]"
                    : "bg-paper-sunk text-moss"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {serverUnsupported ? (
        <DetailNotice tone="plain">
          This server does not support the media tab endpoint; showing media
          from the loaded messages instead.
        </DetailNotice>
      ) : null}

      {actionError || error ? (
        <div className="flex items-start justify-between gap-3">
          <DetailNotice tone="danger" role="alert">
            {actionError ?? error}
          </DetailNotice>
          {error ? (
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                if (!useServer) {
                  setMessagesError(null);
                  setMessagesLoading(true);
                }
                setReloadKey((value) => value + 1);
              }}
              className="inline-flex min-h-11 shrink-0 items-center rounded-xl px-3 text-ui font-medium text-signal hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-1" aria-busy="true">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="flex min-h-[72px] items-center gap-3 px-1 py-2"
              aria-hidden="true"
            >
              <div className="skeleton h-14 w-14 rounded-[var(--radius-control)]" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-3 w-2/3 rounded" />
                <div className="skeleton h-2.5 w-2/5 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : !error && items.length === 0 ? (
        <DetailNotice tone="plain">{EMPTY_COPY[filter]}</DetailNotice>
      ) : (
        <div className="space-y-0.5">
          {items.map((item) => {
            const key = entryKey(item);
            const busy = busyKey === key;
            const title = itemTitle(item);
            const detail = itemDetail(item);
            const sender =
              item.sender_name?.trim() ||
              nameById.get(item.sender_id) ||
              "";
            const meta = [sender, formatFullTimestamp(item.timestamp)]
              .filter(Boolean)
              .join(" · ");
            const hint =
              item.kind === "link"
                ? "Opens in a new tab"
                : item.kind === "photo" ||
                    item.kind === "video" ||
                    item.kind === "sticker"
                  ? "Shows in the conversation"
                  : "Downloads the file";
            return (
              <button
                key={key}
                type="button"
                onClick={() => void openItem(item)}
                disabled={busyKey !== null}
                aria-label={`${title}. ${detail}. ${meta}. ${hint}`}
                className="flex min-h-[72px] w-full items-center gap-3 rounded-[var(--radius-control)] px-1 py-1.5 text-left transition-colors hover:bg-paper-sunk active:opacity-75 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
              >
                <MediaThumb item={item} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 block text-[0.9375rem] leading-[1.35] font-medium text-ink">
                    {title}
                  </span>
                  {detail ? (
                    <span className="block truncate text-micro text-moss">
                      {detail}
                    </span>
                  ) : null}
                  <span className="block truncate text-micro text-moss">
                    {meta}
                  </span>
                </span>
                <span className="grid h-11 w-8 shrink-0 place-items-center text-moss">
                  {busy ? (
                    "…"
                  ) : item.kind === "file" ? (
                    <span className="text-micro">Get</span>
                  ) : item.kind === "audio" ? (
                    <MusicIcon className="h-[18px] w-[18px]" />
                  ) : (
                    <span className="text-micro">Open</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {hasMore && !loading ? (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={moreLoading}
            className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-ui font-medium text-signal transition-colors hover:bg-paper-sunk disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] xl:focus-visible:ring-offset-paper"
          >
            {moreLoading ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
