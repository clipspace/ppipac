import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";

import { UpdateScreen } from "@/components/update-screen";
import {
  checkForMobileUpdate,
  currentAppVersion,
  downloadAndInstall,
  openPackageInstaller,
  type MobileUpdate,
  type UpdateDownload,
} from "@/lib/app-update";
import { kv } from "@/lib/kv";
import { applyJsUpdate, downloadJsUpdate } from "@/lib/ota";
import { getCachedServerUrl, loadServerUrl } from "@/lib/settings";
import { isSnoozed, snoozeRecord } from "@/lib/update-snooze";
import {
  bytesPair,
  downloadProgress,
  type DownloadProgress,
} from "@/lib/update-progress";

/** `prompt` is the voluntary update waiting for Install or Later. */
type Phase = "prompt" | "downloading" | "done" | "error";

/** Give up on a download that has not moved a byte in this long. */
const STALL_MS = 45_000;
const STALL_CHECK_MS = 5_000;
/** How often a long-running session asks for a JavaScript update. */
const JS_UPDATE_POLL_MS = 60 * 60 * 1000;

const SNOOZE_KEY = "ppipac.update.later";

/**
 * Checks the server's `/downloads/latest.json` at launch and whenever the app
 * returns to the foreground.
 *
 * A JavaScript bundle is a second, separate path: `expo-updates` checks on
 * launch, downloads ~7 MB in the background and applies it on the next start.
 * Because "the next start" never happens if Android keeps the process alive,
 * a finished download is surfaced with a one-tap restart instead of being
 * silently swallowed.
 *
 * A manifest without `required: false` is **required**: the APK downloads
 * automatically and the sheet cannot be dismissed until Android's installer
 * has run. There is no "later" for those, because they carry fixes the app
 * needs to talk to the server safely.
 *
 * A voluntary update (an icon change, new copy) shows an Install/Later prompt
 * instead. Nothing is downloaded until Install is tapped, Later is honoured
 * for three days, and the sheet behaves like every other sheet.
 *
 * The manifest never comes from a third party: only the user's own server is
 * asked, and the APK URL must be absolute http(s) or same-origin. Expo Go and
 * the web preview skip this entirely.
 */
