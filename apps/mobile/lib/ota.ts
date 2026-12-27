import * as Updates from "expo-updates";
import { Platform } from "react-native";

import { translateCurrent } from "./i18n/locales";
import { kv } from "./kv";
import { decideJsUpdate } from "./ota-decision";
import type { OtaFacts } from "./ota-state";
import {
  UpdateFailureError,
  type UpdateFailureStage,
} from "./update-install";
import { canDownloadOnCurrentNetwork } from "./update-network";
import { refreshUpdateNetwork } from "./update-network-state";
import { isTransientUpdateNetworkError } from "./update-fallback";
import {
  EMPTY_OTA_HISTORY,
  parseOtaHistory,
  serializeOtaHistory,
  type OtaHistory,
  type OtaRuntimeFacts,
} from "./update-diagnostics";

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
 *
 * `fallbackToCacheTimeout` stays `0` on purpose. Raising it would block every
 * cold start for up to N seconds waiting for a ~7 MB download that a mobile
 * connection usually does not finish in that window anyway. The native launch
 * check is `WIFI_ONLY` in app.json, and the JS callers gate every check and
 * download through `lib/update-network.ts` as well (mobile data waits, a manual
 * Settings check asks first). `manualOtaCheck` plus `applyJsUpdate` (and the
 * "Restart now" sheet `UpdateGate` shows when a bundle is pending) are the
 * supported path. Changing the timeout only changes cold-start latency, not
 * whether a downloaded bundle is picked up: expo-updates always launches the
 * newest downloaded bundle.
 */
export type JsUpdateResult =
  | "downloaded"
  | "none"
  | "unavailable"
  | "wifi-only"
  /** The server could not be reached (DNS/network); not a fatal update error. */
  | { status: "offline"; message: string };

/** Persisted so the next screenshot can say when the last check ran. */
const HISTORY_KEY = "ppipac.ota.history";

/**
 * The id of the JavaScript update the person pressed "Later" on. It lives in
 * the KV store so the modal stays hidden across restarts for that same update;
 * a newer manifest id does not match and may prompt again.
 */
const DISMISSED_KEY = "ppipac.ota.dismissed";

