import { useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import Constants from "expo-constants";

import { Section } from "@/components/settings/section";
import { TabSwipe } from "@/components/tab-swipe";
import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon, type IconName } from "@/components/ui/icons";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { appearanceById, appearanceOverridesPalette, readAppearanceMode } from "@/lib/appearance";
import { currentBuildNumber } from "@/lib/app-update";
import { parseDriveCallbackParams } from "@/lib/drive-backup";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { paletteById, readPaletteId } from "@/lib/palettes";
import { filterSettingsSections } from "@/lib/settings-search";
import {
  sections,
  SETTINGS_GROUPS,
  type SettingsSectionId,
  type SettingsSectionState,
} from "@/lib/settings-sections";
import { colors, fonts } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";
import { useDevicePrefs } from "@/lib/local-prefs";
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
  feedback: "send",
  experimental: "star",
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
  const devicePrefs = useDevicePrefs();
  const [query, setQuery] = useState("");

  // Google Drive OAuth returns to `ppipac://settings?drive=connected|error`.
  // Open the Backup section with the same params so its one-shot notice runs
  // there instead of being lost on the settings index.
  const driveParams = useLocalSearchParams<{
    drive?: string | string[];
    reason?: string | string[];
  }>();
  const driveCallback = parseDriveCallbackParams({
    drive: driveParams.drive,
    reason: driveParams.reason,
  });
  const driveCallbackKey = driveCallback
    ? `${driveCallback.result}|${driveCallback.reason ?? ""}`
    : null;
  const redirectedDriveCallback = useRef<string | null>(null);
  useEffect(() => {
    if (!driveCallback || !driveCallbackKey) return;
    if (redirectedDriveCallback.current === driveCallbackKey) return;
    redirectedDriveCallback.current = driveCallbackKey;
    router.replace({
      pathname: "/(app)/settings/[section]",
      params: {
        section: "backup",
        drive: driveCallback.result,
        ...(driveCallback.reason ? { reason: driveCallback.reason } : {}),
      },
    });
  }, [driveCallbackKey, driveCallback?.result, driveCallback?.reason, router]);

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
    experimentalInstagram: devicePrefs.experimentalInstagramFeed,
    experimentalFeed: devicePrefs.experimentalFeed,
    version,
    build,
  };

  const rows = sections(state, t);
  const visibleRows = filterSettingsSections(rows, query, t);
  // Keep the filter's priority order (title matches first) even when two
  // groups are interleaved, instead of re-partitioning into SETTINGS_GROUPS.
  const visibleGroups: Array<{
    group: (typeof SETTINGS_GROUPS)[number];
    rows: typeof visibleRows;
  }> = [];
  for (const row of visibleRows) {
    const last = visibleGroups[visibleGroups.length - 1];
    if (last && last.group.id === row.group) {
      last.rows.push(row);
      continue;
    }
    const group = SETTINGS_GROUPS.find((entry) => entry.id === row.group);
    if (group) visibleGroups.push({ group, rows: [row] });
  }
  const trimmedQuery = query.trim();

  return (
    <TabSwipe current="settings">
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("settings.title")}</AppText>
      </View>
      <Rule />

      <View style={styles.searchRow}>
        <View style={styles.searchPill}>
          <View
            style={styles.searchGlyph}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            <Icon name="search" size={18} color={colors.moss} />
          </View>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("settings.searchPlaceholder")}
            placeholderTextColor={colors.moss}
            accessibilityLabel={t("settings.searchPlaceholder")}
            accessibilityHint={t("settings.searchHint")}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            selectionColor={colors.signal}
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <IconButton
              icon="close"
              label={t("settings.searchClear")}
              size={16}
              color={colors.moss}
              onPress={() => setQuery("")}
              style={styles.searchButton}
            />
          ) : null}
        </View>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {visibleGroups.length === 0 ? (
          <View accessibilityLiveRegion="polite">
            <EmptyState
              title={t("settings.searchNoMatchTitle")}
              body={t("settings.searchNoMatchBody", { query: trimmedQuery })}
            />
          </View>
        ) : (
          visibleGroups.map(({ group, rows: groupRows }, index) => (
            <View key={group.id} style={styles.group}>
              {index > 0 ? <Rule /> : null}
              <Section title={t(group.titleKey)}>
                <RowList>
                  {groupRows.map((row) => (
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
          ))
        )}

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
  searchRow: {
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  searchPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 14,
    paddingRight: 6,
    minHeight: 48,
    borderRadius: 24,
    backgroundColor: colors.paperSunk,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  searchGlyph: {
    width: 26,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  searchInput: {
    flex: 1,
    paddingVertical: 10,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  searchButton: { width: 36, height: 36 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 18,
  },
  group: { gap: 18 },
  footer: { gap: 4, paddingTop: 6 },
});
