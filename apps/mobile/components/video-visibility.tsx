import { createContext, useContext, type ReactNode } from "react";

/**
 * Which message ids the virtualised chat list currently considers on screen.
 *
 * The list recycles rows and keeps a draw window mounted above and below the
 * viewport, so a player cannot rely on unmount alone to stop when the reader
 * scrolls past it. `null` means "no provider above" (a non-list surface), which
 * treats every clip as visible.
 */
const VideoVisibilityContext = createContext<ReadonlySet<string> | null>(null);

export function VideoVisibilityProvider({
  visibleIds,
  children,
}: {
  visibleIds: ReadonlySet<string>;
  children: ReactNode;
}) {
  return (
    <VideoVisibilityContext.Provider value={visibleIds}>
      {children}
    </VideoVisibilityContext.Provider>
  );
}

export function useVideoInViewport(id: string): boolean {
  const visibleIds = useContext(VideoVisibilityContext);
  return visibleIds === null || visibleIds.has(id);
}
