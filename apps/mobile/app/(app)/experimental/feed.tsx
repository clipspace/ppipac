import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { ExperimentalFeedView } from "@/components/experimental/experimental-feed";
import { InstagramErrorBoundary } from "@/components/experimental/instagram-error-boundary";
import { TabSwipe } from "@/components/tab-swipe";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { instagramFeatureGate } from "@/lib/experimental-instagram";
import { useI18n } from "@/lib/i18n";
import { useDevicePrefs } from "@/lib/local-prefs";
import { colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

export default function ExperimentalFeedScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const enabled = device.experimentalFeed;
  const platforms = device.experimentalFeedPlatforms;
  const hasInstagram = platforms.includes("instagram");
  const gate = instagramFeatureGate(enabled && hasInstagram, accounts);
  const platformKey = platforms.join(",");

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(app)/settings");
  };

  const openSettings = () =>
    router.push({
      pathname: "/(app)/settings/[section]",
      params: { section: "experimental" },
    });

  const openTikTokChats = () =>
    router.push("/(app)/experimental/tiktok-chats");

  let blocked: ReactNode = null;
  if (!enabled) {
    blocked = (
      <EmptyState
        title={t("experimental.mixed.offTitle")}
        body={t("experimental.mixed.offBody")}
        action={
          <Button onPress={openSettings}>
            {t("experimental.openSettings")}
          </Button>
        }
      />
    );
  } else if (hasInstagram && !gate.enabled) {
    const needsAccount = gate.reason === "no-account";
    blocked = (
      <EmptyState
        title={
          needsAccount
            ? t("experimental.mixed.noAccountTitle")
            : t("settings.experimental.reconnect")
        }
        body={
          needsAccount
            ? t("experimental.mixed.noAccountBody")
            : t("settings.experimental.personalSessionRequired")
        }
        action={
          <Button onPress={() => router.push("/(app)/accounts")}>
            {t("experimental.openAccounts")}
          </Button>
        }
      />
    );
  } else if (!hasInstagram) {
    blocked = (
      <EmptyState
        title={t("experimental.mixed.platformTiktok")}
        body={t("experimental.mixed.tiktokWebInboxHint")}
        action={
          <Button icon="chat" onPress={openTikTokChats}>
            {t("experimental.feedScreen.openTiktokChats")}
          </Button>
        }
      />
    );
  }

  return (
    <TabSwipe current="experimental" swipeEnabled={false}>
      <Screen edges={["top"]}>
        <View style={styles.header}>
        <IconButton icon="back" label={t("common.back")} onPress={goBack} />
        <View style={styles.headerCopy}>
          <AppText variant="section">
            {t("experimental.feedScreen.title")}
          </AppText>
          <AppText variant="micro" color={colors.moss}>
            {t("experimental.feedScreen.lede")}
          </AppText>
        </View>
        {enabled ? (
          <TextButton
            onPress={openTikTokChats}
            style={styles.headerAction}
            accessibilityLabel={t("settings.experimental.openTiktokChats")}
          >
            {t("experimental.feedScreen.openTiktokChats")}
          </TextButton>
        ) : null}
      </View>
      <Rule />

      <InstagramErrorBoundary
        resetKey={`${gate.account?.id ?? "none"}:${platformKey}`}
        title={t("experimental.mixed.errorTitle")}
        body={t("experimental.mixed.errorBody")}
        retryLabel={t("experimental.retry")}
        backLabel={t("common.back")}
        onBack={goBack}
      >
        {blocked ? (
          <View style={styles.blocked}>{blocked}</View>
        ) : (
          <View style={styles.body}>
            <ExperimentalFeedView
              accountId={gate.account?.id ?? null}
              platforms={platforms}
            />
          </View>
        )}
      </InstagramErrorBoundary>
      </Screen>
    </TabSwipe>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  headerCopy: { gap: 1, flex: 1 },
  headerAction: { flexShrink: 0 },
  body: { flex: 1 },
  blocked: { flex: 1, paddingHorizontal: 4 },
});
