import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import {
  checkForMobileUpdate,
  currentAppVersion,
  downloadAndInstall,
  type MobileUpdate,
  type UpdateDownload,
} from "@/lib/app-update";
import { getCachedServerUrl, loadServerUrl } from "@/lib/settings";
import { colors } from "@/lib/theme";

type Phase = "idle" | "downloading" | "done" | "error";

/**
 * Checks the server's `/downloads/latest.json` at launch and whenever the app
 * returns to the foreground. When the server advertises a newer versionCode
 * the APK is downloaded automatically and Android's installer is opened; the
 * sheet only reports progress and offers cancel/retry, so a fresh build lands
 * without any extra taps. Expo Go and the web preview skip this entirely.
 *
 * The manifest never comes from a third party: only the user's own server is
 * asked, and the APK URL must be absolute http(s).
 */
export function UpdateGate() {
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const downloadRef = useRef<UpdateDownload | null>(null);
  const activeCodeRef = useRef(0);
  const dismissedCodeRef = useRef(0);
  const installedCodeRef = useRef(0);

  const start = useCallback((next: MobileUpdate) => {
    activeCodeRef.current = next.versionCode;
    setUpdate(next);
    setVisible(true);
    setError(null);
    setProgress(0);
    setPhase("downloading");

    const download = downloadAndInstall(next, setProgress);
    downloadRef.current = download;
    void download.done
      .then(() => {
        if (downloadRef.current !== download) return;
        downloadRef.current = null;
        installedCodeRef.current = next.versionCode;
        setPhase("done");
      })
      .catch((cause: unknown) => {
        if (downloadRef.current !== download) return;
        downloadRef.current = null;
        setPhase("error");
        setError(
          cause instanceof Error
            ? cause.message
            : "The update could not be installed.",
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
      if (next.versionCode === dismissedCodeRef.current) return;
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

  function later() {
    if (phase === "downloading") {
      const download = downloadRef.current;
      downloadRef.current = null;
      void download?.cancel();
      setPhase("idle");
    }
    if (update) dismissedCodeRef.current = update.versionCode;
    setVisible(false);
  }

  if (!update) return null;

  const downloading = phase === "downloading";

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        if (!downloading) setVisible(false);
      }}
    >
      <View style={{ padding: 24, gap: 14 }}>
        <AppText variant="section">
          {phase === "done"
            ? "Update ready to install"
            : phase === "error"
              ? "Update failed"
              : "Updating ppipac"}
        </AppText>
        <AppText variant="body">
          ppipac {update.version} is newer than {currentAppVersion()}. The
          download starts by itself and Android asks for one confirmation.
        </AppText>
        {update.notes ? <AppText variant="meta">{update.notes}</AppText> : null}
        {downloading ? (
          <AppText variant="meta">
            Downloading… {Math.round(progress * 100)}%
          </AppText>
        ) : null}
        {phase === "done" ? (
          <AppText variant="meta">
            Android's installer was opened. Confirm the install to finish.
          </AppText>
        ) : null}
        {error ? (
          <AppText variant="meta" color={colors.danger}>
            {error}
          </AppText>
        ) : null}
        {phase === "error" ? (
          <Button variant="signal" onPress={() => start(update)}>
            Try again
          </Button>
        ) : null}
        <Button
          variant={phase === "error" ? "quiet" : "outline"}
          disabled={phase === "done"}
          onPress={later}
        >
          {downloading ? "Cancel download" : "Later"}
        </Button>
        <AppText variant="micro">
          The APK comes from your own ppipac server. Android may ask you to allow
          installing unknown apps for ppipac. Your account and vault stay on this
          device.
        </AppText>
      </View>
    </Sheet>
  );
}
