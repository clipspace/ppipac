import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import * as Application from "expo-application";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";

import {
  installPermissionState,
  type InstallPermissionState,
} from "./update-install";

/**
 * JS bridge to the tiny `UpdateInstaller` native module (Android only).
 *
 * The module lives in `modules/update-installer` and uses the FileProvider
 * declared by `plugins/with-update-installer.js`. The JS ships over OTA, so an
 * older APK may not contain the module yet: every call falls back to
 * expo-file-system's FileProvider + expo-intent-launcher, which those builds
 * already ship, while permission checks degrade to "unknown".
 */
interface UpdateInstallerNative {
  canInstallPackages(): boolean;
  openInstallPermissionSettings(): boolean;
  openInstaller(apkUri: string): void;
}

const native: UpdateInstallerNative | null =
  Platform.OS === "android"
    ? (requireOptionalNativeModule(
        "UpdateInstaller",
      ) as UpdateInstallerNative | null)
    : null;

/** False on iOS/web and on APKs built before this module existed. */
export const updateInstallerNativeAvailable = native !== null;

/** Android 8+ unknown-sources permission state for this app. */
export function installPermission(): InstallPermissionState {
  let canRequest: boolean | null = null;
  if (native) {
    try {
      canRequest = native.canInstallPackages();
    } catch {
      canRequest = null;
    }
  }
  return installPermissionState({
    platform: Platform.OS,
    sdkInt:
      Platform.OS === "android" && typeof Platform.Version === "number"
        ? Platform.Version
        : null,
    canRequestPackageInstalls: canRequest,
  });
}

/** Open Settings → Special app access → Install unknown apps → ppipac. */
export async function openInstallPermissionSettings(): Promise<void> {
  if (native) {
    const opened = native.openInstallPermissionSettings();
    if (!opened) {
      throw new Error(
        "Android could not open the Install unknown apps settings screen.",
      );
    }
    return;
  }
  const pkg = Application.applicationId;
  if (!pkg) {
    throw new Error("The app package name is not available.");
  }
  try {
    await IntentLauncher.startActivityAsync(
      "android.settings.MANAGE_UNKNOWN_APP_SOURCES",
      { data: `package:${pkg}` },
    );
  } catch {
    await IntentLauncher.startActivityAsync(
      "android.settings.APPLICATION_DETAILS_SETTINGS",
      { data: `package:${pkg}` },
    );
  }
}

/**
 * Start Android's package installer for a verified local APK.
 *
 * Native builds use our own FileProvider authority; older APKs (JS over OTA)
 * use expo-file-system's provider and the existing intent launcher. Both pass
 * a `content://` URI with `application/vnd.android.package-archive` and
 * `FLAG_GRANT_READ_URI_PERMISSION`.
 */
export async function openInstaller(apkUri: string): Promise<void> {
  if (native) {
    native.openInstaller(apkUri);
    return;
  }
  const contentUri = await FileSystem.getContentUriAsync(apkUri);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: contentUri,
    type: "application/vnd.android.package-archive",
    flags: 1,
  });
}
