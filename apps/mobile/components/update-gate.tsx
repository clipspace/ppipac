import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Sheet } from "@/components/ui/sheet";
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
import { colors } from "@/lib/theme";
import { isSnoozed, snoozeRecord } from "@/lib/update-snooze";
import {
  downloadProgress,
  progressLine,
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
  const jsDismissedRef = useRef(false);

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
    try {
      const result = await downloadJsUpdate();
      if (result === "downloaded" && !jsDismissedRef.current) setJsReady(true);
    } catch (cause) {
      // Surface the reason in logcat (and in Settings on a manual check)
      // instead of pretending the app is up to date.
      console.warn("ppipac: JavaScript update failed", cause);
    }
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

  if (jsReady && !update) {
    return (
      <Sheet
        visible
        onClose={() => {
          jsDismissedRef.current = true;
          setJsReady(false);
        }}
        dismissible
      >
        <View style={{ padding: 24, gap: 14 }}>
          <AppText variant="section">Update ready</AppText>
          <AppText variant="body">
            ppipac downloaded a new version in the background. Restart now to
            use it, or it starts by itself the next time you open the app.
          </AppText>
          <Button variant="signal" onPress={() => void applyJsUpdate()}>
            Restart now
          </Button>
          <TextButton
            onPress={() => {
              jsDismissedRef.current = true;
              setJsReady(false);
            }}
            accessibilityLabel="Restart later"
          >
            Later
          </TextButton>
        </View>
      </Sheet>
    );
  }

  if (!update) return null;

  const voluntary = !update.required;
  const title =
    phase === "done"
      ? "Install the update"
      : phase === "error"
        ? "Update interrupted"
        : voluntary
          ? phase === "prompt"
            ? "Update available"
            : "Downloading the update"
          : "Update required";

  return (
    <Sheet visible onClose={dismiss} dismissible={voluntary}>
      <View style={{ padding: 24, gap: 14 }}>
        <AppText variant="section">{title}</AppText>
        <AppText variant="body">
          {voluntary
            ? `ppipac ${update.version} is available. Install it now, or keep using ${currentAppVersion()}.`
            : `ppipac ${update.version} is required on this device. ppipac ${currentAppVersion()} stays locked until the new build is installed.`}
        </AppText>
        {update.notes ? (
          <AppText variant="meta" numberOfLines={6}>
            {update.notes}
          </AppText>
        ) : null}

        {phase === "prompt" ? (
          <>
            <Button variant="signal" onPress={() => start(update)}>
              Install update
            </Button>
            <TextButton onPress={dismiss} accessibilityLabel="Install later">
              Later
            </TextButton>
          </>
        ) : null}

        {phase === "downloading" ? (
          <View style={{ gap: 8 }}>
            <ProgressBar
              value={progress.fraction}
              label="Downloading the update"
            />
            <AppText variant="meta">{progressLine(progress)}</AppText>
            {voluntary ? (
              <TextButton
                onPress={dismiss}
                accessibilityLabel="Cancel the download"
              >
                Cancel
              </TextButton>
            ) : null}
          </View>
        ) : null}

        {phase === "done" ? (
          <>
            <AppText variant="meta">
              The download finished and Android's installer was opened. Confirm
              the install to finish; ppipac reopens on the new version.
            </AppText>
            {apkUri ? (
              <Button
                variant="signal"
                onPress={() => {
                  void openPackageInstaller(apkUri).catch(() => {
                    setError("Android could not open the installer. Try again.");
                  });
                }}
              >
                Open installer again
              </Button>
            ) : null}
            {error ? (
              <AppText variant="meta" color={colors.danger}>
                {error}
              </AppText>
            ) : null}
            {voluntary ? (
              <TextButton onPress={dismiss} accessibilityLabel="Install later">
                Later
              </TextButton>
            ) : null}
          </>
        ) : null}

        {phase === "error" ? (
          <>
            <AppText
              variant="meta"
              color={colors.danger}
              accessibilityLiveRegion="polite"
            >
              {error}
            </AppText>
            <Button variant="signal" onPress={() => start(update)}>
              Try again
            </Button>
            {voluntary ? (
              <TextButton onPress={dismiss} accessibilityLabel="Install later">
                Later
              </TextButton>
            ) : null}
          </>
        ) : null}

        <AppText variant="micro">
          The APK comes from your own ppipac server. Android may ask you to allow
          installing unknown apps for ppipac. Your account and vault stay on this
          device.
        </AppText>
      </View>
    </Sheet>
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
