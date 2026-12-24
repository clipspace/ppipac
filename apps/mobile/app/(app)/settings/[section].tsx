import type { ComponentType } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AccountSection } from "@/components/settings/account-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { AuthRedirect } from "@/components/error-boundary";
import { AutomationSection } from "@/components/settings/automation-section";
import { BackupSection } from "@/components/settings/backup-section";
import { ChatsSection } from "@/components/settings/chats-section";
import { DangerSection } from "@/components/settings/danger-section";
import { DeviceSection } from "@/components/settings/device-section";
import { ExperimentalSection } from "@/components/settings/experimental-section";
import { FeedbackSection } from "@/components/settings/feedback-section";
import { NotificationsSection } from "@/components/settings/notifications-section";
import { PreferencesSection } from "@/components/settings/preferences-section";
import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { useI18n } from "@/lib/i18n";
import {
  isSettingsSectionId,
  sectionTitle,
  type SettingsSectionId,
} from "@/lib/settings-sections";
import { useKeyboardInset } from "@/lib/use-keyboard";

/**
 * One settings section per screen. The index decides the title and the value;
 * this shell only draws the header and the section's own controls, so the two
 * cannot drift apart.
 */
const SECTION_BODIES: Record<SettingsSectionId, ComponentType> = {
  account: AccountSection,
  chats: ChatsSection,
  appearance: AppearanceSection,
  notifications: NotificationsSection,
  preferences: PreferencesSection,
  automation: AutomationSection,
  backup: BackupSection,
  feedback: FeedbackSection,
  experimental: ExperimentalSection,
  device: DeviceSection,
  danger: DangerSection,
};

export default function SettingsSectionScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const params = useLocalSearchParams<{ section?: string }>();
  /** Android edge-to-edge does not resize for the IME; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();
  const raw = Array.isArray(params.section) ? params.section[0] : params.section;

  if (!raw || !isSettingsSectionId(raw)) {
    // A stale link should land on the index, not on a blank screen.
    return <AuthRedirect href="/(app)/settings" />;
  }

  const Body = SECTION_BODIES[raw];

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)/settings");
          }}
        />
        <AppText variant="titleLarge">{sectionTitle(raw, t)}</AppText>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={[
          styles.content,
          // Edge-to-edge Android does not resize for the IME, so pad the
          // content to keep the auto-lock field and its −/+ buttons above
          // the keys.
          Platform.OS === "android" && keyboardInset > 0
            ? { paddingBottom: 40 + keyboardInset }
            : null,
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Body />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    minHeight: 64,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 40,
    gap: 16,
  },
});
