import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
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
import { getCachedServerUrl, loadServerUrl } from "@/lib/settings";
import { colors } from "@/lib/theme";
import {
  downloadProgress,
  progressLine,
  type DownloadProgress,
} from "@/lib/update-progress";

type Phase = "downloading" | "done" | "error";

/** Give up on a download that has not moved a byte in this long. */
const STALL_MS = 45_000;
const STALL_CHECK_MS = 5_000;

/**
 * Checks the server's `/downloads/latest.json` at launch and whenever the app
 * returns to the foreground. Updates are **required**: when the server
 * advertises a newer versionCode the APK downloads automatically and the sheet
 * cannot be dismissed until Android's installer has run. There is no "later".
 *
 * The manifest never comes from a third party: only the user's own server is
 * asked, and the APK URL must be absolute http(s). Expo Go and the web preview
 * skip this entirely.
 */
export function UpdateGate() {
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  const [phase, setPhase] = useState<Phase>("downloading");
  const [progress, setProgress] = useState<DownloadProgress>(() =>
    downloadProgress(0, 0),
  );
  const [error, setError] = useState<string | null>(null);
  const [apkUri, setApkUri] = useState<string | null>(null);

  const downloadRef = useRef<UpdateDownload | null>(null);
  const activeCodeRef = useRef(0);
  const installedCodeRef = useRef(0);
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

  const check = useCallback(async () => {
    if (downloadRef.current) return;
    const server = getCachedServerUrl() ?? (await loadServerUrl());
    if (!server) return;
    try {
      const next = await checkForMobileUpdate(server);
      if (!next) return;
      if (next.versionCode === installedCodeRef.current) return;
      if (next.versionCode === activeCodeRef.current) return;
      start(next);
    } catch {
      // A server without an update feed is fine; stay quiet. A failed download
      // is surfaced by the sheet instead.
    }
  }, [start]);

  useEffect(() => {
    void check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => subscription.remove();
  }, [check]);

  // A stalled TCP connection must not leave a required update hanging forever.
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

  if (!update) return null;

  const title =
    phase === "done"
      ? "Install the update"
      : phase === "error"
        ? "Update interrupted"
        : "Update required";

  return (
    <Sheet visible onClose={() => undefined} dismissible={false}>
      <View style={{ padding: 24, gap: 14 }}>
        <AppText variant="section">{title}</AppText>
        <AppText variant="body">
          ppipac {update.version} is required on this device. ppipac{" "}
          {currentAppVersion()} stays locked until the new build is installed.
        </AppText>
        {update.notes ? (
          <AppText variant="meta" numberOfLines={6}>
            {update.notes}
          </AppText>
        ) : null}

        {phase === "downloading" ? (
          <View style={{ gap: 8 }}>
            <ProgressBar
              value={progress.fraction}
              label="Downloading the update"
            />
            <AppText variant="meta">{progressLine(progress)}</AppText>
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
