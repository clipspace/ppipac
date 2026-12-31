/**
 * Ephemeral typing state, kept free of React Native imports so the reducer can
 * be unit-tested in the node test environment.
 *
 * Shape: `chat_id -> user_id -> { user_id, at }`. A group can have several
 * people typing at once, and two chats can independently have the same person
 * (or different people) typing. Entries expire after `TYPING_TTL_MS`; the
 * selector additionally ignores anything older than `TYPING_VISIBLE_MS`, which
 * matches the old 5s timer + 6s render guard.
 */

export interface TypingEntry {
  user_id: string;
  at: number;
}

export type TypingStateMap = Record<string, Record<string, TypingEntry>>;

/** How long an implicit typing:true event stays alive without a refresh. */
export const TYPING_TTL_MS = 5_000;

/** Render-side guard; a stale entry never flashes even before its timer fires. */
export const TYPING_VISIBLE_MS = 6_000;

export interface TypingEventInput {
  chat_id?: string | null;
  user_id?: string | null;
  is_typing?: boolean | null;
}

export interface TypingEventOptions {
  /** The signed-in user's id; echoes of our own typing are never shown. */
  selfUserId?: string | null;
  now: number;
}

/** Empty state reference for callers that want to avoid allocations. */
export const EMPTY_TYPING_STATE: TypingStateMap = {};

/** Mark `userId` as typing in `chatId` at `at`, preserving other typers. */
export function startTyping(
  state: TypingStateMap,
  chatId: string,
  userId: string,
  at: number,
): TypingStateMap {
  if (!chatId || !userId) return state;
  const chat = state[chatId];
  const existing = chat?.[userId];
  if (existing && existing.at === at) return state;
  return {
    ...state,
    [chatId]: {
      ...(chat ?? {}),
      [userId]: { user_id: userId, at },
    },
  };
}

/** Remove one typer; drops the chat bucket once it becomes empty. */
export function stopTyping(
  state: TypingStateMap,
  chatId: string,
  userId: string,
): TypingStateMap {
  const chat = state[chatId];
  if (!chat || !(userId in chat)) return state;
  const nextChat = { ...chat };
  delete nextChat[userId];
  if (Object.keys(nextChat).length === 0) {
    const next = { ...state };
    delete next[chatId];
    return next;
  }
  return { ...state, [chatId]: nextChat };
}

/** Drop every typer in one chat (send, leave, chat deleted). */
export function clearChatTyping(
  state: TypingStateMap,
  chatId: string,
): TypingStateMap {
  if (!(chatId in state)) return state;
  const next = { ...state };
  delete next[chatId];
  return next;
}

/** Drop every typer in every chat (vault lock, sign-out). */
export function clearAllTyping(state: TypingStateMap): TypingStateMap {
  return Object.keys(state).length === 0 ? state : {};
}

/**
 * Typing entries currently visible for a chat, oldest first so the label
 * ("first and second are typing…") matches the order people started typing.
 */
export function activeTypingUsers(
  state: TypingStateMap,
  chatId: string,
  now: number,
  visibleMs: number = TYPING_VISIBLE_MS,
): TypingEntry[] {
  const chat = state[chatId];
  if (!chat) return [];
  const window = Number.isFinite(visibleMs)
    ? Math.max(0, visibleMs)
    : TYPING_VISIBLE_MS;
  const entries = Object.values(chat).filter(
    (entry) =>
      Number.isFinite(entry.at) &&
      Number.isFinite(now) &&
      now - entry.at < window,
  );
  entries.sort((left, right) => {
    if (left.at !== right.at) return left.at - right.at;
    return left.user_id.localeCompare(right.user_id);
  });
  return entries;
}

/** True when at least one non-expired person is typing in the chat. */
export function hasTypingUsers(
  state: TypingStateMap,
  chatId: string,
  now: number,
  visibleMs: number = TYPING_VISIBLE_MS,
): boolean {
  return activeTypingUsers(state, chatId, now, visibleMs).length > 0;
}

/** Remove entries that are past the visible window; returns the same map if none. */
export function pruneExpiredTyping(
  state: TypingStateMap,
  now: number,
  visibleMs: number = TYPING_VISIBLE_MS,
): TypingStateMap {
  const window = Number.isFinite(visibleMs)
    ? Math.max(0, visibleMs)
    : TYPING_VISIBLE_MS;
  let changed = false;
  const next: TypingStateMap = {};
  for (const [chatId, chat] of Object.entries(state)) {
    const kept: Record<string, TypingEntry> = {};
    for (const [userId, entry] of Object.entries(chat)) {
      if (
        Number.isFinite(entry.at) &&
        Number.isFinite(now) &&
        now - entry.at < window
      ) {
        kept[userId] = entry;
      } else {
        changed = true;
      }
    }
    if (Object.keys(kept).length > 0) next[chatId] = kept;
    else if (Object.keys(chat).length === 0) changed = true;
  }
  return changed ? next : state;
}

/**
 * The single gateway for a websocket typing event: validates the ids, filters
 * our own user, then starts or stops that one person's timer state.
 */
export function applyTypingEvent(
  state: TypingStateMap,
  event: TypingEventInput | null | undefined,
  options: TypingEventOptions,
): TypingStateMap {
  const chatId =
    typeof event?.chat_id === "string" ? event.chat_id.trim() : "";
  const userId =
    typeof event?.user_id === "string" ? event.user_id.trim() : "";
  if (!chatId || !userId) return state;
  const selfId = options.selfUserId?.trim() ?? "";
  if (selfId && userId === selfId) return state;
  if (event?.is_typing) {
    return startTyping(state, chatId, userId, options.now);
  }
  return stopTyping(state, chatId, userId);
}
