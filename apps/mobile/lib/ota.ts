import * as Updates from "expo-updates";
import { Platform } from "react-native";

import type { OtaFacts } from "./ota-state";

/**
 * JavaScript-only updates through `expo-updates`.
 *
 * The app is built with a `runtimeVersion` (see `app.json`) and asks
 * `<server>/api/v1/updates/manifest` for a newer bundle. A release that only
 * changes screens, copy or styles ships as a ~7 MB Hermes bundle plus a few
 * images, not as a ~60 MB APK, and Android never shows an installer prompt.
 *
 * Native changes (new modules, SDK bumps, permissions) still need a new APK:
 * bump `runtimeVersion` and `versionCode` so the update feed stops applying
 * and the APK feed in `lib/app-update.ts` takes over. `downloads.rs` and
 * `updates.rs` on the server serve both feeds.
 */
export type JsUpdateResult = "downloaded" | "none" | "unavailable";

/** Whether this build can take JavaScript updates at all. */
export function hasJsUpdates(): boolean {
  if (Platform.OS !== "android") return false;
  const dev = typeof __DEV__ === "undefined" ? true : __DEV__;
  // Expo Go and Metro dev builds report the module as disabled, but be
  // explicit: a dev bundle must never be replaced by a production update.
  return !dev && Updates.isEnabled;
}

/** Check for a JS update and download it in the background. */
export async function downloadJsUpdate(
  options: {
    /**
     * Fires only when a bundle actually has to be fetched, not when the one on
     * disk is already waiting for a restart. `expo-updates` reports no byte
     * progress, so callers can only show that work is happening.
     */
    onDownloadStart?: () => void;
  } = {},
): Promise<JsUpdateResult> {
  if (!hasJsUpdates()) return "unavailable";
  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) return "none";
  // `isNew === false` does not mean "up to date": expo-updates checks on
  // launch and may have fetched this bundle before we asked. It is still
  // waiting for a restart, and calling it "up to date" is what made the app
  // look like it refused to update itself.
  options.onDownloadStart?.();
  await Updates.fetchUpdateAsync();
  return "downloaded";
}

/** Restart into the most recently downloaded bundle. */
export async function applyJsUpdate(): Promise<void> {
  await Updates.reloadAsync();
}

export function otaFacts(): OtaFacts {
  return {
    enabled: hasJsUpdates(),
    embeddedLaunch: Updates.isEmbeddedLaunch,
    updateId: Updates.updateId,
    createdAt: Updates.createdAt,
  };
}
