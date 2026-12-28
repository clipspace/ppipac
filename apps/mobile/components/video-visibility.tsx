import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

/**
 * Which message ids the virtualised chat list currently considers on screen.
 *
 * The list recycles rows and keeps a draw window mounted above and below the
 * viewport, so a player cannot rely on unmount alone to stop when the reader
 * scrolls past it. `null` means "no provider above" (a non-list surface), which
 * treats every clip as visible.
 *
 * The context carries a stable store instead of the Set itself: every cell
 * subscribes through `useSyncExternalStore` with a boolean snapshot for its
 * own id. A scroll that changes which rows are visible then re-renders only
 * the rows whose visibility actually flipped, not every mounted photo tile.
 */
interface VideoVisibilityStore {
  has(id: string): boolean;
  subscribe(listener: () => void): () => void;
  update(next: ReadonlySet<string>): void;
}

const VideoVisibilityContext = createContext<VideoVisibilityStore | null>(null);

function sameIds(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const id of right) {
    if (!left.has(id)) return false;
  }
  return true;
}

function createVideoVisibilityStore(
  initial: ReadonlySet<string>,
): VideoVisibilityStore {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    has(id) {
      return current.has(id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(next) {
      if (sameIds(current, next)) return;
      current = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

export function VideoVisibilityProvider({
  visibleIds,
  children,
}: {
  visibleIds: ReadonlySet<string>;
  children: ReactNode;
}) {
  const storeRef = useRef<VideoVisibilityStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createVideoVisibilityStore(visibleIds);
  }
  const store = storeRef.current;
  useLayoutEffect(() => {
    store.update(visibleIds);
  }, [store, visibleIds]);
  return (
    <VideoVisibilityContext.Provider value={store}>
      {children}
    </VideoVisibilityContext.Provider>
  );
}

export function useVideoInViewport(id: string): boolean {
  const store = useContext(VideoVisibilityContext);
  const subscribe = useCallback(
    (listener: () => void) => (store ? store.subscribe(listener) : () => {}),
    [store],
  );
  const getSnapshot = useCallback(
    () => (store ? store.has(id) : true),
    [id, store],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
