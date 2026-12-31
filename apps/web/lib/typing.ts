import type { TranslationKey, TranslationParams } from "@/lib/i18n";

/** How long one typing signal stays visible without a refresh. */
export const TYPING_TTL_MS = 5000;

export interface TypingEntry {
  /** Client receive time used for per-user expiry. */
  at: number;
  name?: string | null;
}

export type TypingState = Readonly<Record<string, TypingEntry>>;

export interface TypingUser {
  id: string;
  name?: string | null;
}

export interface TypingLabel {
  key: TranslationKey;
  params?: TranslationParams;
}

export interface TypingEventInput {
  user_id?: string | null;
  is_typing: boolean;
}

export interface TypingEventOptions {
  selfId?: string | null;
  now?: number;
  name?: string | null;
}

/**
 * Adds, refreshes or removes one participant from the typing map. The signed-in
 * user is ignored so their own broadcast can never render a bubble. A stop
 * event removes the entry; a start event refreshes expiry and keeps any name
 * that was already resolved.
 */
export function applyTypingEvent(
  state: TypingState,
  event: TypingEventInput,
  options: TypingEventOptions = {},
): TypingState {
  const id = event.user_id?.trim();
  if (!id) return state;
  if (options.selfId && id === options.selfId) return state;

  if (!event.is_typing) {
    if (!(id in state)) return state;
    const next: Record<string, TypingEntry> = { ...state };
    delete next[id];
    return next;
  }

  const now = options.now ?? Date.now();
  const existing = state[id];
  const name = options.name?.trim() || existing?.name?.trim() || null;
  const entry: TypingEntry = name ? { at: now, name } : { at: now };
  return { ...state, [id]: entry };
}

/** Drops every expired user, preserving the object when nothing changed. */
export function pruneTyping(
  state: TypingState,
  now: number = Date.now(),
  ttlMs: number = TYPING_TTL_MS,
): TypingState {
  let changed = false;
  const next: Record<string, TypingEntry> = {};
  for (const [id, entry] of Object.entries(state)) {
    if (entry && now - entry.at < ttlMs) {
      next[id] = entry;
    } else {
      changed = true;
    }
  }
  return changed ? next : state;
}

/** Active typing users in stable oldest-first order for labels and avatars. */
export function typingUsersList(
  state: TypingState,
  now: number = Date.now(),
  ttlMs: number = TYPING_TTL_MS,
): TypingUser[] {
  return Object.entries(state)
    .filter(([, entry]) => entry && now - entry.at < ttlMs)
    .sort((left, right) => left[1].at - right[1].at || left[0].localeCompare(right[0]))
    .map(([id, entry]) => ({
      id,
      name: entry.name?.trim() || null,
    }));
}

/**
 * WhatsApp-style label: one name uses "X is typing…", two named people use
 * "X and Y are typing…", and three or more collapse to a count. Missing names
 * fall back to the generic typing copy.
 */
export function typingLabel(users: readonly TypingUser[]): TypingLabel | null {
  if (users.length === 0) return null;
  const names = users.map((user) => user.name?.trim() ?? "");

  if (users.length === 1) {
    const name = names[0];
    return name
      ? { key: "chat.typingOne", params: { name } }
      : { key: "chat.typing" };
  }

  if (users.length === 2) {
    const first = names[0];
    const second = names[1];
    if (first && second) {
      return { key: "chat.typingTwo", params: { first, second } };
    }
    return { key: "chat.typingMany", params: { count: 2 } };
  }

  return { key: "chat.typingMany", params: { count: users.length } };
}
