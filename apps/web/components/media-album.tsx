"use client";

import type { Message } from "@ppipac/contracts";

import { MediaView } from "@/components/media-view";

export interface MediaAlbumItem {
  message: Message;
  senderLabel: string;
  onUpdated: (message: Message) => void;
}

interface MediaAlbumGridProps {
  items: readonly MediaAlbumItem[];
  /** Caption rendered under the grid, inside the same bubble. */
  caption?: string | null;
  className?: string;
}

/**
 * Multi-photo album grid bubble in the YORD/mobile language: 2 px gaps,
 * rounded 10 px cells, square tiles so albums stay even, and the full photo
 * one tap away in the shared lightbox. A caption stays attached below.
 */
export function MediaAlbumGrid({
  items,
  caption = null,
  className = "",
}: MediaAlbumGridProps) {
  if (items.length === 0) return null;
  if (items.length === 1) {
    const single = items[0];
    if (!single) return null;
    return (
      <figure className={`m-0 max-w-full ${className}`}>
        <MediaView
          message={single.message}
          senderLabel={single.senderLabel}
          onUpdated={single.onUpdated}
          hideCaption
        />
        {caption && caption.trim() ? (
          <figcaption className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-5 text-current">
            {caption}
          </figcaption>
        ) : null}
      </figure>
    );
  }

  const columns =
    items.length === 2 || items.length === 4 ? "grid-cols-2" : "grid-cols-3";
  return (
    <figure className={`m-0 max-w-full ${className}`}>
      <div
        className={`grid ${columns} gap-[2px] overflow-hidden rounded-[12px]`}
      >
        {items.map((item) => (
          <div
            key={item.message.id}
            className="min-w-0 overflow-hidden rounded-[10px]"
          >
            <MediaView
              message={item.message}
              senderLabel={item.senderLabel}
              onUpdated={item.onUpdated}
              presentation="tile"
              hideCaption
            />
          </div>
        ))}
      </div>
      {caption && caption.trim() ? (
        <figcaption className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-5 text-current">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}
