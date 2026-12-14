import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppearanceCard } from "@/components/appearance-preview";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { Segmented } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import {
  APPEARANCES,
  applyAppearanceMode,
  applySchemePreference,
  appearanceOverridesPalette,
  readAppearanceMode,
  readSchemePreference,
  type AppearanceMode,
} from "@/lib/appearance";
import { appearancePreviewTokens } from "@/lib/appearance-preview";
import {
  applyPalette,
  paletteById,
  readPaletteId,
  PALETTES,
  type PaletteId,
} from "@/lib/palettes";
import type { SchemePreference } from "@/lib/scheme";
import { colors, scheme as activeScheme } from "@/lib/theme";

const SCHEME_OPTIONS: Array<{ value: SchemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * Appearance: the scheme control, a gallery of live mode previews, and the
 * palette row when the active mode leaves colour to the user.
 *
 * Tapping a card writes the mode and reloads once (the same path the old
 * picker used); the miniature above it already shows what that reload paints,
 * so nothing has to be imagined from a name.
 */
export function AppearanceSection() {
  const router = useRouter();
  const [mode, setMode] = useState<AppearanceMode>(() => readAppearanceMode());
  const [schemePreference, setSchemePreference] = useState<SchemePreference>(
    () => readSchemePreference(),
  );
  const [paletteId, setPaletteId] = useState<PaletteId>(() => readPaletteId());
  const [paletteOpen, setPaletteOpen] = useState(false);

  const palette = paletteById(paletteId);
  const overridesPalette = appearanceOverridesPalette(mode);

  return (
    <View style={styles.body}>
      <View style={styles.block}>
        <Segmented
          label="Colour scheme"
          value={schemePreference}
          options={SCHEME_OPTIONS}
          onChange={(next) => {
            setSchemePreference(next);
            applySchemePreference(next);
          }}
        />
        <AppText variant="micro" color={colors.moss}>
          {schemePreference === "system"
            ? `Follows the device theme (now ${activeScheme}). A device change applies after the app reloads.`
            : "Applies to every mode. The app restarts once to repaint every screen."}
        </AppText>
      </View>

      <View style={styles.block}>
        <AppText variant="micro" color={colors.moss}>
          Each mode approximates another chat app's wall, bubbles and shapes —
          close, not a copy. Tap a card to switch; the app restarts once to
          repaint every screen.
        </AppText>
        <View
          style={styles.gallery}
          accessibilityRole="radiogroup"
          accessibilityLabel="Appearance mode"
        >
          {APPEARANCES.map((entry) => (
            <AppearanceCard
              key={entry.id}
              name={entry.name}
              note={entry.note}
              active={entry.id === mode}
              tokens={appearancePreviewTokens(
                entry.id,
                activeScheme,
                palette,
              )}
              onPress={() => {
                if (entry.id === mode) return;
                setMode(entry.id);
                applyAppearanceMode(entry.id);
              }}
            />
          ))}
        </View>
      </View>

      {overridesPalette ? (
        <AppText variant="micro" color={colors.moss}>
          This mode brings its own colours. Switch to ppipac to pick a palette.
        </AppText>
      ) : (
        <View style={styles.block}>
          <RowList>
            <SettingsRow
              label="Colour palette"
              value={palette.name}
              onPress={() => setPaletteOpen(true)}
            />
          </RowList>
          <AppText variant="micro" color={colors.moss}>
            The app restarts once to repaint every screen.
          </AppText>
        </View>
      )}

      {/*
        The first-run picker stays reachable: it is the one place that shows
        all four looks with System / Light / Dark at once. Opening it from here
        is a look back — it never clears the "onboarded" flag, so backing out
        cannot make the app ask again on the next launch.
      */}
      <View style={styles.block}>
        <RowList>
          <SettingsRow
            label="Show the design picker again"
            value="First-run screen"
            onPress={() =>
              router.push({
                pathname: "/(auth)/welcome",
                params: { from: "settings" },
              })
            }
          />
        </RowList>
      </View>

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
  body: { gap: 18 },
  block: { gap: 7 },
  gallery: { gap: 10 },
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
