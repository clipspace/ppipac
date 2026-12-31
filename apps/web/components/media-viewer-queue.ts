import { useSyncExternalStore } from "react";
import type { Message } from "@ppipac/contracts";

import { isPlaceholderMedia } from "@/components/media-helpers";

/** Which surface the fullscreen viewer hosts. Stickers use photo zoom. */
export type ViewerMediaKind = "image" | "video" | "sticker";

export interface ViewerMediaItem {
  /** Stable identity: message id plus media id. */
  key: string;
  messageId: string;
  mediaId: string;
  message: Message;
  senderLabel: string;
  kind: ViewerMediaKind;
  /** Fetch with `reveal=1` (archived deleted/view-once copy). */
  reveal: boolean;
  /** Save/share allowed for this item (view-once gating). */
  exportable: boolean;
}

interface QueueEntry {
  token: symbol;
  item: ViewerMediaItem;
}

const EMPTY: readonly ViewerMediaItem[] = [];

let entries: QueueEntry[] = [];
let snapshot: readonly ViewerMediaItem[] = EMPTY;
const listeners = new Set<() => void>();

function timeValue(message: Message): number {
  const value = new Date(message.timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function rebuild(): void {
  const byKey = new Map<string, ViewerMediaItem>();
  for (const entry of entries) {
    byKey.set(entry.item.key, entry.item);
  }
  snapshot = Array.from(byKey.values())
    .map((item, index) => ({ item, index, time: timeValue(item.message) }))
    .sort((left, right) => left.time - right.time || left.index - right.index)
    .map((entry) => entry.item);
}

function emit(): void {
  for (const listener of listeners) listener();
}

/** Message id + media id key, or null for missing/placeholder media. */
export function viewerKeyForMessage(message: Message): string | null {
  const media = message.media;
  if (!media || isPlaceholderMedia(media)) return null;
  const id = typeof media.id === "string" ? media.id.trim() : "";
  if (!id) return null;
  return `${message.id}:${media.id}`;
}

/** Register a mounted media row in the chat-wide viewer queue. */
export function registerViewerItem(item: ViewerMediaItem): () => void {
  // A view-once item is swipeable only when it is kept/revealed (exportable).
  if (
    (item.message.view_once || item.message.media?.view_once) &&
    !item.exportable
  ) {
    return () => undefined;
  }
  const entry: QueueEntry = { token: Symbol(item.key), item };
  entries = [...entries, entry];
  rebuild();
  emit();
  return () => {
    const next = entries.filter((candidate) => candidate.token !== entry.token);
    if (next.length === entries.length) return;
    entries = next;
    rebuild();
    emit();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): readonly ViewerMediaItem[] {
  return snapshot;
}

function getServerSnapshot(): readonly ViewerMediaItem[] {
  return EMPTY;
}

export function useViewerQueue(): readonly ViewerMediaItem[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
