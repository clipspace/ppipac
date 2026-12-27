/**
 * Persistent, reactive custom emoji palette store.
 *
 * One kv record (`ppipac.customEmojiPalette.v1`) holds the device-local
 * palette; the server preference `messaging.custom_emoji_palette` mirrors the
 * same compact JSON string so the palette follows the account across devices.
 *
 * Merge policy (deliberately simple, documented so it is not mistaken for a
 * sync engine): the local record is authoritative on this device. A non-empty
 * local palette always wins and is pushed over the server — there is no
 * cross-device edit merge. A missing/corrupt local record adopts a valid
 * server palette. An explicit Delete writes a tombstone locally, pushes `""`,
 * and removes the tombstone once the server confirms (or already is `""`);
 * if the push fails offline the tombstone stays and retries next launch.
 * Logout/account switch resets the device-local copy without touching the
 * server, so the next account reconciles from its own preference. Server
 * failures are ignored and the next toggle, save or app launch retries.
 */

import { useSyncExternalStore } from "react";

import { kvStore } from "./settings";
import {
  CUSTOM_EMOJI_PALETTE_TOMBSTONE,
  EMPTY_CUSTOM_EMOJI_PALETTE,
  hasCustomEmojiPalette,
  isCustomEmojiPaletteTombstone,
  normalizeCustomEmojiPalette,
  parseCustomEmojiPalette,
  serializeCustomEmojiPalette,
  type CustomEmojiPalette,
} from "./custom-emoji-palette";

/** Stable kv key; the record is a palette JSON object or the delete tombstone. */
export const CUSTOM_EMOJI_PALETTE_STORE_KEY = "ppipac.customEmojiPalette.v1";

type LocalRecord =
  | { kind: "absent" }
  | { kind: "tombstone" }
  | { kind: "palette"; palette: CustomEmojiPalette };

let state: CustomEmojiPalette = EMPTY_CUSTOM_EMOJI_PALETTE;
let loaded = false;
let loading: Promise<void> | null = null;
let reconciling: Promise<void> | null = null;
/** Bumped by every local write so a late server fetch cannot clobber it. */
let version = 0;
/** Bumped on logout/account switch to cancel in-flight work for the old account. */
let accountEpoch = 0;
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
 * Serialize kv reads/writes/removes so a reset removal always lands after an
 * earlier write and before the next account's read/write.
 */
let kvChain: Promise<unknown> = Promise.resolve();

