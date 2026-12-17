import { memo } from "react";
import { StyleSheet, View } from "react-native";

import { avatarRadius } from "@/lib/appearance-choices";
import { useAvatarShape } from "@/lib/appearance-extras";
import { Icon } from "./ui/icons";

/** The brass behind clip pal's paperclip; the assistant's one colour. */
export const CLIP_PAL_BRASS = "#D9A441";

/** White paperclip, legible on the brass at every avatar size. */
const CLIP_PAL_GLYPH = "#FFFFFF";

/**
 * clip pal's identity mark: the app's paperclip glyph, white on a brass disc.
 *
 * It is an avatar, not an illustration, so it follows the same size and corner
 * radius ladder as a chat photo (circle / rounded / square from Appearance).
 * Callers pick the size: 22 in the dock, 36 in a header, 48 in a row.
 */
export const ClipPalAvatar = memo(function ClipPalAvatar({
  size,
}: {
  size: number;
}) {
  const shape = useAvatarShape();
  return (
    <View
      style={[
        styles.disc,
        { width: size, height: size, borderRadius: avatarRadius(shape, size) },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="attach" size={size * 0.62} color={CLIP_PAL_GLYPH} />
    </View>
  );
});

const styles = StyleSheet.create({
  disc: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: CLIP_PAL_BRASS,
    overflow: "hidden",
  },
});
