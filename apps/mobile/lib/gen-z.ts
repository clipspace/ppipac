/**
 * Persistent, reactive Gen Z mode store.
 *
 * One kv record (`ppipac.genZMode.v1`) holds `enabled` and `asked`, so a
 * first-login answer is one atomic write. Components subscribe through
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
  type GenZModeState,
} from "./gen-z-mode";

let state: GenZModeState | null = null;
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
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

async function persist(next: GenZModeState): Promise<void> {
  state = next;
  notify();
  try {
    await kvStore.setItem(GEN_Z_STORE_KEY, JSON.stringify(next));
  } catch {
    // In-memory still applies for this run; the next launch falls back.
  }
}

/** Settings switch. Keeps `asked` so a toggle never re-arms the prompt. */
export async function setGenZMode(enabled: boolean): Promise<void> {
  await load();
  const next = setGenZEnabled(currentState(), enabled);
  if (next === currentState()) return;
  await persist(next);
}

/** First-login prompt Yes/No. Dismisses permanently either way. */
export async function answerGenZPrompt(enable: boolean): Promise<void> {
  await load();
  await persist(answerGenZ(currentState(), enable));
}