export async function readDismissedJsUpdateId(): Promise<string | null> {
  try {
    return await kv.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export async function dismissJsUpdate(updateId: string): Promise<void> {
  try {
    await kv.setItem(DISMISSED_KEY, updateId);
  } catch {
    // Storage is best effort; a repeated prompt is not worth an error.
  }
}

/** Whether this build can take JavaScript updates at all. */
export function hasJsUpdates(): boolean {
  if (Platform.OS !== "android") return false;
  const dev = typeof __DEV__ === "undefined" ? true : __DEV__;
  // Expo Go and Metro dev builds report the module as disabled, but be
  // explicit: a dev bundle must never be replaced by a production update.
  return !dev && Updates.isEnabled;
}

/**
 * The native facts behind the Settings diagnostics line.
 *
 * `pendingUpdateId` comes from `Updates.useUpdates()` (a hook cannot live
 * here); everything else is a constant snapshot of the running build.
 */
export function otaRuntimeFacts(
  pendingUpdateId: string | null = null,
): OtaRuntimeFacts {
  return {
    enabled: Updates.isEnabled,
    runtimeVersion: Updates.runtimeVersion ?? null,
    channel: Updates.channel ?? null,
    updateId: Updates.updateId ?? null,
    embeddedLaunch: Updates.isEmbeddedLaunch,
    publishedAt: Updates.createdAt ? Updates.createdAt.getTime() : null,
    pendingUpdateId,
    launchDurationMs: Updates.launchDuration ?? null,
    emergencyReason: Updates.isEmergencyLaunch
      ? (Updates.emergencyLaunchReason ?? "no reason reported")
      : null,
  };
}

export function otaFacts(): OtaFacts {
  return {
    enabled: hasJsUpdates(),
    embeddedLaunch: Updates.isEmbeddedLaunch,
    updateId: Updates.updateId,
    createdAt: Updates.createdAt,
  };
}

/** What was learned the last time this device asked for JavaScript. */
export async function readOtaHistory(): Promise<OtaHistory> {
  try {
    return parseOtaHistory(await kv.getItem(HISTORY_KEY));
  } catch {
    return { ...EMPTY_OTA_HISTORY };
  }
}

/** Storage is best effort: a lost line must never break an update check. */
async function rememberCheck(
  reason: string | null,
  error: string | null,
): Promise<void> {
  try {
    await kv.setItem(
      HISTORY_KEY,
      serializeOtaHistory({ lastCheckAt: Date.now(), lastReason: reason, lastError: error }),
    );
  } catch {
    // See above.
  }
}

/**
 * A background check failed. It is remembered instead of only logged, so the
 * next Settings screenshot can show the transport error that kept the app on
 * an old bundle.
 */
export async function recordOtaFailure(message: string): Promise<void> {
  await rememberCheck(null, message);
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
    /**
     * The native pending state (`Updates.useUpdates().isUpdatePending`). If a
     * bundle is already downloaded and waiting for a restart, the check below
     * would still report one available because expo-updates compares the
     * manifest with the *running* bundle; return it without fetching again.
     */
    isUpdatePending?: boolean;
    /**
     * The manifest id of the update that is about to be fetched. The gate
     * persists it when the person presses "Later" so the same update stays
     * dismissed after a restart, while a newer id can prompt again.
     */
    onUpdateId?: (updateId: string) => void;
    /**
     * The person confirmed a manual check on mobile data. Automatic checks
     * leave this false and stay quiet on a non-Wi-Fi connection.
     */
    allowMetered?: boolean;
  } = {},
): Promise<JsUpdateResult> {
  if (!hasJsUpdates()) return "unavailable";
  if (
    decideJsUpdate({ pending: options.isUpdatePending ?? false, available: false }) ===
    "already-pending"
  ) {
    return "downloaded";
  }
  if (!options.allowMetered) {
    const network = await refreshUpdateNetwork();
    if (!canDownloadOnCurrentNetwork(network)) return "wifi-only";
  }
  let check: Awaited<ReturnType<typeof Updates.checkForUpdateAsync>>;
  try {
    check = await Updates.checkForUpdateAsync();
  } catch (cause) {
    const message =
      cause instanceof Error && cause.message
        ? cause.message
        : translateCurrent("updates.manifestReadFailed");
    await rememberCheck(null, message);
    // A DNS/connection blip is not a broken update: report it as transient so
    // the gate stays quiet instead of blocking the app with a fallback screen.
    if (isTransientUpdateNetworkError(cause)) {
      return { status: "offline", message };
    }
    throw new UpdateFailureError("manifest", message);
  }
  const decision = decideJsUpdate({
    pending: options.isUpdatePending ?? false,
    available: check.isAvailable,
  });
  if (decision === "already-pending") return "downloaded";
  if (decision === "none") {
    await rememberCheck(check.reason ?? null, null);
    return "none";
  }
  const updateId = check.manifest?.id;
  if (updateId) options.onUpdateId?.(updateId);
  // expo-updates reports no byte progress, so callers only learn that work
  // starts when a fetch is really needed.
  options.onDownloadStart?.();
  try {
    await Updates.fetchUpdateAsync();
  } catch (cause) {
    const message =
      cause instanceof Error && cause.message
        ? cause.message
        : translateCurrent("updates.jsDownloadFailed");
    await rememberCheck(null, message);
    if (isTransientUpdateNetworkError(cause)) {
      return { status: "offline", message };
    }
    throw new UpdateFailureError("download", message);
  }
  await rememberCheck(null, null);
  return "downloaded";
}

/** What a manual check found, with the reason instead of a bare "nothing". */
export type OtaCheckOutcome =
  | { status: "downloaded"; updateId: string | null }
  /** The server offered nothing for this runtime; `reason` says why. */
  | { status: "none"; reason: string | null }
  | { status: "unavailable" }
  /** Not on Wi-Fi and no manual override; nothing was fetched or downloaded. */
  | { status: "wifi-only" }
  /** Transient network/DNS failure; the person can retry when back online. */
  | { status: "offline"; message: string; stage: UpdateFailureStage }
  | { status: "error"; message: string; stage: UpdateFailureStage };

/**
 * The check behind Settings → "Check for updates". Unlike the launch check it
 * waits for the bundle, so the screen can offer a restart, and it reports the
 * failure instead of leaving a stale bundle looking current.
 */
export async function manualOtaCheck(
  options: { allowMetered?: boolean } = {},
): Promise<OtaCheckOutcome> {
  if (!hasJsUpdates()) return { status: "unavailable" };
  if (!options.allowMetered) {
    const network = await refreshUpdateNetwork();
    if (!canDownloadOnCurrentNetwork(network)) return { status: "wifi-only" };
  }
  let check: Awaited<ReturnType<typeof Updates.checkForUpdateAsync>>;
  try {
    check = await Updates.checkForUpdateAsync();
  } catch (cause) {
    const message =
      cause instanceof Error && cause.message
        ? cause.message
        : translateCurrent("updates.manifestReadFailed");
    await rememberCheck(null, message);
    if (isTransientUpdateNetworkError(cause)) {
      return { status: "offline", message, stage: "manifest" };
    }
    return { status: "error", message, stage: "manifest" };
  }
  if (!check.isAvailable) {
    const reason = check.reason ?? null;
    await rememberCheck(reason, null);
    return { status: "none", reason };
  }
  try {
    const fetched = await Updates.fetchUpdateAsync();
    await rememberCheck(null, null);
    return { status: "downloaded", updateId: fetched.manifest?.id ?? null };
  } catch (cause) {
    const message =
      cause instanceof Error && cause.message
        ? cause.message
        : translateCurrent("updates.jsDownloadFailed");
    await rememberCheck(null, message);
    if (isTransientUpdateNetworkError(cause)) {
      return { status: "offline", message, stage: "download" };
    }
    return { status: "error", message, stage: "download" };
  }
}

/** Restart into the most recently downloaded bundle. */
export async function applyJsUpdate(): Promise<void> {
  try {
    await Updates.reloadAsync();
  } catch (cause) {
    const message =
      cause instanceof Error && cause.message
        ? cause.message
        : translateCurrent("updates.restartFailed");
    throw new UpdateFailureError("apply", message);
  }
}
