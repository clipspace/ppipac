/**
 * Background gallery copy for received photos and videos (`media.save_to_device`).
 *
 * Saving is deliberately decoupled from playback/download: callers hand over a
 * local file URI and do not await the gallery write, so a permission prompt or
 * disk copy never delays opening a video. Permission is requested at most once
 * (a denial is remembered until the preference is toggled), and a module-level
 * Set keyed by message/media id prevents re-saving the same item after a
 * remount or viewer swipe.
 */

import { Platform } from "react-native";

import {
  shouldSaveIncomingToDevice,
  type SaveToDeviceMessageLike,
} from "./data-saver";

export interface GalleryPermissionResult {
  granted?: boolean;
  status?: string;
  canAskAgain?: boolean;
  accessPrivileges?: string;
}

interface MediaLibraryModule {
  requestPermissionsAsync: (
    writeOnly?: boolean,
  ) => Promise<GalleryPermissionResult | null | undefined>;
  Asset: {
    create: (uri: string) => Promise<unknown>;
  };
}

type MediaLike = { id?: string | null } | null | undefined;
type MessageLike = (SaveToDeviceMessageLike & { id?: string | null }) | null | undefined;

let mediaLibrary: MediaLibraryModule | null | undefined;
let permissionState: "unknown" | "granted" | "denied" = "unknown";
let permissionRequest: Promise<boolean> | null = null;
let lastSettingEnabled: boolean | null = null;
const savedKeys = new Set<string>();
const inFlight = new Map<string, Promise<void>>();

async function loadMediaLibrary(): Promise<MediaLibraryModule | null> {
  if (mediaLibrary !== undefined) return mediaLibrary;
  try {
    const loaded = (await import(
      "expo-media-library"
    )) as unknown as MediaLibraryModule;
    mediaLibrary =
      loaded && typeof loaded.Asset?.create === "function" &&
      typeof loaded.requestPermissionsAsync === "function"
        ? loaded
        : null;
  } catch {
    mediaLibrary = null;
  }
  return mediaLibrary;
}

/** Reset process-local memo state (tests, and a fresh session if ever needed). */
export function resetAutoSaveState(): void {
  savedKeys.clear();
  inFlight.clear();
  permissionState = "unknown";
  permissionRequest = null;
  lastSettingEnabled = null;
  mediaLibrary = undefined;
}

/**
 * Forget a remembered gallery-permission denial so the next explicit save can
 * ask again (the deferred "settings toggle" retry signal).
 */
export function resetGalleryPermission(): void {
  permissionState = "unknown";
  permissionRequest = null;
}

/**
 * Toggling `media.save_to_device` is the explicit retry signal: forget a
 * remembered permission denial so the next download can ask again.
 */
export function noteAutoSaveSetting(enabled: boolean): void {
  if (lastSettingEnabled !== null && lastSettingEnabled !== enabled) {
    resetGalleryPermission();
  }
  lastSettingEnabled = enabled;
}

/**
 * Inspect expo-media-library's structured permission response instead of
 * matching English error text. Limited iOS photo access can still add assets.
 */
export function isGalleryPermissionGranted(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const record = result as Record<string, unknown>;
  if (record.granted === true) return true;
  if (record.status === "granted") return true;
  if (record.accessPrivileges === "limited" || record.accessPrivileges === "all") {
    return true;
  }
  return false;
}

export function autoSaveMediaKey(
  message: MessageLike,
  media: MediaLike,
): string | null {
  const id = message?.id ?? media?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

export function isAutoSavePermissionDenied(): boolean {
  return permissionState === "denied";
}

/** Shared memoized gallery write permission used by auto-save and explicit saves. */
export async function ensureGalleryPermission(): Promise<boolean> {
  if (permissionState === "granted") return true;
  if (permissionState === "denied") return false;
  if (permissionRequest) return permissionRequest;
  const request = (async () => {
    const library = await loadMediaLibrary();
    if (!library) {
      return false;
    }
    const permission = await library.requestPermissionsAsync(true);
    const granted = isGalleryPermissionGranted(permission);
    permissionState = granted ? "granted" : "denied";
    return granted;
  })()
    .catch(() => {
      permissionState = "denied";
      return false;
    })
    .finally(() => {
      if (permissionRequest === request) permissionRequest = null;
    });
  permissionRequest = request;
  return request;
}

export type GallerySaveOutcome = "saved" | "denied" | "unavailable";

/**
 * Write one file to the gallery with the shared memoized permission. Returns
 * "unavailable" when this build has no expo-media-library module so callers
 * can fall back to the share sheet; a real write failure still throws.
 */
export async function saveFileToGallery(
  uri: string,
): Promise<GallerySaveOutcome> {
  if (Platform.OS === "web") return "unavailable";
  const library = await loadMediaLibrary();
  if (!library) return "unavailable";
  const granted = await ensureGalleryPermission();
  if (!granted) return "denied";
  await library.Asset.create(uri);
  return "saved";
}

/**
 * Cheap synchronous check before downloading a photo just to save it. Returns
 * false for disabled/outgoing/view-once rows, already saved/in-flight keys,
 * web, and after a remembered permission denial.
 */
export function shouldPrepareAutoSave(
  enabled: boolean,
  message: MessageLike,
  media: MediaLike,
): boolean {
  noteAutoSaveSetting(enabled);
  if (Platform.OS === "web") return false;
  if (!shouldSaveIncomingToDevice(enabled, message)) return false;
  const key = autoSaveMediaKey(message, media);
  if (!key) return false;
  if (savedKeys.has(key) || inFlight.has(key)) return false;
  return permissionState !== "denied";
}

export interface SaveIncomingMediaOptions {
  message: MessageLike;
  media: MediaLike;
  uri: string;
  enabled: boolean;
}

/**
 * Start a best-effort background gallery copy. The returned promise resolves
 * when the copy/denial finishes and never rejects, but callers typically fire
 * and forget it so playback can begin immediately.
 */
export function saveIncomingMediaToDevice(
  options: SaveIncomingMediaOptions,
): Promise<void> {
  const { message, media, uri, enabled } = options;
  noteAutoSaveSetting(enabled);
  if (Platform.OS === "web") return Promise.resolve();
  if (!shouldSaveIncomingToDevice(enabled, message)) return Promise.resolve();
  const key = autoSaveMediaKey(message, media);
  if (!key) return Promise.resolve();
  if (savedKeys.has(key)) return Promise.resolve();
  const existing = inFlight.get(key);
  if (existing) return existing;
  if (permissionState === "denied") return Promise.resolve();

  const task = (async () => {
    try {
      const outcome = await saveFileToGallery(uri);
      if (outcome === "saved") savedKeys.add(key);
    } catch {
      // An opt-in background copy must never surface as a playback error.
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, task);
  return task;
}
