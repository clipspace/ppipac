//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * The palette row: one tile per palette, colour only, no names.
 *
 * Jáchym's complaint was that Appearance showed a list of named swatches above
 * a gallery of look cards, so a palette called "Instagram Night" could be
 * picked in ppipac mode and the two looks became one. The row now answers a
 * single question — what colours does ppipac paint? — and answers it in colour.
 * Names live in `accessibilityLabel` only, so a screen reader still hears them.
 *
 * The last tile is custom (`+`, dashed ring): it opens the editor, which writes
 * four colours through the same `ppipac-palette.txt` the stock ids use.
 *
 * When an imitation mode owns the paint, the row is disabled read-only. That is
 * the second half of the fix: a palette tap must never quietly change WhatsApp
 * or Instagram into a ppipac palette.
 */

import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import type { Palette, PaletteScheme } from "@/lib/palettes";
import { useI18n } from "@/lib/i18n";
import { schemePalette } from "@/lib/scheme";
import { colors, radius } from "@/lib/theme";

const TILE = 56;

/** Four stacked bands: ground, surface, ink, accent. No text. */
export function PaletteSwatch({
  palette,
  size = TILE,
}: {
  palette: Palette;
  size?: number;
}) {
  const bands: Array<{ color: string; grow: number }> = [
    { color: palette.colors.ground, grow: 5 },
    { color: palette.colors.surface, grow: 3 },
    { color: palette.colors.text, grow: 3 },
    { color: palette.colors.accent, grow: 2 },
  ];
  return (
    <View
      style={{
        width: size,
        height: size,
        backgroundColor: palette.colors.ground,
      }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {bands.map((band, index) => (
        <View
          key={`${band.color}-${index}`}
          style={{ flex: band.grow, backgroundColor: band.color }}
        />
      ))}
    </View>
  );
}

function PlusBadge() {
  return (
    <View style={styles.plusBadge}>
      <View style={styles.plusH} />
      <View style={styles.plusV} />
    </View>
  );
}

function PaletteTile({
  palette,
  scheme,
  active,
  disabled,
  onPress,
}: {
  palette: Palette;
  scheme: PaletteScheme;
  active: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useI18n();
  const label = [
    palette.name,
    active ? t("settings.appearance.paletteSelected") : null,
    disabled ? t("settings.appearance.paletteUnavailable") : null,
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        active ? styles.tileActive : null,
        disabled ? styles.tileDisabled : null,
        pressed && !disabled ? styles.pressed : null,
      ]}
    >
      <PaletteSwatch palette={schemePalette(palette, scheme)} />
    </Pressable>
  );
}

function CustomTile({
  palette,
  scheme,
  active,
  disabled,
  onPress,
}: {
  palette: Palette;
  scheme: PaletteScheme;
  active: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useI18n();
  const shown = schemePalette(palette, scheme);
  const label = [
    t("settings.appearance.customPalette"),
    active ? t("settings.appearance.paletteSelected") : null,
    disabled
      ? t("settings.appearance.paletteUnavailable")
      : t("settings.appearance.customPaletteHint"),
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        styles.customTile,
        active ? styles.tileActive : null,
        disabled ? styles.tileDisabled : null,
        pressed && !disabled ? styles.pressed : null,
      ]}
    >
      {active ? (
        <PaletteSwatch palette={shown} />
      ) : (
        <View style={styles.customEmpty}>
          <PlusBadge />
        </View>
      )}
      {active ? (
        <View style={styles.plusOverlay} pointerEvents="none">
          <PlusBadge />
        </View>
      ) : null}
    </Pressable>
  );
}

export function PaletteStrip({
  palettes,
  scheme,
  paletteId,
  customPalette,
  disabled,
  onSelect,
  onCustom,
}: {
  /** `USER_PALETTES` from `palettes.ts`; passed in so the strip stays pure. */
  palettes: Palette[];
  /** The active Light/Dark choice: a tile shows what tapping it will paint. */
  scheme: PaletteScheme;
  paletteId: string;
  customPalette: Palette;
  disabled: boolean;
  onSelect: (palette: Palette) => void;
  onCustom: () => void;
}) {
  const { t } = useI18n();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityLabel={t("settings.appearance.colourPalette")}
    >
      {palettes.map((palette) => (
        <PaletteTile
          key={palette.id}
          palette={palette}
          scheme={scheme}
          active={palette.id === paletteId}
          disabled={disabled}
          onPress={() => onSelect(palette)}
        />
      ))}
      <CustomTile
        palette={customPalette}
        scheme={scheme}
        active={paletteId === "custom"}
        disabled={disabled}
        onPress={onCustom}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  tile: {
    borderRadius: radius.card,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: colors.rule,
  },
  tileActive: { borderColor: colors.text },
  tileDisabled: { opacity: 0.3 },
  customTile: { borderStyle: "dashed" },
  customEmpty: {
    width: TILE,
    height: TILE,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
  },
  plusOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  plusBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.paper,
    borderWidth: 1,
    borderColor: colors.text,
  },
  plusH: {
    position: "absolute",
    width: 10,
    height: 1.5,
    backgroundColor: colors.text,
  },
  plusV: {
    position: "absolute",
    width: 1.5,
    height: 10,
    backgroundColor: colors.text,
  },
  pressed: { opacity: 0.7 },
});
