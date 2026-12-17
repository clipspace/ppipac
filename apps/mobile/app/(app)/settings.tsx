import { ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";

import { Section } from "@/components/settings/section";
import { TabSwipe } from "@/components/tab-swipe";
import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { type IconName } from "@/components/ui/icons";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { appearanceById, appearanceOverridesPalette, readAppearanceMode } from "@/lib/appearance";
import { currentBuildNumber } from "@/lib/app-update";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { paletteById, readPaletteId } from "@/lib/palettes";
import {
  sections,
  SETTINGS_GROUPS,
  type SettingsSectionId,
  type SettingsSectionState,
} from "@/lib/settings-sections";
import { colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";
import { useSettingsPreferences } from "@/lib/use-settings-preferences";

/** Icons live here: `lib/settings-sections.ts` stays free of React Native. */
const SECTION_ICONS: Record<SettingsSectionId, IconName> = {
  account: "user",
  chats: "chat",
  appearance: "eye",
  notifications: "bell",
  preferences: "settings",
  automation: "clock",
  backup: "download",
  device: "server",
  danger: "alert",
};

/**
 * The settings index: a short list of destinations, each with the value its
 * screen would show now. The rows come from `lib/settings-sections`, which is
 * also what each section header uses, so the two cannot disagree.
 */
export default function SettingsScreen() {
  const auth = useAuth();
  const { accounts } = useAccounts();
  const { t } = useI18n();
  const router = useRouter();
  const { preferences, unavailable } = useSettingsPreferences();

  const version = Constants.expoConfig?.version ?? "0.1.0";
  const build = currentBuildNumber();
  const appearance = appearanceById(readAppearanceMode());
  const palette = paletteById(readPaletteId());
  const notificationMode = preferences?.["notifications.mode"];

  const state: SettingsSectionState = {
    accountStatus: auth.status,
    storageMode: auth.storageMode,
    accountCount: accounts.length,
    appearanceName: appearance.name,
    paletteName: appearanceOverridesPalette(appearance.id)
      ? null
      : palette.name,
    notificationsMode:
      notificationMode === "all" ||
      notificationMode === "mentions" ||
      notificationMode === "none"
        ? notificationMode
        : null,
    incognito: unavailable || !preferences
      ? null
      : preferences["privacy.incognito"] === true,
    scheduler: unavailable || !preferences
      ? null
      : preferences["messaging.scheduler"] === true,
    version,
    build,
  };

  const rows = sections(state, t);

  return (
    <TabSwipe current="settings">
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("settings.title")}</AppText>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {SETTINGS_GROUPS.map((group, index) => (
          <View key={group.id} style={styles.group}>
            {index > 0 ? <Rule /> : null}
            <Section title={group.title}>
              <RowList>
                {rows
                  .filter((row) => row.group === group.id)
                  .map((row) => (
                    <SettingsRow
                      key={row.id}
                      icon={SECTION_ICONS[row.id]}
                      label={row.title}
                      value={row.value}
                      onPress={() =>
                        router.push({
                          pathname: "/(app)/settings/[section]",
                          params: { section: row.id },
                        })
                      }
                    />
                  ))}
              </RowList>
            </Section>
          </View>
        ))}

        <View style={styles.footer}>
          <AppText variant="micro" color={colors.moss}>
            ppipac {version} · mobile
          </AppText>
        </View>
      </ScrollView>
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
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 18,
  },
  group: { gap: 18 },
  footer: { gap: 4, paddingTop: 6 },
});
