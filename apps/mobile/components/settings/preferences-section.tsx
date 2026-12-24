import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { TextButton } from "@/components/ui/button";
import { SettingsSwitchRow } from "@/components/ui/settings-row";
import { EmojiPaletteEditor } from "@/components/settings/emoji-palette-editor";
import { customEmojiEntries, hasCustomEmojiPalette } from "@/lib/custom-emoji-palette";
import {
  setCustomEmojiPaletteEnabled,
  useCustomEmojiPalette,
} from "@/lib/custom-emoji-palette-store";
import { PreferenceGroupRows } from "@/components/settings/preference-rows";
import { useI18n } from "@/lib/i18n";
import { useSettingsPreferences } from "@/lib/use-settings-preferences";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

export function PreferencesSection() {
  useThemeVersion();
  const { t } = useI18n();
  const { preferences, unavailable, failed, savingKeys, save } =
    useSettingsPreferences();
  const [emojiEditorOpen, setEmojiEditorOpen] = useState(false);
  const emojiPalette = useCustomEmojiPalette();
  const hasEmojiPalette = hasCustomEmojiPalette(emojiPalette);
  const emojiHint = !hasEmojiPalette
    ? t("settings.preferences.customEmojiPaletteHint")
    : emojiPalette.enabled
      ? t("settings.preferences.customEmojiPaletteActive", {
          count: customEmojiEntries(emojiPalette).length,
        })
      : t("settings.preferences.customEmojiPaletteOff");

  if (unavailable) {
    return (
      <View style={styles.body}>
        <AppText variant="meta">
          {t("settings.preferences.unavailable")}
        </AppText>
      </View>
    );
  }

  return (
    <View style={styles.body}>
      {preferences ? (
        <>
          <PreferenceGroupRows
            id="privacy"
            preferences={preferences}
            savingKeys={savingKeys}
            onSave={(key, value) => void save(key, value)}
          />
          <PreferenceGroupRows
            id="archive"
            preferences={preferences}
            savingKeys={savingKeys}
            onSave={(key, value) => void save(key, value)}
          />
          <PreferenceGroupRows
            id="media"
            preferences={preferences}
            savingKeys={savingKeys}
            onSave={(key, value) => void save(key, value)}
          />
          <PreferenceGroupRows
            id="messaging"
            preferences={preferences}
            savingKeys={savingKeys}
            onSave={(key, value) => void save(key, value)}
          />
          <View style={styles.customBlock}>
            <SettingsSwitchRow
              label={t("settings.preferences.customEmojiPalette")}
              hint={emojiHint}
              value={hasEmojiPalette && emojiPalette.enabled}
              disabled={!hasEmojiPalette}
              onValueChange={(next) => void setCustomEmojiPaletteEnabled(next)}
            />
            <TextButton onPress={() => setEmojiEditorOpen(true)}>
              {hasEmojiPalette
                ? t("settings.preferences.customEmojiPaletteEdit")
                : t("settings.preferences.customEmojiPaletteCreate")}
            </TextButton>
          </View>
          <EmojiPaletteEditor
            visible={emojiEditorOpen}
            onClose={() => setEmojiEditorOpen(false)}
          />
        </>
      ) : (
        <AppText variant="meta">…</AppText>
      )}

      {failed ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {t("settings.preferences.saveFailed")}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = createStyles(() => ({
  body: { gap: 7 },
  customBlock: { gap: 4, paddingTop: 4 },
}));