export function UpdateGate() {
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  const [phase, setPhase] = useState<Phase>("prompt");
  const [progress, setProgress] = useState<DownloadProgress>(() =>
    downloadProgress(0, 0),
  );
  const [error, setError] = useState<string | null>(null);
  const [apkUri, setApkUri] = useState<string | null>(null);
  /** True once a JavaScript bundle is downloaded and waiting for a restart. */
  const [jsReady, setJsReady] = useState(false);
  /** True while a JavaScript bundle is actually being fetched. */
  const [jsDownloading, setJsDownloading] = useState(false);
  const jsDismissedRef = useRef(false);
  const mountedRef = useRef(true);

  const downloadRef = useRef<UpdateDownload | null>(null);
  const activeCodeRef = useRef(0);
  const installedCodeRef = useRef(0);
  const skippedCodeRef = useRef(0);
  const lastProgressRef = useRef(0);

  const start = useCallback((next: MobileUpdate) => {
    activeCodeRef.current = next.versionCode;
    lastProgressRef.current = Date.now();
    setUpdate(next);
    setError(null);
    setApkUri(null);
    setProgress(downloadProgress(0, 0));
    setPhase("downloading");

    const download = downloadAndInstall(next, ({ written, total }) => {
      lastProgressRef.current = Date.now();
      setProgress(downloadProgress(written, total));
    });
    downloadRef.current = download;
    void download.done
      .then((uri) => {
        if (downloadRef.current !== download) return;
        downloadRef.current = null;
        installedCodeRef.current = next.versionCode;
        setApkUri(uri);
        setProgress((current) =>
          current.measurable ? downloadProgress(current.total, current.total) : current,
        );
        setPhase("done");
      })
      .catch((cause: unknown) => {
        if (downloadRef.current !== download) return;
        downloadRef.current = null;
        setPhase("error");
        setError(
          cause instanceof Error ? cause.message : "The update could not be installed.",
        );
      });
  }, []);

  /** Hide a voluntary update for this session and for the snooze window. */
  const dismiss = useCallback(() => {
    const current = update;
    if (!current || current.required) return;
    const download = downloadRef.current;
    if (download) {
      downloadRef.current = null;
      void download.cancel();
    }
    skippedCodeRef.current = current.versionCode;
    void snooze(current.versionCode);
    setUpdate(null);
    setPhase("prompt");
    setError(null);
    setApkUri(null);
  }, [update]);

  const check = useCallback(async () => {
    if (downloadRef.current) return;
    const server = getCachedServerUrl() ?? (await loadServerUrl());
    if (!server) return;
    try {
      const next = await checkForMobileUpdate(server);
      if (!next) return;
      if (next.versionCode === installedCodeRef.current) return;
      if (next.versionCode === activeCodeRef.current) return;
      if (!next.required) {
        if (next.versionCode === skippedCodeRef.current) return;
        if (await snoozed(next.versionCode)) return;
        setUpdate(next);
        setError(null);
        setApkUri(null);
        setPhase("prompt");
        return;
      }
      start(next);
    } catch {
      // A server without an update feed is fine; stay quiet. A failed download
      // is surfaced by the sheet instead.
    }
  }, [start]);

  const pullJsUpdate = useCallback(async () => {
    // Only surface the ring if the fetch is not instant. A bundle that is
    // already on disk resolves in a frame, and a modal that flashes for one
    // frame is worse than none.
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const result = await downloadJsUpdate({
        onDownloadStart: () => {
          timer = setTimeout(() => {
            if (mountedRef.current) setJsDownloading(true);
          }, 400);
        },
      });
      if (result === "downloaded" && !jsDismissedRef.current) setJsReady(true);
    } catch (cause) {
      // Surface the reason in logcat (and in Settings on a manual check)
      // instead of pretending the app is up to date.
      console.warn("ppipac: JavaScript update failed", cause);
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (mountedRef.current) setJsDownloading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    void check();
    // Ask immediately as well: `expo-updates` checks on launch by itself
    // (checkAutomatically: ON_LOAD), but a build whose embedded bundle has just
    // been superseded may have downloaded before this screen mounted. Asking
    // again is cheap and lets us offer the restart.
    void pullJsUpdate();
    const timer = setInterval(() => void pullJsUpdate(), JS_UPDATE_POLL_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void check();
      void pullJsUpdate();
    });
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [check, pullJsUpdate]);

  // A stalled TCP connection must not leave the sheet hanging forever.
  useEffect(() => {
    if (phase !== "downloading") return;
    const timer = setInterval(() => {
      if (Date.now() - lastProgressRef.current < STALL_MS) return;
      const download = downloadRef.current;
      downloadRef.current = null;
      void download?.cancel();
      setPhase("error");
      setError("The download stalled. Check the connection and try again.");
    }, STALL_CHECK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  if (jsDownloading && !update) {
    const later = () => {
      jsDismissedRef.current = true;
      setJsDownloading(false);
    };
    return (
      <UpdateScreen
        phase="downloading"
        version={currentAppVersion()}
        subtitle="ppipac · JavaScript update"
        small="Downloading"
        message="A small update is arriving. It installs itself the next time ppipac starts."
        progress={0}
        indeterminate
        closeLabel="Later"
        onClose={later}
        onDismiss={later}
      />
    );
  }

  if (jsReady && !update) {
    const later = () => {
      jsDismissedRef.current = true;
      setJsReady(false);
    };
    return (
      <UpdateScreen
        phase="ready"
        version={currentAppVersion()}
        subtitle="ppipac · JavaScript update"
        big="100%"
        small="Downloaded"
        message="The new version is already on this device. Restart to use it, or it starts by itself the next time you open ppipac."
        progress={1}
        closeLabel="Later"
        primary={{ label: "Restart now", onPress: () => void applyJsUpdate() }}
        onClose={later}
        onDismiss={later}
      />
    );
  }

  if (!update) return null;

  const voluntary = !update.required;
  const ringProgress =
    phase === "done"
      ? 1
      : phase === "downloading" || phase === "error"
        ? progress.fraction
        : 0;
  const big =
    phase === "prompt"
      ? `v${update.version}`
      : phase === "done"
        ? "100%"
        : `${progress.percent}%`;
  const small =
    phase === "downloading"
      ? progress.measurable
        ? bytesPair(progress)
        : "Starting…"
      : phase === "done"
        ? "Download complete"
        : phase === "error"
          ? "Stopped"
          : "Ready to download";
  const message =
    phase === "prompt"
      ? `ppipac ${update.version} is available. Install it now, or keep using ${currentAppVersion()}.`
      : phase === "downloading"
        ? voluntary
          ? "You can keep using ppipac while it downloads."
          : "ppipac stays locked until this build is installed."
        : phase === "done"
          ? "The APK is on this device. Finish in Android's installer; ppipac reopens on the new version."
          : error;
  const primary =
    phase === "prompt"
      ? { label: "Install update", onPress: () => start(update) }
      : phase === "error"
        ? { label: "Try again", onPress: () => start(update) }
        : phase === "done" && apkUri
          ? {
              label: "Open installer again",
              onPress: () => {
                void openPackageInstaller(apkUri).catch(() => {
                  setError("Android could not open the installer. Try again.");
                });
              },
            }
          : null;

  return (
    <UpdateScreen
      phase={phase}
      version={update.version}
      big={big}
      small={small}
      message={message}
      notes={update.notes}
      progress={ringProgress}
      closeLabel={phase === "downloading" ? "Cancel" : "Later"}
      primary={primary}
      onClose={voluntary ? dismiss : null}
      onDismiss={voluntary ? dismiss : undefined}
    />
  );
}

/** Remember a skipped build so the prompt does not return on the next start. */
async function snooze(code: number): Promise<void> {
  try {
    await kv.setItem(SNOOZE_KEY, snoozeRecord(code, Date.now()));
  } catch {
    // Storage is best effort; a repeated prompt is not worth an error.
  }
}

async function snoozed(code: number): Promise<boolean> {
  try {
    return isSnoozed(await kv.getItem(SNOOZE_KEY), code, Date.now());
  } catch {
    return false;
  }
}
