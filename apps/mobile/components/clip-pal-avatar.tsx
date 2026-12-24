import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { createStyles, useThemeVersion, colors } from "@/lib/theme";

/** Bundled clip pal artwork, shared with the brand asset. */
const CLIP_PAL_ARTWORK = require("../assets/clip-pal.png");

/**
 * clip pal's identity mark: the bundled assistant artwork in the M3 circular
 * avatar shape. Callers pick the size: 22 in the dock, 36 in a header, 48 in
 * a row.
 */
export const ClipPalAvatar = memo(function ClipPalAvatar({
  size,
}: {
  size: number;
}) {
  useThemeVersion();
  return (
    <View
      style={[
        styles.disc,
        { width: size, height: size, borderRadius: size / 2 },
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

const styles = createStyles(() => ({
  disc: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceContainerHigh,
    overflow: "hidden",
  },
}));
