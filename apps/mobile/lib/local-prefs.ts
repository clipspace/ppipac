/**
 * Device-local conversation preferences.
 *
 * The beta server has no public endpoints for pinning, starring or labels, and
 * no draft API. These are deliberately stored on this device only, and the UI
 * labels them as such. They never leave the phone and are not synced.
 */

import { useCallback, useSyncExternalStore } from "react";

import { kvStore } from "./settings";
import { restoredDraft, storedDraft } from "./composer-draft";
import {
  DEFAULT_DEVICE_PREFS,
  mergeDevicePrefs,
  type DevicePrefs,
} from "./device-prefs";

const PREFS_KEY = "ppipac.localChatPrefs.v1";
const DRAFTS_KEY = "ppipac.localDrafts.v1";
const DEVICE_PREFS_KEY = "ppipac.devicePrefs.v1";

export interface LocalChatPrefs {
  starred?: boolean;
  pinned?: boolean;
  labels?: string[];
  /** Optional device-local nickname used by contact search. */
  nickname?: string;
  /**
   * This chat's own wallpaper (a file uri), overriding the global one. Absent
   * means "use the default", which is also what the Use default action writes.
   */
  wallpaper?: string;
}

type PrefsMap = Record<string, LocalChatPrefs>;
type DraftsMap = Record<string, string>;

const EMPTY_PREFS: PrefsMap = {};
const EMPTY_DRAFTS: DraftsMap = {};

let prefs: PrefsMap | null = null;
let drafts: DraftsMap | null = null;
let prefsLoading: Promise<void> | null = null;
let draftsLoading: Promise<void> | null = null;

const prefsListeners = new Set<() => void>();
const draftListeners = new Set<() => void>();

function notify(listeners: Set<() => void>) {
  for (const listener of listeners) listener();
}

async function loadPrefs(): Promise<void> {
  if (prefs) return;
  prefsLoading ??= (async () => {
    try {
      const raw = await kvStore.getItem(PREFS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : {};
      prefs =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as PrefsMap)
          : {};
    } catch {
      prefs = {};
    }
    notify(prefsListeners);
  })();
  await prefsLoading;
}

async function loadDrafts(): Promise<void> {
  if (drafts) return;
  draftsLoading ??= (async () => {
    try {
      const raw = await kvStore.getItem(DRAFTS_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : {};
      drafts =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as DraftsMap)
          : {};
    } catch {
      drafts = {};
    }
    notify(draftListeners);
  })();
  await draftsLoading;
}

