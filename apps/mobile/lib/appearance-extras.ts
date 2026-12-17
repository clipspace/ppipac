/**
 * Persistent store for the appearance choices outside mode / palette / scheme.
 *
 * The three extras are device-local, like every other display choice: the
 * global wallpaper path, the avatar shape and the emoji-only bubble toggle.
 * They live in one kv entry so a write is atomic, and a tiny external store
 * lets every subscribed screen repaint without the bundle reload the palette
 * needs (nothing here is baked into a `StyleSheet`).
 *
 * Per-chat wallpaper overrides stay in `local-prefs.ts`, keyed by chat id, so a
 * chat's own preferences remain one map. The image files themselves are copied
 * into the document directory (not the cache, which the system may purge) under
 * a timestamped per-scope name; replacing or removing one deletes the old file
 * after the new one is safely written.
 */

import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";

import {
  appearanceOwnsBackground,
  readAppearanceMode,
} from "./appearance";
import { kvStore } from "./settings";
import { setChatWallpaper, useChatPrefs } from "./local-prefs";
import {
  DEFAULT_APPEARANCE_EXTRAS,
  parseAppearanceExtras,
  wallpaperFileName,
  wallpaperFor,
  type AppearanceExtras,
  type AvatarShape,
  type WallpaperScope,
} from "./appearance-choices";

const EXTRAS_KEY = "ppipac.appearanceExtras.v1";

/**
 * YORD owns its canvas, so a user wallpaper image is ignored while it is
 * active. Read once at bundle load, like the theme's palette/mode choice; a
 * mode switch reloads the bundle.
 */
const appearanceOwnsBackgroundAtLoad = appearanceOwnsBackground(
  readAppearanceMode(),
);

let extras: AppearanceExtras | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

async function load(): Promise<void> {
  if (extras) return;
  loading ??= (async () => {
    try {
      const raw = await kvStore.getItem(EXTRAS_KEY);
      extras = parseAppearanceExtras(raw ? (JSON.parse(raw) as unknown) : null);
    } catch {
      extras = { ...DEFAULT_APPEARANCE_EXTRAS };
    }
    notify();
  })();
  await loading;
}

function subscribe(listener: () => void): () => void {
  void load();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readAppearanceExtras(): AppearanceExtras {
  return extras ?? DEFAULT_APPEARANCE_EXTRAS;
}

async function write(next: AppearanceExtras): Promise<void> {
  extras = next;
  notify();
  try {
    await kvStore.setItem(EXTRAS_KEY, JSON.stringify(next));
  } catch {
    // In-memory still applies for this run; the next launch falls back.
  }
}

/** All three extras, re-rendering on every change. */
export function useAppearanceExtras(): AppearanceExtras {
  return useSyncExternalStore(
    subscribe,
    readAppearanceExtras,
    readAppearanceExtras,
  );
}

export function useAvatarShape(): AvatarShape {
  return useAppearanceExtras().avatarShape;
}

export function useEmojiOnlyBackground(): boolean {
  return useAppearanceExtras().emojiOnlyBackground;
}

/** A stored uri is only usable while its file is still on disk. */
function existingWallpaper(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    return new File(uri).exists ? uri : null;
  } catch {
    // No file system to ask (web smoke build): trust the stored uri.
    return uri;
  }
}

/** The image behind one chat: its own override, else the global one, else none. */
export function useChatWallpaper(chatId?: string | null): string | null {
  const { wallpaper } = useAppearanceExtras();
  const { prefs } = useChatPrefs();
  if (appearanceOwnsBackgroundAtLoad) return null;
  const id = chatId ?? "";
  const own = id ? prefs[id]?.wallpaper : undefined;
  // A dangling chat override must fall through to the global image instead of
  // leaving a blank wall, so drop it before resolving.
  let chats = prefs;
  if (id && own && !existingWallpaper(own)) {
    chats = { ...prefs };
    delete chats[id];
  }
  return wallpaperFor(id, { global: existingWallpaper(wallpaper), chats });
}

export async function setAvatarShape(shape: AvatarShape): Promise<void> {
  await load();
  const current = readAppearanceExtras();
  if (current.avatarShape === shape) return;
  await write({ ...current, avatarShape: shape });
}

export async function setEmojiOnlyBackground(enabled: boolean): Promise<void> {
  await load();
  const current = readAppearanceExtras();
  if (current.emojiOnlyBackground === enabled) return;
  await write({ ...current, emojiOnlyBackground: enabled });
}

async function setGlobalWallpaper(uri: string | null): Promise<void> {
  await load();
  await write({ ...readAppearanceExtras(), wallpaper: uri });
}

/* -------------------------------------------------------------------------- */
/* Image files                                                                */
/* -------------------------------------------------------------------------- */

/** What the picker hands back; only these fields are read. */
export interface WallpaperAsset {
  uri: string;
  type?: string;
  name?: string;
}

/** Delete a stored image; a missing file is already the desired state. */
export function removeWallpaperFiles(
  uris: ReadonlyArray<string | null | undefined>,
): void {
  for (const uri of uris) {
    if (!uri) continue;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // A file the platform will not delete is not worth failing a setting.
    }
  }
}

/**
 * Copy the picked image into the document directory and return its new uri.
 * The previous image is deleted only after the copy succeeded, so a failed
 * copy cannot leave the setting pointing at nothing.
 */
export async function saveWallpaperImage(
  scope: WallpaperScope,
  asset: WallpaperAsset,
  previous: string | null,
): Promise<string | null> {
  try {
    const destination = new File(
      Paths.document,
      wallpaperFileName(scope, asset.type),
    );
    const source = new File(asset.uri);
    await source.copy(destination, { overwrite: true });
    if (!destination.exists) return null;
    if (previous && previous !== destination.uri) removeWallpaperFiles([previous]);
    return destination.uri;
  } catch {
    return null;
  }
}

/** Pick → store → persist the global wallpaper. `false` means it did not stick. */
export async function chooseGlobalWallpaper(
  asset: WallpaperAsset,
): Promise<boolean> {
  await load();
  const current = readAppearanceExtras();
  const uri = await saveWallpaperImage("global", asset, current.wallpaper);
  if (!uri) return false;
  await setGlobalWallpaper(uri);
  return true;
}

export async function clearGlobalWallpaper(): Promise<void> {
  await load();
  const current = readAppearanceExtras().wallpaper;
  await setGlobalWallpaper(null);
  removeWallpaperFiles([current]);
}

/** Pick → store → persist one chat's override. */
export async function chooseChatWallpaper(
  chatId: string,
  asset: WallpaperAsset,
  previous: string | null,
): Promise<boolean> {
  const uri = await saveWallpaperImage({ chatId }, asset, previous);
  if (!uri) return false;
  await setChatWallpaper(chatId, uri);
  return true;
}

export async function clearChatWallpaper(
  chatId: string,
  current: string | null,
): Promise<void> {
  // The pref goes first: if the file delete or the kv write fails halfway, the
  // stored uri must not outlive the file and leave a blank wall.
  await setChatWallpaper(chatId, null);
  removeWallpaperFiles([current]);
}

/** Reset every extra and delete the global image. Per-chat ones are the caller's. */
export async function resetAppearanceExtras(): Promise<void> {
  await load();
  const current = readAppearanceExtras().wallpaper;
  await write({ ...DEFAULT_APPEARANCE_EXTRAS });
  removeWallpaperFiles([current]);
}
