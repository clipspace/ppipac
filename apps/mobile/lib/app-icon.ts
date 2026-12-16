import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

import { normalizeAppIconChoice, type AppIconChoice } from "./device-prefs";

/**
 * The native half of the App icon setting (Android only).
 *
 * The JS ships over OTA independently of the APK, so this module must load on
 * builds that predate the native switch: `requireOptionalNativeModule` returns
 * null instead of throwing, and the settings row then explains that the next
 * app build is needed. The aliases themselves are declared by
 * `plugins/with-app-icons.js`; the Kotlin module lives in `modules/app-icon`.
 */
interface AppIconNativeModule {
  getIcon(): string | null;
  setIcon(choice: string): boolean;
}

const native: AppIconNativeModule | null =
  Platform.OS === "android"
    ? (requireOptionalNativeModule("AppIcon") as AppIconNativeModule | null)
    : null;

/** False on iOS, the web, and every APK that predates the native module. */
export const appIconAvailable = native !== null;

/** What the launcher currently shows, or the default when it cannot be read. */
export function readAppIcon(): AppIconChoice {
  try {
    return normalizeAppIconChoice(native?.getIcon());
  } catch {
    return "default";
  }
}

/** Switch the launcher icon; false when this build cannot (degrades quietly). */
export function applyAppIcon(choice: AppIconChoice): boolean {
  if (!native) return false;
  try {
    return native.setIcon(choice) === true;
  } catch {
    return false;
  }
}
