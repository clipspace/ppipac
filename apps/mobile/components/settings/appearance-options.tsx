/**
 * The appearance choices Beeper also puts on its Appearance screen: the chat
 * wallpaper, the avatar shape and the emoji-only bubble toggle.
 *
 * Kept out of `appearance-section.tsx` so the section stays the order of the
 * choices and these rows stay one thing each. Everything here reads the live
 * store in `lib/appearance-extras.ts`, so a change repaints without the reload
 * the palette needs.
 */

import { useState } from "react";
import { Image } from "expo-image";
import { StyleSheet, Switch, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Icon } from "@/components/ui/icons";
import { TextButton } from "@/components/ui/button";
import { Segmented } from "@/components/ui/field";
import {
  AVATAR_SHAPES,
  type AvatarShape,
} from "@/lib/appearance-choices";
import {
  chooseGlobalWallpaper,
  clearGlobalWallpaper,
  setAvatarShape,
  setEmojiOnlyBackground,
  useAppearanceExtras,
} from "@/lib/appearance-extras";
import { setGenZMode, useGenZState } from "@/lib/gen-z";
import { GEN_Z_QUICK_EMOJI } from "@/lib/gen-z-emoji";
import { pickImages } from "@/lib/media";
import { colors, radius } from "@/lib/theme";

const SHAPE_LABELS: Record<AvatarShape, string> = {
  circle: "Circle",
  rounded: "Rounded",
  square: "Square",
};

/** Global chat wallpaper: pick one image, or remove it. */
export function WallpaperSetting() {
  const { wallpaper } = useAppearanceExtras();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const [asset] = await pickImages(1);
      if (!asset) return;
      const saved = await chooseGlobalWallpaper(asset);
      if (!saved) setError("The image could not be saved on this device.");
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : "The image could not be picked.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.block}>
      <View style={styles.row}>
        {wallpaper ? (
          <Image
            source={{ uri: wallpaper }}
            style={styles.thumb}
            contentFit="cover"
            accessibilityIgnoresInvertColors
          />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            <Icon name="image" size={18} color={colors.moss} />
          </View>
        )}
        <View style={styles.copy}>
          <AppText variant="body">Chat wallpaper</AppText>
          <AppText variant="micro" color={colors.moss}>
            {wallpaper
              ? "Behind every chat that has no image of its own."
              : "The mode's own background."}
          </AppText>
        </View>
        <TextButton onPress={() => void pick()} disabled={busy}>
          {wallpaper ? "Change" : "Choose"}
        </TextButton>
      </View>
      {wallpaper ? (
        <TextButton
          onPress={() => void clearGlobalWallpaper()}
          color={colors.moss}
        >
          Remove wallpaper
        </TextButton>
      ) : null}
      {error ? (
        <AppText variant="micro" color={colors.danger}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

/** Circle / rounded / square, applied to every avatar and its viewer. */
export function AvatarShapeSetting() {
  const { avatarShape } = useAppearanceExtras();
  return (
    <View style={styles.block}>
      <Segmented
        label="Avatar shape"
        variant="pill"
        value={avatarShape}
        options={AVATAR_SHAPES.map((shape) => ({
          value: shape,
          label: SHAPE_LABELS[shape],
        }))}
        onChange={(next) => void setAvatarShape(next)}
      />
      <AppText variant="micro" color={colors.moss}>
        Every profile photo follows it; circles by default.
      </AppText>
    </View>
  );
}

/** Switches reaction quick-picks and the picker gallery to the Gen Z set. */
export function GenZModeSetting() {
  const { state } = useGenZState();
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <AppText variant="body">Gen Z mode</AppText>
        <AppText variant="micro" color={colors.moss}>
          {GEN_Z_QUICK_EMOJI.join(" ")} for reactions and the emoji picker.
        </AppText>
      </View>
      <Switch
        accessibilityLabel="Gen Z mode"
        value={state.enabled}
        onValueChange={(next) => void setGenZMode(next)}
        trackColor={{ false: colors.wash, true: colors.signal }}
        thumbColor={colors.ink}
        ios_backgroundColor={colors.wash}
      />
    </View>
  );
}

/** On (the default) drops the bubble behind an emoji-only message. */
export function EmojiBackgroundSetting() {
  const { emojiOnlyBackground } = useAppearanceExtras();
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <AppText variant="body">Background for emoji-only messages</AppText>
        <AppText variant="micro" color={colors.moss}>
          Off keeps a bubble behind every emoji.
        </AppText>
      </View>
      <Switch
        accessibilityLabel="Background for emoji-only messages"
        value={emojiOnlyBackground}
        onValueChange={(next) => void setEmojiOnlyBackground(next)}
        trackColor={{ false: colors.wash, true: colors.signal }}
        thumbColor={colors.ink}
        ios_backgroundColor={colors.wash}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  copy: { flex: 1, gap: 2 },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: radius.card,
    backgroundColor: colors.raised,
  },
  thumbEmpty: { alignItems: "center", justifyContent: "center" },
});
