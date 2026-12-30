/**
 * Query cache with offline persistence.
 *
 * The cache is hydrated before the workspace renders, so a cold launch paints
 * the last conversation list immediately and then revalidates in the
 * background. Writes are debounced; nothing is polled.
 */

import { useSyncExternalStore } from "react";
import {
  QueryClient,
  dehydrate,
  hydrate,
  type DehydratedState,
  type QueryKey,
} from "@tanstack/react-query";
import { isApiError } from "@ppipac/client-core";

import { trimPersistedRawMetadata } from "./cache-sanitize";
import { CachePersistScheduler } from "./cache-persist";
import { kvStore } from "./settings";

const CACHE_KEY = "ppipac.queryCache.v1";
const CACHE_VERSION = 1;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Top-level query keys whose successful data is worth keeping between launches. */
const PERSISTED_KEYS = new Set([
  "chats",
  "chat",
  "messages",
  "whatsapp",
  "accounts",
  "sources",
  "preferences",
]);

export const queryKeys = {
  chats: ["chats"] as const,
  chat: (id: string) => ["chat", id] as const,
  messages: (chatId: string) => ["messages", chatId] as const,
  bootstrap: ["bootstrap"] as const,
  whatsapp: ["whatsapp"] as const,
  contacts: ["contacts"] as const,
  accounts: ["accounts"] as const,
  sources: ["sources"] as const,
  scheduled: ["scheduled"] as const,
  reminders: ["reminders"] as const,
  preferences: ["preferences"] as const,
  /** Prefix for every Media tab page/filter of one chat. */
  chatMedia: (chatId: string) => ["chat-media", chatId] as const,
};

/**
 * Mark the Media tab stale after a send or a new/deleted message. Active tabs
 * refetch immediately; closed tabs refetch on their next mount instead of
 * serving the old 60-second snapshot.
 */
export function invalidateChatMedia(chatId?: string): void {
  void queryClient.invalidateQueries({
    queryKey: chatId ? queryKeys.chatMedia(chatId) : ["chat-media"],
  });
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 7 * 24 * 60 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: (attempt, error) => {
        if (isApiError(error)) {
          // Auth, lock, gone and validation errors never become success.
          if (error.status === 401 || error.status === 423 || error.status === 410) {
            return false;
          }
          if (error.status === 0 || error.status >= 500) return attempt < 2;
          return false;
        }
        return attempt < 1;
      },
    },
    mutations: { retry: 0 },
  },
});

interface PersistedCache {
  version: number;
  savedAt: number;
  state: DehydratedState;
}

function shouldKeepQuery(queryKey: readonly unknown[]): boolean {
  return PERSISTED_KEYS.has(String(queryKey[0] ?? ""));
}

/** Load and hydrate the previous cache. Safe to call once at boot. */
export async function hydrateQueryCache(): Promise<void> {
  try {
    const raw = await kvStore.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<PersistedCache>;
    if (parsed.version !== CACHE_VERSION || !parsed.state) {
      await kvStore.removeItem(CACHE_KEY);
      return;
    }
    if (typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > MAX_AGE_MS) {
      await kvStore.removeItem(CACHE_KEY);
      return;
    }
    const state: DehydratedState = {
      ...parsed.state,
      queries: (parsed.state.queries ?? [])
        .filter((query) => shouldKeepQuery(query.queryKey))
        .map((query) => ({
          ...query,
          state: {
            ...query.state,
            data: trimPersistedRawMetadata(query.state.data),
          },
        })),
    };
    hydrate(queryClient, state);
  } catch {
    // A corrupt cache is disposable; the network is the source of truth.
    try {
      await kvStore.removeItem(CACHE_KEY);
    } catch {
      // Ignore.
    }
  }
}

export async function persistQueryCache(): Promise<void> {
  try {
    const state = dehydrate(queryClient, {
      shouldDehydrateQuery: (query) =>
        query.state.status === "success" && shouldKeepQuery(query.queryKey),
      shouldDehydrateMutation: () => false,
    });
    if (state.queries.length === 0) {
      await kvStore.removeItem(CACHE_KEY);
      return;
    }
    const payload: PersistedCache = {
      version: CACHE_VERSION,
      savedAt: Date.now(),
      state,
    };
    await kvStore.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Persistence is an optimisation, never a user-visible failure.
  }
}

/** Trailing write with a 5s max wait so bursts never starve persistence. */
const cacheSave = new CachePersistScheduler(() => {
  void persistQueryCache();
}, { delayMs: 1_000, maxWaitMs: 5_000 });

export function scheduleQueryCacheSave(delayMs = 1_000): void {
  cacheSave.schedule(delayMs);
}

/**
 * Persist pending cache changes immediately (app background/inactive).
 * A no-op when nothing changed since the last write.
 */
export function flushQueryCacheSave(): void {
  cacheSave.flush();
}

/**
 * Cancel the debounced write and persist the current cache now, awaited by
 * notification seeding (including a headless task that must finish its write
 * before the process can be torn down).
 */
export async function persistQueryCacheNow(): Promise<void> {
  cacheSave.cancel();
  await persistQueryCache();
}

/** Remove plaintext message bodies and media refs (used when the vault locks). */
export function purgeMessageCache(): void {
  queryClient.removeQueries({ queryKey: ["messages"] });
  scheduleQueryCacheSave(0);
}

export function clearQueryCache(): void {
  queryClient.clear();
  cacheSave.cancel();
  void kvStore.removeItem(CACHE_KEY);
}

/**
 * Forget everything while screens stay open, after the account's data was
 * replaced. Their observers move to fresh queries and load again; `clear`
 * alone would leave them on the old data until the next visit.
 */
export function restartQueryCache(): void {
  const observers = queryClient
    .getQueryCache()
    .getAll()
    .flatMap((query) => query.observers);
  clearQueryCache();
  for (const observer of observers) observer.setOptions(observer.options);
}

export function subscribeToQueryChanges(): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    // Observer churn (mounts, focus, invalidation) is not persisted data.
    if (event.type !== "updated" && event.type !== "removed") return;
    if (!shouldKeepQuery(event.query.queryKey)) return;
    if (event.type === "updated") {
      const action = event.action.type;
      if (
        action !== "setState" &&
        action !== "success" &&
        action !== "error" &&
        action !== "failed"
      ) {
        return;
      }
    }
    scheduleQueryCacheSave();
  });
}

const subscribeToCache = (onChange: () => void) =>
  queryClient.getQueryCache().subscribe(onChange);

/** Read cached data without triggering a fetch. Sets are announced to React. */
export function useCachedData<T>(key: QueryKey): T | undefined {
  return useSyncExternalStore(
    subscribeToCache,
    () => queryClient.getQueryData<T>(key),
    () => queryClient.getQueryData<T>(key),
  );
}
