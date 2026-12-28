import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, StyleSheet, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Reveal } from "@/components/ui/reveal";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { driveErrorKeyFor, isSafeDriveAuthUrl } from "@/lib/drive-backup";
import { shouldShowDriveCard } from "@/lib/drive-media";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { kv } from "@/lib/kv";
import { colors, radius } from "@/lib/theme";

/** Accounts that answered "Not now" since the app started. */
const dismissed = new Set<string>();

/**
 * Remembers that the card was showing, so the next start can draw it together
 * with the first rows instead of pushing them down when the server answers.
 */
const hintKey = (userId: string) => `ppipac.drive.card.${userId}`;

function saveHint(userId: string, show: boolean): void {
  const write = show
    ? kv.setItem(hintKey(userId), "1")
    : kv.removeItem(hintKey(userId));
  // Only a layout hint; the server decides on every start.
  void Promise.resolve(write).catch(() => undefined);
}

/**
 * Invitation in the chat list for an account that never connected Drive.
 * `hidden` keeps it mounted during a search or filter, so it does not ask the
 * server again afterwards.
 */
export function DriveBackupCard({ hidden = false }: { hidden?: boolean }) {
  const { user, storageMode } = useAuth();
  const userId = user?.id;
  if (!userId || !storageMode || storageMode === "plain") return null;
  return (
    <AccountDriveCard
      key={userId}
      userId={userId}
      storageMode={storageMode}
      hidden={hidden}
    />
  );
}

function AccountDriveCard({
  userId,
  storageMode,
  hidden,
}: {
  userId: string;
  storageMode: string;
  hidden: boolean;
}) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const answeredRef = useRef(false);
  const visibleRef = useRef(false);
  visibleRef.current = visible;
  const requestRef = useRef<AbortController | null>(null);

  const check = useCallback(async () => {
    if (requestRef.current || dismissed.has(userId)) return;
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const status = await api.driveBackupStatus(controller.signal);
      if (controller.signal.aborted) return;
      answeredRef.current = true;
      const show = shouldShowDriveCard(status, {
        storageMode,
        dismissedThisSession: dismissed.has(userId),
      });
      setVisible(show);
      saveHint(userId, show);
    } catch {
      // An invitation is not worth an error; the next visit asks again.
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, [storageMode, userId]);

  useEffect(() => {
    let alive = true;
    void Promise.resolve(kv.getItem(hintKey(userId)))
      .then((hint) => {
        if (alive && hint && !answeredRef.current && !dismissed.has(userId)) {
          setVisible(true);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [userId]);

  // One request per start. A card on screen is checked again on return, since
  // Drive may have been connected in settings or in the browser meanwhile.
  useFocusEffect(
    useCallback(() => {
      if (!answeredRef.current || visibleRef.current) void check();
      const subscription = AppState.addEventListener("change", (next) => {
        if (next === "active" && visibleRef.current) void check();
      });
      return () => subscription.remove();
    }, [check]),
  );

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const { auth_url } = await api.driveBackupConnect("ppipac://settings");
      if (!isSafeDriveAuthUrl(auth_url)) throw new Error("unsafe auth url");
      await Linking.openURL(auth_url);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.name !== "ApiError"
          ? "settings.backupDrive.connectFailed"
          : driveErrorKeyFor(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    dismissed.add(userId);
    requestRef.current?.abort();
    setVisible(false);
    saveHint(userId, false);
    api.driveBackupDismissPrompt().catch(() => {
      // Not saved: the card may return after a restart, not in this session.
    });
  }

  if (!visible || hidden) return null;
  return (
    <Reveal style={styles.card}>
      <AppText variant="label">{t("settings.backupDrive.card.title")}</AppText>
      <AppText variant="meta" color={colors.moss}>
        {t("settings.backupDrive.card.body")}
      </AppText>
      {error ? <Notice tone="danger">{t(error)}</Notice> : null}
      <View style={styles.actions}>
        <Button size="sm" onPress={() => void connect()} loading={busy}>
          {t("settings.backupDrive.card.connect")}
        </Button>
        <Button variant="quiet" size="sm" onPress={dismiss} disabled={busy}>
          {t("settings.backupDrive.card.notNow")}
        </Button>
      </View>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 16,
    gap: 6,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: radius.control,
    backgroundColor: colors.surface,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
  },
});
