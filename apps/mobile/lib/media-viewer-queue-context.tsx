import { createContext, useContext, useRef, type ReactNode } from "react";

import type { ViewerMediaItem } from "./media-viewer-queue";

interface MediaViewerQueueStore {
  current: readonly ViewerMediaItem[];
}

/**
 * The chat's ordered viewer queue. `null` means no provider above (a viewer
 * on another surface), where horizontal navigation is simply disabled.
 *
 * The context value is a stable store and the chat updates `current` in place:
 * a new message must not re-render every mounted MediaView cell in FlashList.
 * The viewer reads the latest queue when it opens or changes item.
 */
const MediaViewerQueueContext = createContext<MediaViewerQueueStore | null>(
  null,
);

export function MediaViewerQueueProvider({
  items,
  children,
}: {
  items: readonly ViewerMediaItem[];
  children: ReactNode;
}) {
  const store = useRef<MediaViewerQueueStore>({ current: items });
  store.current.current = items;
  return (
    <MediaViewerQueueContext.Provider value={store.current}>
      {children}
    </MediaViewerQueueContext.Provider>
  );
}

export function useMediaViewerQueue(): readonly ViewerMediaItem[] | null {
  return useContext(MediaViewerQueueContext)?.current ?? null;
}
