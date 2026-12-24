import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import Svg, { Defs, Path, Pattern, Rect } from "react-native-svg";

import { useChatWallpaper } from "@/lib/appearance-extras";
import { colors, scheme, variant } from "@/lib/theme";

/**
 * The chat wall, two layers that can coexist:
 *
 * - the user's wallpaper image (global, or this chat's own), drawn full-bleed
 *   and then tinted with the mode's wall colour so the sender names and day
 *   separators stay readable over any photo;
 * - WhatsApp's doodle, still procedural because the artwork is proprietary: a
 *   handful of line-art motifs (cup, star, leaf, speech bubble, heart, note,
 *   sun) on one 160 pt tile, tiled by SVG `Pattern` as a single static layer.
 *   No text, no asset, one draw call.
 *
 * The layer is painted behind the thread; `theme.ts` makes the message rows'
 * wall-coloured container transparent in doodle mode so the tile is not hidden
 * behind every row, and the row does the same while a wallpaper image is set.
 * Doodle opacity stays in the measured 4–6 % band.
 */
const TILE = 160;
/** WhatsApp's doodle reads at ~5 % ink; below 4 % it disappears on OLED. */
const OPACITY = 0.05;

/**
 * How much of the wall colour sits over a photo. Half keeps the image legible
 * while giving light text on a light photo (and dark on a dark one) a ground.
 */
export const WALLPAPER_TINT = 0.55;

const GLYPHS = [
  /* Coffee cup with a saucer and two steam curls. */
  "M10 18h20v6a10 10 0 0 1-20 0z",
  "M30 20h3a4 4 0 0 1 0 8h-3",
  "M8 36h24",
  "M16 10c0-2 2-2 2-4",
  "M22 10c0-2 2-2 2-4",
  /* Star. */
  "M55 6l3.4 7 7.6 1.1-5.5 5.4 1.3 7.6-6.8-3.6-6.8 3.6 1.3-7.6-5.5-5.4 7.6-1.1z",
  /* Leaf with a vein. */
  "M100 12c12 2 18 12 14 24-12 0-18-10-14-24z",
  "M102 33c2-8 6-13 12-17",
  /* Speech bubble with a tail. */
  "M16 60h20a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4h-9l-6 6v-6h-5a4 4 0 0 1-4-4v-9a4 4 0 0 1 4-4z",
  /* Heart. */
  "M64 84c-9-7-14-13-9-18 3.5-4 9-2 9 2 0-4 5.5-6 9-2 5 5 0 11-9 18z",
  /* Music note. */
  "M102 78a5 3.5 0 1 0 10 0a5 3.5 0 1 0-10 0",
  "M112 78V60",
  "M112 60c7 1 10-2 12-6",
  /* Small sun. */
  "M140 38v14",
  "M133 45h14",
  "M135 40l10 10",
  "M145 40l-10 10",
  /* Small star. */
  "M35 98l1.7 3.5 3.8.5-2.8 2.7.7 3.8-3.4-1.8-3.4 1.8.7-3.8-2.8-2.7 3.8-.5z",
  /* Tiny speech bubble. */
  "M84 128h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-4l-3 3v-3h-3a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z",
];

export function ChatWallpaper({ chatId }: { chatId?: string | null }) {
  const image = useChatWallpaper(chatId);
  const doodle = variant["chat.wallpaper"];
  if (!image && !doodle) return null;
  /* The doodle is ink on the wall: light ink on the dark wall, dark on linen. */
  const ink = scheme === "dark" ? "#E9EDEF" : "#111B21";
  return (
    <View
      pointerEvents="none"
      style={styles.layer}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {image ? (
        <>
          <Image
            source={{ uri: image }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={120}
            accessibilityIgnoresInvertColors
          />
          {/* The mode's own ground over the photo: bubbles stay readable. */}
          <View style={[StyleSheet.absoluteFill, styles.tint]} />
        </>
      ) : null}
      {doodle ? (
        <Svg width="100%" height="100%">
          <Defs>
            <Pattern
              id="ppipac-doodle"
              width={TILE}
              height={TILE}
              patternUnits="userSpaceOnUse"
            >
              {GLYPHS.map((d, index) => (
                <Path
                  key={index}
                  d={d}
                  fill="none"
                  stroke={ink}
                  strokeWidth={1.1}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={OPACITY}
                />
              ))}
            </Pattern>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#ppipac-doodle)" />
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: "hidden",
  },
  tint: { backgroundColor: colors.wall, opacity: WALLPAPER_TINT },
});