function subscribePrefs(listener: () => void) {
  void loadPrefs();
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

function subscribeDrafts(listener: () => void) {
  void loadDrafts();
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

export function getChatPrefs(chatId: string): LocalChatPrefs {
  return prefs?.[chatId] ?? {};
}

async function writePrefs(next: PrefsMap): Promise<void> {
  prefs = next;
  notify(prefsListeners);
  try {
    await kvStore.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Device-local preferences are an optimisation, not user-visible truth.
  }
}

export async function toggleChatStar(chatId: string): Promise<void> {
  await loadPrefs();
  const current = prefs ?? {};
  const entry = current[chatId] ?? {};
  await writePrefs({
    ...current,
    [chatId]: { ...entry, starred: !entry.starred },
  });
}

export async function setChatPin(
  chatId: string,
  pinned: boolean,
): Promise<void> {
  await loadPrefs();
  const current = prefs ?? {};
  const entry = current[chatId] ?? {};
  if (Boolean(entry.pinned) === pinned) return;
  await writePrefs({
    ...current,
    [chatId]: { ...entry, pinned },
  });
}

export async function toggleChatPin(chatId: string): Promise<void> {
  await loadPrefs();
  const current = prefs ?? {};
  const entry = current[chatId] ?? {};
  await setChatPin(chatId, !entry.pinned);
}

export async function setChatLabels(
  chatId: string,
  labels: string[],
): Promise<void> {
  await loadPrefs();
  const current = prefs ?? {};
  const entry = current[chatId] ?? {};
  const cleaned = Array.from(
    new Set(labels.map((label) => label.trim()).filter(Boolean)),
  ).slice(0, 8);
  await writePrefs({
    ...current,
    [chatId]: { ...entry, labels: cleaned },
  });
}

/** Set or clear one chat's device-local nickname. */
export async function setChatNickname(
  chatId: string,
  nickname: string | null,
): Promise<void> {
  await loadPrefs();
  const current = prefs ?? {};
  const entry = current[chatId] ?? {};
  const cleaned = (nickname ?? "").trim().slice(0, 80);
  const nextEntry = { ...entry };
  if (cleaned) nextEntry.nickname = cleaned;
  else delete nextEntry.nickname;
  if ((entry.nickname ?? "") === (nextEntry.nickname ?? "")) return;
  const next = { ...current };
  if (Object.keys(nextEntry).length > 0) next[chatId] = nextEntry;
  else delete next[chatId];
  await writePrefs(next);
}

/** Set or clear one chat's wallpaper override. `null` restores the default. */
export async function setChatWallpaper(
  chatId: string,
  uri: string | null,
): Promise<void> {
  await loadPrefs();
  const current = prefs ?? {};
  const entry = current[chatId] ?? {};
  if ((entry.wallpaper ?? null) === uri) return;
  const nextEntry = { ...entry };
  if (uri) nextEntry.wallpaper = uri;
  else delete nextEntry.wallpaper;
  const next = { ...current };
  // Clearing the last pref must remove the chat, not leave a `{}` entry.
  if (Object.keys(nextEntry).length > 0) next[chatId] = nextEntry;
  else delete next[chatId];
  await writePrefs(next);
}

/**
 * Drop every per-chat wallpaper and hand back the file uris so the caller can
 * delete the images. Other local prefs (star, pin, labels) are kept, and a chat
 * whose only pref was the wallpaper disappears instead of becoming `{}`.
 */
export async function clearAllChatWallpapers(): Promise<string[]> {
  await loadPrefs();
  const current = prefs ?? {};
  const removed: string[] = [];
  const next: PrefsMap = {};
  for (const [chatId, entry] of Object.entries(current)) {
    if (entry.wallpaper) removed.push(entry.wallpaper);
    const { wallpaper: _wallpaper, ...rest } = entry;
    if (Object.keys(rest).length > 0) next[chatId] = rest;
  }
  await writePrefs(next);
  return removed;
}

export function useChatPrefs(): {
  prefs: PrefsMap;
  toggleStar: (chatId: string) => void;
  togglePin: (chatId: string) => void;
  setPin: (chatId: string, pinned: boolean) => void;
  setLabels: (chatId: string, labels: string[]) => void;
  setNickname: (chatId: string, nickname: string | null) => void;
} {
  const snapshot = useSyncExternalStore(
    subscribePrefs,
    () => prefs ?? EMPTY_PREFS,
    () => prefs ?? EMPTY_PREFS,
  );

  const toggleStar = useCallback((chatId: string) => {
    void toggleChatStar(chatId);
  }, []);
  const togglePin = useCallback((chatId: string) => {
    void toggleChatPin(chatId);
  }, []);
  const setPin = useCallback((chatId: string, pinned: boolean) => {
    void setChatPin(chatId, pinned);
  }, []);
  const setLabels = useCallback((chatId: string, labels: string[]) => {
    void setChatLabels(chatId, labels);
  }, []);
  const setNickname = useCallback(
    (chatId: string, nickname: string | null) => {
      void setChatNickname(chatId, nickname);
    },
    [],
  );

  return { prefs: snapshot, toggleStar, togglePin, setPin, setLabels, setNickname };
}

/* -------------------------------------------------------------------------- */
/* Drafts                                                                     */
/* -------------------------------------------------------------------------- */

export async function readDraft(chatId: string): Promise<string> {
  await loadDrafts();
  return restoredDraft(drafts?.[chatId]);
}

export function getDraft(chatId: string): string {
  return restoredDraft(drafts?.[chatId]);
}

export async function saveDraft(chatId: string, text: string): Promise<void> {
  await loadDrafts();
  const current = drafts ?? {};
  /*
   * Verbatim, trailing space and newlines included. Trimming here (the old
   * `text.replace(/\s+$/, "")`) made the store report `"ahoj"` while the field
   * held `"ahoj "`, and the composer's draft effect then wrote the trimmed
   * value back into the field — the vanished space. Trimming belongs to the
   * send path only.
   */
  const kept = storedDraft(text);
  const next = { ...current };
  if (kept !== null) next[chatId] = kept;
  else delete next[chatId];
  drafts = next;
  notify(draftListeners);
  if (kept === null) {
    // An emptied draft (sent or deleted) is written through now: a reload or
    // remount inside the debounce window must not resurrect the old text, and
    // any pending keystroke save is superseded rather than fired later.
    dismissDraftSave();
    await persistDrafts();
  } else {
    scheduleDraftSave();
  }
}

/** The drafts belong to chats that a restore has just replaced. */
export async function clearDrafts(): Promise<void> {
  await loadDrafts();
  drafts = {};
  notify(draftListeners);
  dismissDraftSave();
  await persistDrafts();
}

let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;

function dismissDraftSave(): void {
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
  }
}

function persistDrafts(): Promise<void> {
  if (drafts === null) return Promise.resolve();
  const snapshot = drafts;
  return kvStore
    .setItem(DRAFTS_KEY, JSON.stringify(snapshot))
    .catch(() => {});
}

function scheduleDraftSave(): void {
  dismissDraftSave();
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null;
    void persistDrafts();
  }, 450);
}

