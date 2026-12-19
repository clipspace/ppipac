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
import { colors } from "@/lib/theme";

/** Gen Z single-emoji memes: on by default when Gen Z mode is enabled. */
export function GenZEmojiMemesSetting() {
  const { state } = useGenZState();
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <AppText variant="body">Gen Z emoji memes</AppText>
        <AppText variant="micro" color={colors.moss}>
          {state.enabled
            ? "A single emoji becomes a big animated sticker with a caption."
            : "On by default only while Gen Z mode is on; they start on."}
        </AppText>
      </View>
      <Switch
        accessibilityLabel="Gen Z emoji memes"
        accessibilityHint="Uses big animated stickers for single-emoji messages in Gen Z mode"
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
