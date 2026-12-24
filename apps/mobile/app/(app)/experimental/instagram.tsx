import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { InstagramErrorBoundary } from "@/components/experimental/instagram-error-boundary";
import { InstagramFeedView } from "@/components/experimental/instagram-feed";
import { InstagramReelsView } from "@/components/experimental/instagram-reels";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Segmented } from "@/components/ui/field";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import {
  INSTAGRAM_PERSONAL_SESSION_REQUIRED,
  instagramFeatureGate,
  parseInstagramTab,
} from "@/lib/experimental-instagram";
import { useI18n } from "@/lib/i18n";
import { useDevicePrefs } from "@/lib/local-prefs";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

type InstagramTab = "feed" | "reels";

export default function ExperimentalInstagramScreen() {
  useThemeVersion();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { t } = useI18n();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const [tab, setTab] = useState<InstagramTab>(() =>
    parseInstagramTab(params.tab),
  );
  useEffect(() => {
    if (params.tab !== undefined) setTab(parseInstagramTab(params.tab));
  }, [params.tab]);
  const gate = instagramFeatureGate(device.experimentalInstagramFeed, accounts);
  const tabOptions: { value: InstagramTab; label: string }[] = [
    { value: "feed", label: t("experimental.tabFeed") },
    { value: "reels", label: t("experimental.tabReels") },
  ];
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(app)/settings");
  };

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={goBack}
        />
        <View style={styles.headerCopy}>
          <AppText variant="section">{t("experimental.title")}</AppText>
          <AppText variant="micro" color={colors.moss}>
            {t("experimental.lede")}
          </AppText>
        </View>
      </View>
      <Rule />

      <InstagramErrorBoundary
        resetKey={`${gate.account?.id ?? "none"}:${tab}`}
        title={t("experimental.error.title")}
        body={t("experimental.error.body")}
        retryLabel={t("experimental.retry")}
        backLabel={t("common.back")}
        onBack={goBack}
      >
      {!gate.enabled ? (
        <View style={styles.blocked}>
          <EmptyState
            title={t("experimental.offTitle")}
            body={
              gate.reason === "no-account"
                ? t("experimental.offNoAccountBody")
                : gate.reason === "personal-session-required"
                  ? INSTAGRAM_PERSONAL_SESSION_REQUIRED
                  : t("experimental.offToggleBody")
            }
            action={
              gate.reason === "no-account" ||
              gate.reason === "personal-session-required" ? (
                <Button onPress={() => router.push("/(app)/accounts")}>
                  {t("experimental.openAccounts")}
                </Button>
              ) : (
                <Button
                  onPress={() =>
                    router.push({
                      pathname: "/(app)/settings/[section]",
                      params: { section: "experimental" },
                    })
                  }
                >
                  {t("experimental.openSettings")}
                </Button>
              )
            }
          />
        </View>
      ) : (
        <>
          <View style={styles.tabs}>
            <Segmented
              options={tabOptions}
              value={tab}
              onChange={setTab}
              label={t("experimental.tabsLabel")}
            />
          </View>
          <View style={styles.body}>
            {gate.account ? (
              tab === "feed" ? (
                <InstagramFeedView accountId={gate.account.id} />
              ) : (
                <InstagramReelsView accountId={gate.account.id} />
              )
            ) : null}
          </View>
        </>
      )}
      </InstagramErrorBoundary>
    </Screen>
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
  headerCopy: { gap: 1 },
  tabs: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10 },
  body: { flex: 1 },
  blocked: { flex: 1, paddingHorizontal: 4 },
}));
