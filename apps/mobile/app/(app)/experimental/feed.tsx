import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { ExperimentalFeedView } from "@/components/experimental/experimental-feed";
import { BootScreen } from "@/components/boot-screen";
import { InstagramErrorBoundary } from "@/components/experimental/instagram-error-boundary";
import { TabSwipe } from "@/components/tab-swipe";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import {
  instagramAccountSupportsLikes,
  instagramFeatureGate,
} from "@/lib/experimental-instagram";
import type { InstagramFeedKind } from "@/lib/experimental-feed-source";
import { useI18n } from "@/lib/i18n";
import {
  setDevicePref,
  useDevicePrefs,
  useDevicePrefsLoaded,
} from "@/lib/local-prefs";
import { createStyles, useThemeVersion, colors, useResolvedScheme } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

export default function ExperimentalFeedScreen() {
  useThemeVersion();
  const scheme = useResolvedScheme();
  const { t } = useI18n();
  const prefsLoaded = useDevicePrefsLoaded();
  if (!prefsLoaded) {
    // Wait for the stored map before deciding full-bleed Reels vs Feed, so a
    // remembered Reels session never flashes the header and feed list first.
    return (
      <TabSwipe current="experimental" swipeEnabled={false}>
        <BootScreen message={t("boot.openingWorkspace")} />
      </TabSwipe>
    );
  }
  return <ExperimentalFeedScreenContent />;
}

function ExperimentalFeedScreenContent() {
  useThemeVersion();
  const scheme = useResolvedScheme();
  const router = useRouter();
  const { t } = useI18n();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const [instagramKind, setInstagramKindState] = useState<InstagramFeedKind>(
    () => device.experimentalFeedInstagramKind,
  );
  const setInstagramKind = useCallback((next: InstagramFeedKind) => {
    setInstagramKindState(next);
    void setDevicePref("experimentalFeedInstagramKind", next);
  }, []);
  const enabled = device.experimentalFeed;
  const platforms = device.experimentalFeedPlatforms;
  const hasInstagram = platforms.includes("instagram");
  const hasTiktok = platforms.includes("tiktok");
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
  } else if (hasInstagram && !gate.enabled && !hasTiktok) {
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
  }

  // Reels mode owns the whole screen: no page header and no top safe-area
  // inset, so the pager draws full-bleed and its overlay pads insets.top.
  const fullBleed = instagramKind === "reels" && !blocked;

  return (
    <TabSwipe current="experimental" swipeEnabled={false}>
      <Screen edges={fullBleed ? [] : ["top"]}>
        {fullBleed ? (
          <StatusBar style={scheme === "light" ? "dark" : "light"} />
        ) : (
          <>
            <View style={styles.header}>
              <IconButton
                icon="back"
                label={t("common.back")}
                onPress={goBack}
              />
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
                  accessibilityLabel={t(
                    "settings.experimental.openTiktokChats",
                  )}
                >
                  {t("experimental.feedScreen.openTiktokChats")}
                </TextButton>
              ) : null}
            </View>
            <Rule />
          </>
        )}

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
                accountId={
                  hasInstagram ? (gate.account?.id ?? null) : null
                }
                accountCanLike={
                  hasInstagram &&
                  instagramAccountSupportsLikes(gate.account)
                }
                platforms={platforms}
                instagramKind={instagramKind}
                onInstagramKindChange={setInstagramKind}
                onBack={goBack}
                onOpenTikTokChats={openTikTokChats}
                storiesSelfPk={
                  hasInstagram ? (gate.account?.remote_account_id ?? null) : null
                }
              />
            </View>
          )}
        </InstagramErrorBoundary>
      </Screen>
    </TabSwipe>
  );
}

const styles = createStyles(() => ({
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
}));
