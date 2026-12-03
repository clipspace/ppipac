import { useCallback, useEffect, useState } from "react";
import { AppState, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import {
  checkForMobileUpdate,
  currentAppVersion,
  downloadAndInstall,
  type MobileUpdate,
} from "@/lib/app-update";
import { getCachedServerUrl, loadServerUrl } from "@/lib/settings";
import { colors } from "@/lib/theme";

/**
 * Checks the server's `/downloads/latest.json` on launch and when the app
 * returns to the foreground. If the server advertises a newer versionCode, a
 * paper sheet offers the APK download and opens Android's installer.
 */
export function UpdateGate() {
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(async () => {
    const server = getCachedServerUrl() ?? (await loadServerUrl());
    if (!server) return;
    try {
      const next = await checkForMobileUpdate(server);
      if (next) {
        setUpdate(next);
        setError(null);
        setVisible(true);
      }
    } catch {
      // A server without an update feed is fine; stay quiet.
    }
  }, []);

  useEffect(() => {
    void check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => subscription.remove();
  }, [check]);

  async function install() {
    if (!update || busy) return;
    setBusy(true);
    setProgress(0);
    setError(null);
    try {
      await downloadAndInstall(update, setProgress);
      setVisible(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The update could not be installed.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!update) return null;

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        if (!busy) setVisible(false);
      }}
    >
      <View style={{ padding: 24, gap: 14 }}>
        <AppText variant="section">Update available</AppText>
        <AppText variant="body">
          ppipac {update.version} is ready. You are on {currentAppVersion()}.
        </AppText>
        {update.notes ? <AppText variant="meta">{update.notes}</AppText> : null}
        {busy ? (
          <AppText variant="meta">
            Downloading… {Math.round(progress * 100)}%
          </AppText>
        ) : null}
        {error ? <AppText variant="meta" color={colors.danger}>{error}</AppText> : null}
        <Button
          variant="signal"
          loading={busy}
          onPress={() => void install()}
        >
          Download & install
        </Button>
        <Button
          variant="quiet"
          disabled={busy}
          onPress={() => setVisible(false)}
        >
          Later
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
