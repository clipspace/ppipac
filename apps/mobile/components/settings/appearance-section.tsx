import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppearanceCard } from "@/components/appearance-preview";
import { PaletteEditor } from "@/components/settings/palette-editor";
import { PaletteStrip } from "@/components/settings/palette-strip";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { Segmented } from "@/components/ui/field";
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
  USER_PALETTES,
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
 * Appearance, in the order the question is actually asked:
 *
 * 1. the palette row — colour tiles, no names, custom last. It is the first
 *    thing on screen because "which colours does ppipac paint" is the choice
 *    most people came for, and because the named swatch list that used to sit
 *    at the bottom is exactly what let ppipac look like Instagram.
 * 2. the light/dark preference — it applies to every look.
 * 3. the mode gallery — the four looks, each with its own live miniature.
 * 4. the first-run picker, still reachable, as a look back.
 *
 * The palette row is disabled while an imitation mode owns the paint: those
 * looks bring their own ground, bubbles and chrome, so tapping a swatch could
 * otherwise silently repaint them as ppipac.
 */
export function AppearanceSection() {
  const router = useRouter();
  const [mode, setMode] = useState<AppearanceMode>(() => readAppearanceMode());
  const [schemePreference, setSchemePreference] = useState<SchemePreference>(
    () => readSchemePreference(),
  );
  const [paletteId, setPaletteId] = useState<PaletteId>(() => readPaletteId());
  const [customOpen, setCustomOpen] = useState(false);

  const palette = paletteById(paletteId);
  const customPalette = paletteById("custom");
  const overridesPalette = appearanceOverridesPalette(mode);

  return (
    <View style={styles.body}>
      <View style={styles.block}>
        <PaletteStrip
          palettes={USER_PALETTES}
          scheme={activeScheme}
          paletteId={paletteId}
          customPalette={customPalette}
          disabled={overridesPalette}
          onSelect={(entry) => {
            if (overridesPalette) return;
            setPaletteId(entry.id);
            applyPalette(entry.id);
          }}
          onCustom={() => {
            if (overridesPalette) return;
            setCustomOpen(true);
          }}
        />
        <AppText variant="micro" color={colors.moss}>
          {overridesPalette
            ? "This look brings its own colours — switch to ppipac to choose a palette."
            : "Tap a colour to repaint every screen; the app restarts once. The + builds your own from a ground, a surface, an ink and an accent."}
        </AppText>
      </View>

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
          close, not a copy. Every mode paints its own background; ppipac is the
          original and the only one that follows your palette. Tap a card to
          switch; the app restarts once to repaint every screen.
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

      <PaletteEditor
        visible={customOpen}
        onClose={() => setCustomOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 18 },
  block: { gap: 7 },
  gallery: { gap: 10 },
});