/** Write any debounced draft right away (app backgrounding, tests). */
export async function flushDraftSave(): Promise<void> {
  if (drafts === null && draftsLoading) {
    try {
      await draftsLoading;
    } catch {
      // Fall through: loadDrafts already recorded an empty fallback.
    }
  }
  dismissDraftSave();
  await persistDrafts();
}

export async function clearDraft(chatId: string): Promise<void> {
  await saveDraft(chatId, "");
}

export function useDraft(chatId: string): {
  draft: string;
  setDraft: (text: string) => void;
} {
  const draft = useSyncExternalStore(
    subscribeDrafts,
    () => getDraft(chatId),
    () => getDraft(chatId),
  );
  const setDraft = useCallback(
    (text: string) => {
      void saveDraft(chatId, text);
    },
    [chatId],
  );
  return { draft, setDraft };
}

/** All drafts, for the chat list's "Draft:" preview. */
export function useDrafts(): DraftsMap {
  return useSyncExternalStore(
    subscribeDrafts,
    () => drafts ?? EMPTY_DRAFTS,
    () => drafts ?? EMPTY_DRAFTS,
  );
}

/* -------------------------------------------------------------------------- */
/* Device preferences                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Haptics and the app icon belong to this phone, not the account: a tablet
 * with no vibration motor should not turn the phone's haptics off. Same
 * storage, same shape as the per-chat prefs above, one flat map.
 */
let devicePrefs: DevicePrefs | null = null;
let deviceLoading: Promise<void> | null = null;
const deviceListeners = new Set<() => void>();

async function loadDevicePrefs(): Promise<void> {
  if (devicePrefs) return;
  deviceLoading ??= (async () => {
    try {
      const raw = await kvStore.getItem(DEVICE_PREFS_KEY);
      devicePrefs = mergeDevicePrefs(raw ? (JSON.parse(raw) as unknown) : null);
    } catch {
      devicePrefs = mergeDevicePrefs(null);
    }
    notify(deviceListeners);
  })();
  await deviceLoading;
}

/**
 * Start the read without awaiting it. `haptics.ts` calls this when it loads so
 * the first tap already honours a stored "Off" instead of the default.
 */
export function ensureDevicePrefs(): Promise<void> {
  return loadDevicePrefs();
}

/** The current values; defaults until the stored map has been read. */
export function getDevicePrefs(): DevicePrefs {
  return devicePrefs ?? DEFAULT_DEVICE_PREFS;
}

/** True once the stored map has been read (or fallen back to defaults). */
export function isDevicePrefsLoaded(): boolean {
  return devicePrefs !== null;
}

function subscribeDevicePrefs(listener: () => void) {
  void loadDevicePrefs();
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

/** Whether the stored map is available yet; avoids painting default choices first. */
export function useDevicePrefsLoaded(): boolean {
  return useSyncExternalStore(
    subscribeDevicePrefs,
    isDevicePrefsLoaded,
    isDevicePrefsLoaded,
  );
}

export async function setDevicePref<K extends keyof DevicePrefs>(
  key: K,
  value: DevicePrefs[K],
): Promise<void> {
  await loadDevicePrefs();
  const current = devicePrefs ?? DEFAULT_DEVICE_PREFS;
  if (current[key] === value) return;
  devicePrefs = { ...current, [key]: value };
  notify(deviceListeners);
  try {
    await kvStore.setItem(DEVICE_PREFS_KEY, JSON.stringify(devicePrefs));
  } catch {
    // The in-memory choice still applies for this run.
  }
}

export function useDevicePrefs(): DevicePrefs {
  return useSyncExternalStore(
    subscribeDevicePrefs,
    getDevicePrefs,
    getDevicePrefs,
  );
}
