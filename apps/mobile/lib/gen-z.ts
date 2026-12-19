/**
 * Persistent, reactive Gen Z mode store.
 *
 * One kv record (`ppipac.genZMode.v1`) holds `enabled`, `asked` and
 * `singleEmojiMemes`, so a first-login answer is one atomic write. Components subscribe through
 * `useSyncExternalStore`, which makes the Settings switch repaint the
 * reaction picker without a bundle reload.
 */

import { useSyncExternalStore } from "react";

import { kvStore } from "./settings";
import {
  answerGenZ,
  DEFAULT_GEN_Z_STATE,
  GEN_Z_STORE_KEY,
  parseGenZState,
  setGenZEnabled,
  setGenZSingleEmojiMemes,
  singleEmojiMemesActive,
  type GenZModeState,
} from "./gen-z-mode";

let state: GenZModeState | null = null;
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Push the mode to the account preference so the clip pal worker (which
 * cannot see AsyncStorage) knows which voice to use. The local record stays
 * the source for the UI; offline or signed-out failures are ignored and the
 * next toggle or app launch retries.
 */
async function syncPreference(enabled: boolean): Promise<void> {
  try {
    const [{ api }, { queryClient, queryKeys }] = await Promise.all([
      import("./api"),
      import("./query"),
    ]);
    const preferences = await api.updatePreferences({
      "messaging.gen_z_mode": enabled,
    });
    queryClient.setQueryData(queryKeys.preferences, preferences);
  } catch {
    // No session or no network: local mode still applies.
  }
}

async function load(): Promise<void> {
  if (loaded) return;
  loading ??= (async () => {
    try {
      const raw = await kvStore.getItem(GEN_Z_STORE_KEY);
      state = parseGenZState(raw ? (JSON.parse(raw) as unknown) : null);
    } catch {
      state = { ...DEFAULT_GEN_Z_STATE };
    }
    loaded = true;
    notify();
    // Existing installs toggled the mode before it was synced; push it once.
    if (state.enabled && state.asked) void syncPreference(true);
  })();
  await loading;
}

/** Begin reading the stored record without awaiting; safe to call twice. */
export function ensureGenZLoaded(): Promise<void> {
  return load();
}

function subscribe(listener: () => void): () => void {
  void load();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function currentState(): GenZModeState {
  return state ?? DEFAULT_GEN_Z_STATE;
}

/** The live record plus whether the disk read has finished (no prompt flash). */
export function useGenZState(): { state: GenZModeState; loaded: boolean } {
  const snapshot = useSyncExternalStore(subscribe, currentState, currentState);
  // `loaded` is module state read after the snapshot; the notify on load
  // re-renders every subscriber.
  return { state: snapshot, loaded };
}

/** Whether Gen Z mode is on right now, reactive to Settings. */
export function useGenZMode(): boolean {
  return useGenZState().state.enabled;
}

/** Whether a single emoji should render as a Gen Z meme sticker right now. */
export function useGenZSingleEmojiMemes(): boolean {
  return singleEmojiMemesActive(useGenZState().state);
}

async function persist(next: GenZModeState, sync = true): Promise<void> {
  state = next;
  notify();
  try {
    await kvStore.setItem(GEN_Z_STORE_KEY, JSON.stringify(next));
  } catch {
    // In-memory still applies for this run; the next launch falls back.
  }
  if (sync) await syncPreference(next.enabled);
}

/** Settings switch. Keeps `asked` so a toggle never re-arms the prompt. */
export async function setGenZMode(enabled: boolean): Promise<void> {
  await load();
  const next = setGenZEnabled(currentState(), enabled);
  if (next === currentState()) return;
  await persist(next);
}

/** Settings switch under the emoji row; device-local, no server sync. */
export async function setGenZEmojiMemes(enabled: boolean): Promise<void> {
  await load();
  const next = setGenZSingleEmojiMemes(currentState(), enabled);
  if (next === currentState()) return;
  await persist(next, false);
}

/** First-login prompt Yes/No. Dismisses permanently either way. */
export async function answerGenZPrompt(enable: boolean): Promise<void> {
  await load();
  await persist(answerGenZ(currentState(), enable));
}