function queueKv<T>(task: () => Promise<T>): Promise<T> {
  const run = kvChain.then(task, task);
  kvChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function readKv(): Promise<string | null> {
  return queueKv(async () => {
    try {
      return await kvStore.getItem(CUSTOM_EMOJI_PALETTE_STORE_KEY);
    } catch {
      return null;
    }
  });
}

function writeKv(value: string): Promise<void> {
  return queueKv(async () => {
    try {
      await kvStore.setItem(CUSTOM_EMOJI_PALETTE_STORE_KEY, value);
    } catch {
      // In-memory still applies for this run; the next launch falls back.
    }
  });
}

function removeKv(): Promise<void> {
  return queueKv(async () => {
    try {
      await kvStore.removeItem(CUSTOM_EMOJI_PALETTE_STORE_KEY);
    } catch {
      // A stale tombstone is harmless if it cannot be removed now.
    }
  });
}

function parseLocalRecord(raw: string | null): LocalRecord {
  if (raw === null || raw === undefined) return { kind: "absent" };
  if (isCustomEmojiPaletteTombstone(raw)) return { kind: "tombstone" };
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    return { kind: "absent" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { kind: "absent" };
  }
  const palette = normalizeCustomEmojiPalette(value);
  // An empty object or only unknown emoji is corrupt/legacy, not an explicit
  // delete (that uses the tombstone marker above).
  if (!hasCustomEmojiPalette(palette)) return { kind: "absent" };
  return { kind: "palette", palette };
}

/**
 * Serialize server PATCHes so a reconcile push and a local save/delete cannot
 * race: whichever action was issued later always reaches the server last.
 */
let pushChain: Promise<void> = Promise.resolve();

async function doPushPreference(
  wire: string,
  epoch: number,
): Promise<boolean> {
  try {
    const [{ api }, { queryClient, queryKeys }] = await Promise.all([
      import("./api"),
      import("./query"),
    ]);
    if (epoch !== accountEpoch) return false;
    const preferences = await api.updatePreferences({
      "messaging.custom_emoji_palette": wire,
    });
    if (epoch !== accountEpoch) return false;
    queryClient.setQueryData(queryKeys.preferences, preferences);
    return true;
  } catch {
    // No session, no network or an older server: local palette still applies.
    return false;
  }
}

/**
 * Push the palette to the account preference and seed the query cache. Returns
 * true only when the PATCH succeeded for the current account session.
 */
function pushPreference(palette: CustomEmojiPalette): Promise<boolean> {
  const epoch = accountEpoch;
  const wire = serializeCustomEmojiPalette(palette);
  const run = pushChain.then(() => doPushPreference(wire, epoch));
  pushChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function canMutate(epoch: number, startVersion: number): boolean {
  return epoch === accountEpoch && version === startVersion;
}

/**
 * Merge the server preference with the local record once on launch.
 *
 * - Local non-empty wins and is pushed when the server differs (no merge).
 * - A local delete tombstone clears a non-empty server palette and is removed
 *   from kv once the server is confirmed empty; if the server is already `""`
 *   the tombstone is removed immediately.
 * - A missing/corrupt/empty-without-marker local record adopts a valid
 *   non-empty server palette.
 * - A corrupt non-empty server value is normalized back to `""`.
 * Any local write or account reset during the fetch bumps `version`/epoch; the
 * stale reply is then ignored.
 */
async function reconcileWithServer(
  startVersion: number,
  startEpoch: number,
  localRecord: LocalRecord,
): Promise<void> {
  try {
    const [{ api }, { queryClient, queryKeys }] = await Promise.all([
      import("./api"),
      import("./query"),
    ]);
    if (!canMutate(startEpoch, startVersion)) return;
    const preferences = await api.getPreferences();
    if (!canMutate(startEpoch, startVersion)) return;
    queryClient.setQueryData(queryKeys.preferences, preferences);
    const rawServer = preferences?.["messaging.custom_emoji_palette"];
    const serverWire = typeof rawServer === "string" ? rawServer : "";
    const server = parseCustomEmojiPalette(serverWire);
    const local = state;

    if (hasCustomEmojiPalette(local)) {
      if (!samePalette(local, server)) await pushPreference(local);
      return;
    }

    if (localRecord.kind === "tombstone") {
      if (hasCustomEmojiPalette(server) || serverWire !== "") {
        const pushed = await pushPreference(EMPTY_CUSTOM_EMOJI_PALETTE);
        if (pushed && canMutate(startEpoch, startVersion)) {
          await removeKv();
        }
      } else {
        await removeKv();
      }
      return;
    }

    if (hasCustomEmojiPalette(server)) {
      version += 1;
      state = server;
      notify();
      await writeKv(JSON.stringify(server));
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
    const epoch = accountEpoch;
    const startVersion = version;
    const raw = await readKv();
    if (epoch !== accountEpoch) return;
    const localRecord = parseLocalRecord(raw);
    state =
      localRecord.kind === "palette"
        ? localRecord.palette
        : EMPTY_CUSTOM_EMOJI_PALETTE;
    loaded = true;
    notify();
    reconciling = reconcileWithServer(startVersion, epoch, localRecord);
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

/** Serialize device-local mutations so rapid saves/toggles apply in order. */
let mutationChain: Promise<void> = Promise.resolve();

function enqueueMutation(task: () => Promise<void>): Promise<void> {
  const run = mutationChain.then(task, task);
  mutationChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function persist(
  next: CustomEmojiPalette,
  epoch: number,
): Promise<void> {
  version += 1;
  state = next;
  loaded = true;
  notify();
  await writeKv(JSON.stringify(next));
  if (epoch !== accountEpoch) return;
  await pushPreference(next);
}

async function persistClear(epoch: number): Promise<void> {
  version += 1;
  state = EMPTY_CUSTOM_EMOJI_PALETTE;
  loaded = true;
  notify();
  await writeKv(CUSTOM_EMOJI_PALETTE_TOMBSTONE);
  if (epoch !== accountEpoch) return;
  const pushed = await pushPreference(EMPTY_CUSTOM_EMOJI_PALETTE);
  // The tombstone is only needed while the server still holds the palette.
  if (pushed && epoch === accountEpoch) await removeKv();
}

/** Save the editor's palette (normalized) locally and push it to the server. */
export function saveCustomEmojiPalette(
  palette: CustomEmojiPalette,
): Promise<void> {
  const epoch = accountEpoch;
  const next = normalizeCustomEmojiPalette(palette);
  return enqueueMutation(async () => {
    await startLoad();
    if (epoch !== accountEpoch) return;
    if (!hasCustomEmojiPalette(next)) {
      await persistClear(epoch);
      return;
    }
    await persist(next, epoch);
  });
}

/** Settings switch: enable/disable the saved palette without deleting it. */
export function setCustomEmojiPaletteEnabled(
  enabled: boolean,
): Promise<void> {
  const epoch = accountEpoch;
  return enqueueMutation(async () => {
    await startLoad();
    if (epoch !== accountEpoch) return;
    const current = state;
    const next = normalizeCustomEmojiPalette({
      enabled,
      quick: current.quick,
      emojis: current.emojis,
    });
    if (samePalette(next, current)) return;
    if (!hasCustomEmojiPalette(next)) {
      await persistClear(epoch);
      return;
    }
    await persist(next, epoch);
  });
}

/** Delete the custom palette locally and reset the server preference to "". */
export function clearCustomEmojiPalette(): Promise<void> {
  const epoch = accountEpoch;
  return enqueueMutation(async () => {
    await startLoad();
    if (epoch !== accountEpoch) return;
    await persistClear(epoch);
  });
}

/**
 * Logout / account switch / server change: forget the device-local palette and
 * cancel in-flight loads, reconciles and queued pushes for the old account.
 * Never pushes `""`; the old account keeps its server preference, and the next
 * account starts from an absent local record and adopts its own server pref.
 */
export function resetCustomEmojiPaletteForAccountChange(): void {
  accountEpoch += 1;
  version += 1;
  state = EMPTY_CUSTOM_EMOJI_PALETTE;
  loaded = false;
  loading = null;
  reconciling = null;
  mutationChain = Promise.resolve();
  pushChain = Promise.resolve();
  notify();
  void removeKv();
}

void startLoad();
