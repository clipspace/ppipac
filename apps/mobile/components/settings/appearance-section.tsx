import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppearancePickerSheet } from "@/components/appearance-picker";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { Sheet } from "@/components/ui/sheet";
import {
  appearanceById,
  appearanceOverridesPalette,
  readAppearanceMode,
} from "@/lib/appearance";
import {
  applyPalette,
  paletteById,
  readPaletteId,
  PALETTES,
  type PaletteId,
} from "@/lib/palettes";
import { colors } from "@/lib/theme";

export function AppearanceSection() {
  const [paletteId, setPaletteId] = useState<PaletteId>(() => readPaletteId());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  return (
    <View style={styles.body}>
      <RowList>
        <SettingsRow
          label="Appearance mode"
          value={appearanceById(readAppearanceMode()).name}
          onPress={() => setAppearanceOpen(true)}
        />
        {appearanceOverridesPalette(readAppearanceMode()) ? null : (
          <SettingsRow
            label="Colour palette"
            value={paletteById(paletteId).name}
            onPress={() => setPaletteOpen(true)}
          />
        )}
      </RowList>
      {appearanceOverridesPalette(readAppearanceMode()) ? (
        <AppText variant="micro" color={colors.moss}>
          This mode brings its own colours. Switch to ppipac to pick a palette.
        </AppText>
      ) : null}

      <AppearancePickerSheet
        visible={appearanceOpen}
        onClose={() => setAppearanceOpen(false)}
      />

      <Sheet visible={paletteOpen} onClose={() => setPaletteOpen(false)}>
        <AppText variant="section">Colour palette</AppText>
        <AppText variant="micro" color={colors.moss}>
          The app restarts once to repaint every screen.
        </AppText>
        <View style={styles.paletteList}>
          {PALETTES.map((palette) => {
            const active = palette.id === paletteId;
            return (
              <Pressable
                key={palette.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${palette.name}. ${palette.note}`}
                onPress={() => {
                  setPaletteId(palette.id);
                  setPaletteOpen(false);
                  applyPalette(palette.id);
                }}
                style={({ pressed }) => [
                  styles.paletteOption,
                  active ? { borderColor: palette.colors.accent } : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.paletteSwatches} accessibilityElementsHidden>
                  {[
                    palette.colors.ground,
                    palette.colors.raised,
                    palette.colors.accent,
                    palette.colors.text,
                  ].map((swatch) => (
                    <View
                      key={swatch}
                      style={[styles.paletteSwatch, { backgroundColor: swatch }]}
                    />
                  ))}
                </View>
                <View style={styles.preferenceCopy}>
                  <AppText variant="body">{palette.name}</AppText>
                  <AppText variant="micro" color={colors.moss}>
                    {palette.note}
                  </AppText>
                </View>
                {active ? (
                  <AppText variant="micro" color={palette.colors.accent}>
                    Now
                  </AppText>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
  paletteList: { gap: 6, paddingTop: 6 },
  paletteOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.rule,
  },
  paletteSwatches: { flexDirection: "row", gap: 3 },
  paletteSwatch: { width: 12, height: 28, borderRadius: 2 },
  preferenceCopy: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
});
