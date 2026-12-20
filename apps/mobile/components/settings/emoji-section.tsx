/**
 * The emoji cluster on the Appearance screen: the bare-emoji bubble switch,
 * the existing Gen Z mode switch, and the single-emoji meme treatment toggle
 * kept in the same Gen Z record (no parallel flag).
 */

import { StyleSheet, Switch, View } from "react-native";

import {
  EmojiBackgroundSetting,
  GenZModeSetting,
} from "@/components/settings/appearance-options";
import { AppText } from "@/components/ui/app-text";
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

/** Rendered as one cluster inside AppearanceSection, under the look gallery. */
export function EmojiSection() {
  return (
    <View style={styles.body}>
      <View style={styles.block}>
        <EmojiBackgroundSetting />
      </View>
      <View style={styles.block}>
        <GenZModeSetting />
      </View>
      <View style={styles.block}>
        <GenZEmojiMemesSetting />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 18 },
  block: { gap: 7 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  copy: { flex: 1, gap: 2 },
});
