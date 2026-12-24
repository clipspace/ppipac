import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { avatarRadius } from "@/lib/appearance-choices";
import { useAvatarShape } from "@/lib/appearance-extras";

/** The dark backdrop behind clip pal's avatar while the artwork decodes. */
export const CLIP_PAL_BACKGROUND = "#131F1A";

/** Bundled clip pal artwork, shared with the brand asset. */
const CLIP_PAL_ARTWORK = require("../assets/clip-pal.png");

/**
 * clip pal's identity mark: the bundled assistant artwork, clipped to the same
 * size and corner radius ladder as a chat photo (circle / rounded / square
 * from Appearance). Callers pick the size: 22 in the dock, 36 in a header,
 * 48 in a row.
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
      <Image
        source={CLIP_PAL_ARTWORK}
        style={{ width: size, height: size }}
        contentFit="cover"
        transition={120}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
});

const styles = StyleSheet.create({
  disc: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: CLIP_PAL_BACKGROUND,
    overflow: "hidden",
  },
});
