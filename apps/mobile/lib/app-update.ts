import Constants from "expo-constants";
import * as Application from "expo-application";
import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Platform } from "react-native";
import { ApiError } from "@ppipac/client-core";

import { reportNetworkContact, reportNetworkFailure } from "./api";
import {
  parseUpdateManifest,
  resolveApkUrl,
  selectUpdate,
  type MobileUpdate,
} from "./update-manifest";
import { shouldSelfUpdate } from "./update-target";

/**
 * Self-update for the Android APK.
 *
 * The app fetches `<server>/downloads/latest.json`, compares its own
 * versionCode, downloads the APK from the same server, and opens Android's
 * package installer. It only runs in a standalone Android build; Expo Go and
 * the web preview cannot replace themselves.
 *
 * The server hosts both files (see deploy/Caddyfile.example and
 * deploy/README.md). Nothing is fetched from a third-party update service.
 */
export type { MobileUpdate } from "./update-manifest";

export function isStandaloneAndroid(): boolean {
  return shouldSelfUpdate({
    platform: Platform.OS,
    dev: typeof __DEV__ === "undefined" ? undefined : __DEV__,
    applicationId: Application.applicationId,
  });
}

export function currentBuildNumber(): number {
  const raw = Application.nativeBuildVersion;
  const value = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(value) ? value : 0;
}

export function currentAppVersion(): string {
  return (
    Application.nativeApplicationVersion ??
    Constants.expoConfig?.version ??
    "0.1.0"
  );
}

export async function checkForMobileUpdate(
  serverUrl: string,
): Promise<MobileUpdate | null> {
  if (!isStandaloneAndroid()) return null;

  const base = serverUrl.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}/downloads/latest.json`, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });
  } catch (error) {
    /*
     * This path uses the platform fetch instead of the shared client, so it
     * has to translate its own rejection into the transport code the
     * connectivity rules understand. Aborts do not reach here.
     */
    reportNetworkFailure(
      error instanceof ApiError
        ? error
        : new ApiError(0, "network_error", "The update server could not be reached."),
    );
    throw error;
  }
  // Any answer proves the route to the server works, even a 404 feed.
  reportNetworkContact();
  if (!response.ok) return null;

  const manifest = parseUpdateManifest(await response.json());
  const update = selectUpdate(manifest, {
    currentCode: currentBuildNumber(),
    currentVersion: currentAppVersion(),
  });
  if (!update) return null;
  // The manifest is served by this same server, so a relative path keeps
  // working on LAN, Tailscale, a tunnel or the public domain.
  return { ...update, apk_url: resolveApkUrl(update.apk_url, base) };
}

/** A running download that the UI can cancel without losing the app state. */
export interface UpdateDownload {
  /** Resolves with the cached APK path after Android's installer was opened. */
  done: Promise<string>;
  cancel: () => Promise<void>;
}

/** Hand an already downloaded APK back to Android's package installer. */
export async function openPackageInstaller(uri: string): Promise<void> {
  const contentUri = await FileSystem.getContentUriAsync(uri);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: contentUri,
    type: "application/vnd.android.package-archive",
    flags: 1,
  });
}

export function downloadAndInstall(
  update: MobileUpdate,
  onProgress: (progress: { written: number; total: number }) => void,
): UpdateDownload {
  let canceled = false;
  let current: FileSystem.DownloadResumable | null = null;

  const done = (async () => {
    if (!isStandaloneAndroid()) {
      throw new Error("Self-update is available in the Android app only.");
    }

    const target = `${FileSystem.cacheDirectory}ppipac-${update.version}.apk`;
    // A stale file from an interrupted attempt must never be installed.
    await FileSystem.deleteAsync(target, { idempotent: true });

    const download = FileSystem.createDownloadResumable(
      update.apk_url,
      target,
      {},
      (progress) => {
        if (canceled) return;
        onProgress({
          written: progress.totalBytesWritten,
          total: progress.totalBytesExpectedToWrite,
        });
      },
    );
    current = download;

    const result = await download.downloadAsync();
    current = null;
    if (canceled) throw new Error("Update canceled.");
    if (!result?.uri) {
      throw new Error("The update download did not finish. Try again.");
    }

    const info = await FileSystem.getInfoAsync(result.uri);
    if (!info.exists || !info.size || info.size < 1_000_000) {
      throw new Error("The downloaded update looks incomplete. Try again.");
    }

    // The manifest carries a SHA-256; verify it before handing the file to
    // Android's installer. A mismatch means a truncated or swapped download.
    if (update.sha256) {
      const digest = await new File(result.uri).digest("SHA-256");
      if (digest.toLowerCase() !== update.sha256.trim().toLowerCase()) {
        await FileSystem.deleteAsync(result.uri, { idempotent: true });
        throw new Error(
          "The downloaded update failed verification. Try again.",
        );
      }
    }

    await openPackageInstaller(result.uri);
    return result.uri;
  })();

  return {
    done,
    cancel: async () => {
      canceled = true;
      const handle = current;
      current = null;
      if (handle) {
        try {
          await handle.cancelAsync();
        } catch {
          // The download may have just finished; canceling is best effort.
        }
      }
    },
  };
}
