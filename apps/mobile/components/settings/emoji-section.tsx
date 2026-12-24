/**
 * The emoji cluster on the Appearance screen: the bare-emoji bubble switch,
 * the existing Gen Z mode switch, and the single-emoji meme treatment toggle
 * kept in the same Gen Z record (no parallel flag).
 */

import { useState } from "react";
import { StyleSheet, Switch, View } from "react-native";

import {
  EmojiBackgroundSetting,
  GenZModeSetting,
} from "@/components/settings/appearance-options";
import { EmojiPaletteEditor } from "@/components/settings/emoji-palette-editor";
import { AppText } from "@/components/ui/app-text";
import { TextButton } from "@/components/ui/button";
import {
  customEmojiEntries,
  hasCustomEmojiPalette,
} from "@/lib/custom-emoji-palette";
import {
  setCustomEmojiPaletteEnabled,
  useCustomEmojiPalette,
} from "@/lib/custom-emoji-palette-store";
import { setGenZEmojiMemes, useGenZState } from "@/lib/gen-z";
import { useI18n } from "@/lib/i18n";
import { colors } from "@/lib/theme";

/** Gen Z single-emoji memes: on by default when Gen Z mode is enabled. */
export function GenZEmojiMemesSetting() {
  const { t } = useI18n();
  const { state } = useGenZState();
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <AppText variant="body">
          {t("settings.appearance.genZEmojiMemes")}
        </AppText>
        <AppText variant="micro" color={colors.moss}>
          {state.enabled
            ? t("settings.appearance.genZEmojiMemesEnabledHint")
            : t("settings.appearance.genZEmojiMemesDisabledHint")}
        </AppText>
      </View>
      <Switch
        accessibilityLabel={t("settings.appearance.genZEmojiMemes")}
        accessibilityHint={t("settings.appearance.genZEmojiMemesA11yHint")}
        disabled={!state.enabled}
        value={state.enabled && state.singleEmojiMemes}
        onValueChange={(next) => void setGenZEmojiMemes(next)}
        trackColor={{ false: colors.wash, true: colors.signal }}
        thumbColor={colors.ink}
        ios_backgroundColor={colors.wash}
      />
    </View>
  );
}

/** Custom emoji palette: on/off for the saved palette plus the editor entry. */
function CustomEmojiPaletteSetting({ onEdit }: { onEdit: () => void }) {
  const { t } = useI18n();
  const palette = useCustomEmojiPalette();
  const exists = hasCustomEmojiPalette(palette);
  const hint = !exists
    ? t("settings.appearance.customEmojiPaletteHint")
    : palette.enabled
      ? t("settings.appearance.customEmojiPaletteActive", {
          count: customEmojiEntries(palette).length,
        })
      : t("settings.appearance.customEmojiPaletteOff");
  return (
    <View style={styles.block}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <AppText variant="body">
            {t("settings.appearance.customEmojiPalette")}
          </AppText>
          <AppText variant="micro" color={colors.moss}>
            {hint}
          </AppText>
        </View>
        <Switch
          accessibilityLabel={t("settings.appearance.customEmojiPalette")}
          accessibilityHint={t(
            "settings.appearance.customEmojiPaletteA11yHint",
          )}
          disabled={!exists}
          value={exists && palette.enabled}
          onValueChange={(next) => void setCustomEmojiPaletteEnabled(next)}
          trackColor={{ false: colors.wash, true: colors.signal }}
          thumbColor={colors.ink}
          ios_backgroundColor={colors.wash}
        />
      </View>
      <TextButton onPress={onEdit}>
        {exists
          ? t("settings.appearance.customEmojiPaletteEdit")
          : t("settings.appearance.customEmojiPaletteCreate")}
      </TextButton>
    </View>
  );
}

/** Rendered as one cluster inside AppearanceSection, under the look gallery. */
export function EmojiSection() {
  const [editorOpen, setEditorOpen] = useState(false);
  return (
    <View style={styles.body}>
      <View style={styles.block}>
        <EmojiBackgroundSetting />
      </View>
      <CustomEmojiPaletteSetting onEdit={() => setEditorOpen(true)} />
      <View style={styles.block}>
        <GenZModeSetting />
      </View>
      <View style={styles.block}>
        <GenZEmojiMemesSetting />
      </View>
      <EmojiPaletteEditor
        visible={editorOpen}
        onClose={() => setEditorOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 18 },
  block: { gap: 7 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  copy: { flex: 1, gap: 2 },
});
