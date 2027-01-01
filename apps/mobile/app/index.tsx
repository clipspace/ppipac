import { usePathname, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { BootScreen } from "@/components/boot-screen";
import { AuthRedirect } from "@/components/error-boundary";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Screen } from "@/components/ui/screen";
import { useAuth } from "@/lib/auth";
import { decideAuthRoute } from "@/lib/auth-route";
import { useI18n } from "@/lib/i18n";
import { pendingShareNotice } from "@/lib/share-intent";
import { useShareIntentValue } from "@/lib/share-intent-native";
import { colors } from "@/lib/theme";

export default function Entry() {
  const { t } = useI18n();
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const shareIntent = useShareIntentValue();
  const shareNotice = shareIntent.hasShareIntent
    ? pendingShareNotice(auth.status)
    : null;
  const pendingShare =
    auth.status === "unlocked" && shareIntent.hasShareIntent;
  const storageMigration =
    auth.restoreError === t("auth.plainMigrationRequired");

  const decision = decideAuthRoute(auth.status, "entry", pathname, {
    pendingShare,
  });
  if (decision.kind === "boot") {
    return <BootScreen message={t("boot.opening")} />;
  }
  if (decision.kind === "pending-share") {
    return <BootScreen message={t("boot.openingShare")} />;
  }
  if (decision.kind === "redirect") {
    return <AuthRedirect href={decision.href} />;
  }

  /*
   * Only `restore_failed` renders here.
   *
   * A failed contact with the server is not a dead end: the vault, the
   * session and the query cache are all local. "Continue offline" opens what
   * the device already holds; the inbox and every open chat then carry a calm
   * banner, and actions that need the server say so where they are attempted.
   * It is only offered when a stored session exists — without one there is
   * nothing cached to open.
   */
  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.wrap}>
        <View>
          <AppText variant="display" style={styles.wordmark}>
            ppipac
          </AppText>
          <AppText variant="title" style={styles.title}>
            {t(storageMigration ? "entry.storageUnsupported" : "entry.serverUnreachable")}
          </AppText>
          <AppText variant="body" color={colors.moss} style={styles.body}>
            {auth.restoreError ?? t("entry.checkAddress")}
          </AppText>
        </View>

        <View style={styles.actions}>
          {shareNotice ? <Notice tone="plain">{shareNotice}</Notice> : null}
          {!storageMigration ? (
            <Notice tone="plain">{t("entry.cachedChats")}</Notice>
          ) : null}
          {!storageMigration && auth.hasStoredSession ? (
            <Button
              variant="signal"
              onPress={auth.continueOffline}
              accessibilityLabel={t("entry.continueOfflineA11y")}
            >
              {t("entry.continueOffline")}
            </Button>
          ) : null}
          <Button
            variant={auth.hasStoredSession ? "outline" : "signal"}
            onPress={() => void auth.retryRestore()}
            accessibilityLabel={t("entry.tryAgainA11y")}
          >
            {t("common.tryAgain")}
          </Button>
          <TextButton onPress={() => router.push("/setup")} color={colors.moss}>
            {t("entry.serverAddress")}
          </TextButton>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    justifyContent: "space-between",
    gap: 32,
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  title: { marginTop: 26 },
  body: { marginTop: 10, maxWidth: 340 },
  actions: { gap: 14 },
});
