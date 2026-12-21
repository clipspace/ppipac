/**
 * Persistent, reactive custom emoji palette store.
 *
 * One kv record (`ppipac.customEmojiPalette.v1`) holds the local palette; the
 * server preference `messaging.custom_emoji_palette` mirrors the same compact
 * JSON string so the palette follows the account across devices. The local
 * record stays the source of truth for the UI: server failures are ignored and
 * the next toggle, save or app launch retries the push. A fresh install with
 * no local palette adopts a valid palette from the server.
 */

import { useSyncExternalStore } from "react";

import { kvStore } from "./settings";
import {
  EMPTY_CUSTOM_EMOJI_PALETTE,
  hasCustomEmojiPalette,
  normalizeCustomEmojiPalette,
  parseCustomEmojiPalette,
  serializeCustomEmojiPalette,
  type CustomEmojiPalette,
} from "./custom-emoji-palette";

/** Stable kv key; the record is the same shape as the wire palette. */
export const CUSTOM_EMOJI_PALETTE_STORE_KEY = "ppipac.customEmojiPalette.v1";

let state: CustomEmojiPalette = EMPTY_CUSTOM_EMOJI_PALETTE;
let loaded = false;
let loading: Promise<void> | null = null;
let reconciling: Promise<void> | null = null;
/** Bumped by every local write so a late server fetch cannot clobber it. */
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function currentState(): CustomEmojiPalette {
  return state;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function samePalette(a: CustomEmojiPalette, b: CustomEmojiPalette): boolean {
  return (
    a.enabled === b.enabled &&
    sameList(a.quick, b.quick) &&
    sameList(a.emojis, b.emojis)
  );
}

/**
 * Serialize server PATCHes so a reconcile push and a local save/delete cannot
 * race: whichever action was issued later always reaches the server last.
 */
let pushChain: Promise<void> = Promise.resolve();

async function doPushPreference(wire: string): Promise<void> {
  try {
    const [{ api }, { queryClient, queryKeys }] = await Promise.all([
      import("./api"),
      import("./query"),
    ]);
    const preferences = await api.updatePreferences({
      "messaging.custom_emoji_palette": wire,
    });
    queryClient.setQueryData(queryKeys.preferences, preferences);
  } catch {
    // No session, no network or an older server: local palette still applies.
  }
}

/**
 * Push the palette to the account preference and seed the query cache. The
 * local record stays the source for the UI; offline/signed-out/older-server
 * failures are ignored and the next action or launch retries.
 */
function pushPreference(palette: CustomEmojiPalette): Promise<void> {
  const wire = serializeCustomEmojiPalette(palette);
  const run = pushChain.then(() => doPushPreference(wire));
  pushChain = run.catch(() => {});
  return run;
}

/**
 * Merge the server preference with the local record once on launch.
 *
 * - Local non-empty wins and is pushed when the server differs.
 * - Local absent adopts a valid non-empty server palette.
 * - An explicit empty local record (after Delete, even if its server push
 *   failed offline) wins over a stale server copy and clears it.
 * - A corrupt non-empty server value is normalized back to `""`.
 * Any local write during the fetch bumps `version`; the stale reply is then
 * ignored so it cannot resurrect a cleared palette.
 */
async function reconcileWithServer(
  startVersion: number,
  hadLocalRecord: boolean,
): Promise<void> {
  try {
    const [{ api }, { queryClient, queryKeys }] = await Promise.all([
      import("./api"),
      import("./query"),
    ]);
    const preferences = await api.getPreferences();
    if (version !== startVersion) return;
    queryClient.setQueryData(queryKeys.preferences, preferences);
    const rawServer = preferences?.["messaging.custom_emoji_palette"];
    const serverWire = typeof rawServer === "string" ? rawServer : "";
    const server = parseCustomEmojiPalette(serverWire);
    const local = state;

    if (hasCustomEmojiPalette(local)) {
      if (!samePalette(local, server)) await pushPreference(local);
      return;
    }

    if (hasCustomEmojiPalette(server)) {
      if (hadLocalRecord) {
        // The user deleted the palette (maybe offline); do not resurrect it.
        await pushPreference(EMPTY_CUSTOM_EMOJI_PALETTE);
        return;
      }
      version += 1;
      state = server;
      notify();
      try {
        await kvStore.setItem(
          CUSTOM_EMOJI_PALETTE_STORE_KEY,
          JSON.stringify(server),
        );
      } catch {
        // In-memory still applies for this run; the next launch re-reads.
      }
      return;
    }

    // The server holds a non-empty value that normalized to nothing (corrupt
    // JSON or only unknown emoji): reset it to the contract default.
    if (typeof rawServer === "string" && rawServer !== "") {
      await pushPreference(EMPTY_CUSTOM_EMOJI_PALETTE);
    }
  } catch {
    // No session, no network or an older server: local palette still applies.
  }
}

/** Read the kv record once; the server merge runs right after in the background. */
function startLoad(): Promise<void> {
  if (loaded) return loading ?? Promise.resolve();
  loading ??= (async () => {
    let hadLocalRecord = false;
    try {
      const raw = await kvStore.getItem(CUSTOM_EMOJI_PALETTE_STORE_KEY);
      if (raw !== null && raw !== undefined) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            hadLocalRecord = true;
            state = normalizeCustomEmojiPalette(parsed);
          } else {
            state = EMPTY_CUSTOM_EMOJI_PALETTE;
          }
        } catch {
          state = EMPTY_CUSTOM_EMOJI_PALETTE;
        }
      } else {
        state = EMPTY_CUSTOM_EMOJI_PALETTE;
      }
    } catch {
      state = EMPTY_CUSTOM_EMOJI_PALETTE;
    }
    loaded = true;
    notify();
    const startVersion = version;
    reconciling = reconcileWithServer(startVersion, hadLocalRecord);
  })();
  return loading;
}

