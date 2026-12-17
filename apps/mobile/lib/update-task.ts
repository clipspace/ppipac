/**
 * The headless task that keeps the APK update moving while ppipac is not on
 * screen.
 *
 * Android can never install an APK silently: the package installer always
 * needs a person to confirm it. So "update in the background" means check the
 * feed, continue the resumable download with the bytes already on disk, verify
 * the sha256, and post "Update ready to install" on the existing updates
 * channel. Tapping the notice opens Settings → This device, where the
 * installer can be launched.
 *
 * expo-background-task and expo-task-manager are native modules, so this file
 * must survive an APK that does not contain them (APK 37 and older): both are
 * loaded only after a `requireOptionalNativeModule` check. The JS ships over
 * OTA independently of the APK, so a missing module is a normal state, never a
 * crash.
 *
 * The task is defined at module scope because a headless WorkManager run
 * mounts no React components; it is imported from the bundle entry for the
 * same reason.
 */

import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import * as Notifications from "expo-notifications";

import { api, setApiBaseUrl, setApiToken } from "./api";
import {
  checkForMobileUpdate,
  currentBuildNumber,
  downloadAndInstall,
  partialDownload,
} from "./app-update";
import { kv } from "./kv";
import { notifyUpdate } from "./push";
import { loadServerUrl, readSession } from "./settings";
import {
  backgroundDeadline,
  backgroundReadyId,
  hasDownloadBudget,
  planBackgroundUpdate,
} from "./update-background";
import { canDownloadOnCurrentNetwork } from "./update-network";
import { refreshUpdateNetwork } from "./update-network-state";
import { updateNoticeId } from "./update-notice";

/** One task name, shared by the definition, registration and Settings. */
export const UPDATE_TASK_NAME = "ppipac-update-check";

/** The smallest interval Android's WorkManager accepts, in minutes. */
const MINIMUM_INTERVAL_MINUTES = 15;

/** The release whose APK is verified and waiting for the installer. */
const READY_KEY = "ppipac.update.background.ready";

/**
 * Whether this APK has the background update modules. False on APK 37 and on
 * every non-Android platform; the foreground update gate still works there.
 */
export const updateBackgroundAvailable =
  Platform.OS === "android" &&
  Boolean(
    requireOptionalNativeModule("ExpoTaskManager") &&
      requireOptionalNativeModule("ExpoBackgroundTask"),
  );

if (updateBackgroundAvailable) {
  // The JS packages throw at import when their native module is missing, so
  // they must not be imported statically. This runs during bundle evaluation,
  // which is exactly where TaskManager wants the definition.
  const TaskManager =
    require("expo-task-manager") as typeof import("expo-task-manager");
  TaskManager.defineTask(UPDATE_TASK_NAME, runUpdateTask);
}

/**
 * Register or drop the background task to match the "Automatic updates"
 * preference and the notification permission. Safe to call on every launch;
 * it never throws and does nothing on an APK without the native modules.
 */
export async function syncUpdateBackgroundTask(
  autoUpdate: boolean,
): Promise<void> {
  if (!updateBackgroundAvailable) return;
  try {
    const TaskManager =
      require("expo-task-manager") as typeof import("expo-task-manager");
    const BackgroundTask =
      require("expo-background-task") as typeof import("expo-background-task");

    const registered = await TaskManager.isTaskRegisteredAsync(UPDATE_TASK_NAME);
    if (!autoUpdate) {
      if (registered) await BackgroundTask.unregisterTaskAsync(UPDATE_TASK_NAME);
      return;
    }
    if (registered) return;

    // A notice nobody is allowed to see is not worth a wakeup.
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status !== "granted") return;
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;

    await BackgroundTask.registerTaskAsync(UPDATE_TASK_NAME, {
      minimumInterval: MINIMUM_INTERVAL_MINUTES,
    });
  } catch {
    // Missing modules on an old APK, a restricted device or a denied
    // permission: the foreground updater is the fallback, not an error.
  }
}

/** The executor WorkManager calls; its result only tells Android how it went. */
async function runUpdateTask(): Promise<number> {
  const BackgroundTask =
    require("expo-background-task") as typeof import("expo-background-task");
  try {
    await runBackgroundUpdate();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
}

/**
 * One headless pass: check the feed, resume or verify the APK, notify.
 *
 * Everything is best effort. A missing session, an unreachable server or a
 * revoked permission simply ends the run; the next wakeup tries again.
 */
export async function runBackgroundUpdate(now: number = Date.now()): Promise<void> {
  if (!updateBackgroundAvailable) return;

  // The 15-minute periodic run is automatic: mobile data and an unknown
  // connection are skipped before any server request, and the next wakeup on
  // Wi-Fi continues from the partial already on disk.
  const network = await refreshUpdateNetwork();
  if (!canDownloadOnCurrentNetwork(network)) return;

  const server = await loadServerUrl();
  if (!server) return;
  const session = await readSession();
  if (!session) return;
  setApiBaseUrl(server);
  setApiToken(session.token);

  let autoUpdate = true;
  try {
    const preferences = await api.getPreferences();
    autoUpdate = preferences["system.auto_update"] !== false;
  } catch {
    // Without the preference there is nothing to respect. The next wakeup or
    // the foreground gate will read it again; a background run must not guess.
    return;
  }
  if (!autoUpdate) return;

  const notificationsPermitted = await notificationPermission();
  const update = await checkForMobileUpdate(server).catch(() => null);
  const partial = update ? await partialDownload(update) : null;
  const ready = update ? (await readReady()) === backgroundReadyId(update) : false;

  const plan = planBackgroundUpdate({
    update,
    currentCode: currentBuildNumber(),
    autoUpdate,
    network,
    modulesAvailable: true,
    notificationsPermitted,
    partial,
    ready,
  });
  if (plan.kind === "skip" || !update) return;

  const deadline = backgroundDeadline(now);
  if (!hasDownloadBudget(deadline, Date.now())) return;

  const download = downloadAndInstall(update, () => {}, {
    install: false,
    deadline,
    allowMetered: false,
  });
  const outcome = await download.done;
  if (outcome.status !== "ready") return;

  await writeReady(backgroundReadyId(update));
  await notifyUpdate(
    "ready",
    updateNoticeId(
      "apk",
      update.versionCode > 0 ? update.versionCode : update.version,
    ),
    true,
  );
}

async function notificationPermission(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).status === "granted";
  } catch {
    return false;
  }
}

async function readReady(): Promise<string | null> {
  try {
    return await kv.getItem(READY_KEY);
  } catch {
    return null;
  }
}

async function writeReady(id: string): Promise<void> {
  try {
    await kv.setItem(READY_KEY, id);
  } catch {
    // A lost marker only costs one extra hash on the next run.
  }
}
