import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Application from "expo-application";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Platform } from "react-native";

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
export interface MobileUpdate {
  version: string;
  versionCode: number;
  apk_url: string;
  sha256?: string;
  notes?: string;
}

export function isStandaloneAndroid(): boolean {
  return (
    Platform.OS === "android" &&
    Constants.executionEnvironment === ExecutionEnvironment.Standalone
  );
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

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export async function checkForMobileUpdate(
  serverUrl: string,
): Promise<MobileUpdate | null> {
  if (!isStandaloneAndroid()) return null;

  const base = serverUrl.replace(/\/+$/, "");
  const response = await fetch(`${base}/downloads/latest.json`, {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) return null;

  const data = (await response.json()) as Partial<MobileUpdate>;
  if (
    !data ||
    typeof data.version !== "string" ||
    typeof data.apk_url !== "string" ||
    !/^https?:\/\//i.test(data.apk_url)
  ) {
    return null;
  }

  const latestCode = Number(data.versionCode ?? 0);
  const currentCode = currentBuildNumber();
  if (latestCode > 0 && currentCode > 0) {
    return latestCode > currentCode
      ? {
          version: data.version,
          versionCode: latestCode,
          apk_url: data.apk_url,
          ...(data.sha256 ? { sha256: data.sha256 } : {}),
          ...(data.notes ? { notes: data.notes } : {}),
        }
      : null;
  }

  return compareVersions(data.version, currentAppVersion()) > 0
    ? {
        version: data.version,
        versionCode: latestCode,
        apk_url: data.apk_url,
        ...(data.sha256 ? { sha256: data.sha256 } : {}),
        ...(data.notes ? { notes: data.notes } : {}),
      }
    : null;
}

export async function downloadAndInstall(
  update: MobileUpdate,
  onProgress: (fraction: number) => void,
): Promise<void> {
  if (!isStandaloneAndroid()) {
    throw new Error("Self-update is available in the Android app only.");
  }

  const target = `${FileSystem.cacheDirectory}ppipac-${update.version}.apk`;
  const download = FileSystem.createDownloadResumable(
    update.apk_url,
    target,
    {},
    (progress) => {
      const expected = progress.totalBytesExpectedToWrite;
      if (expected > 0) {
        onProgress(Math.min(1, progress.totalBytesWritten / expected));
      }
    },
  );

  const result = await download.downloadAsync();
  if (!result?.uri) {
    throw new Error("The update download did not finish. Try again.");
  }

  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists || !info.size || info.size < 1_000_000) {
    throw new Error("The downloaded update looks incomplete. Try again.");
  }

  const contentUri = await FileSystem.getContentUriAsync(result.uri);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: contentUri,
    type: "application/vnd.android.package-archive",
    flags: 1,
  });
}