/** Begin reading the stored palette without awaiting; safe to call twice. */
export function ensureCustomEmojiPaletteLoaded(): Promise<void> {
  return (async () => {
    await startLoad();
    if (reconciling) await reconciling;
  })();
}

function subscribe(listener: () => void): () => void {
  void startLoad();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current palette (empty until the kv read finishes). */
export function getCustomEmojiPalette(): CustomEmojiPalette {
  return state;
}

/** The live palette, reactive to Settings/editor saves and server adoption. */
export function useCustomEmojiPalette(): CustomEmojiPalette {
  return useSyncExternalStore(subscribe, currentState, currentState);
}

async function persist(next: CustomEmojiPalette): Promise<void> {
  version += 1;
  state = next;
  loaded = true;
  notify();
  try {
    await kvStore.setItem(
      CUSTOM_EMOJI_PALETTE_STORE_KEY,
      JSON.stringify(next),
    );
  } catch {
    // In-memory still applies for this run; the next launch falls back.
  }
  await pushPreference(next);
}

/** Save the editor's palette (normalized) locally and push it to the server. */
export async function saveCustomEmojiPalette(
  palette: CustomEmojiPalette,
): Promise<void> {
  await startLoad();
  await persist(normalizeCustomEmojiPalette(palette));
}

/** Settings switch: enable/disable the saved palette without deleting it. */
export async function setCustomEmojiPaletteEnabled(
  enabled: boolean,
): Promise<void> {
  await startLoad();
  const current = state;
  const next = normalizeCustomEmojiPalette({
    enabled,
    quick: current.quick,
    emojis: current.emojis,
  });
  if (samePalette(next, current)) return;
  await persist(next);
}

/** Delete the custom palette locally and reset the server preference to "". */
export async function clearCustomEmojiPalette(): Promise<void> {
  await startLoad();
  await persist(EMPTY_CUSTOM_EMOJI_PALETTE);
}

void startLoad();
