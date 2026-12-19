import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { InstagramFeedView } from "@/components/experimental/instagram-feed";
import { InstagramReelsView } from "@/components/experimental/instagram-reels";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Segmented } from "@/components/ui/field";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { instagramFeatureGate } from "@/lib/experimental-instagram";
import { useDevicePrefs } from "@/lib/local-prefs";
import { colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

type InstagramTab = "feed" | "reels";

const TAB_OPTIONS: { value: InstagramTab; label: string }[] = [
  { value: "feed", label: "Feed" },
  { value: "reels", label: "Reels" },
];

export default function ExperimentalInstagramScreen() {
  const router = useRouter();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const [tab, setTab] = useState<InstagramTab>("feed");
  const gate = instagramFeatureGate(device.experimentalInstagramFeed, accounts);

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)/settings");
          }}
        />
        <View style={styles.headerCopy}>
          <AppText variant="section">Instagram</AppText>
          <AppText variant="micro" color={colors.moss}>
            Experimental · read-only
          </AppText>
        </View>
      </View>
      <Rule />

      {!gate.enabled ? (
        <View style={styles.blocked}>
          <EmptyState
            title="Experimental feed is off"
            body={
              gate.reason === "no-account"
                ? "Link an Instagram account in Accounts, then turn on Instagram feed & reels in Settings → Experimental."
                : "Turn on Instagram feed & reels in Settings → Experimental to browse posts and reels here."
            }
            action={
              gate.reason === "no-account" ? (
                <Button onPress={() => router.push("/(app)/accounts")}>
                  Open Accounts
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
                  Open Experimental settings
                </Button>
              )
            }
          />
        </View>
      ) : (
        <>
          <View style={styles.tabs}>
            <Segmented
              options={TAB_OPTIONS}
              value={tab}
              onChange={setTab}
              label="Instagram experiment view"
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
    </Screen>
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
  headerCopy: { gap: 1 },
  tabs: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10 },
  body: { flex: 1 },
  blocked: { flex: 1, paddingHorizontal: 4 },
});
