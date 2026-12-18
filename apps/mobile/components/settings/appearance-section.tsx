import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppearanceCard } from "@/components/appearance-preview";
import { PaletteEditor } from "@/components/settings/palette-editor";
import { PaletteStrip } from "@/components/settings/palette-strip";
import {
  AvatarShapeSetting,
  EmojiBackgroundSetting,
  GenZModeSetting,
  WallpaperSetting,
} from "@/components/settings/appearance-options";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { useDialog } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/field";
import {
  APPEARANCES,
  applyAppearanceMode,
  applySchemePreference,
  appearanceOverridesPalette,
  readAppearanceMode,
  readSchemePreference,
  writeAppearanceMode,
  writeSchemePreference,
  type AppearanceMode,
} from "@/lib/appearance";
import { appearancePreviewTokens } from "@/lib/appearance-preview";
import {
  removeWallpaperFiles,
  resetAppearanceExtras,
} from "@/lib/appearance-extras";
import { setGenZMode } from "@/lib/gen-z";
import { clearAllChatWallpapers } from "@/lib/local-prefs";
import {
  applyPalette,
  paletteById,
  readPaletteId,
  reloadBundle,
  resetPalette,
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
 * 3. the look gallery — every look, each with its own live miniature.
 * 4. the first-run picker, still reachable, as a look back.
 *
 * The palette row is disabled while an imitation mode owns the paint: those
 * looks bring their own ground, bubbles and chrome, so tapping a swatch could
 * otherwise silently repaint them as ppipac.
 */
export function AppearanceSection() {
  const router = useRouter();
  const dialog = useDialog();
  const [mode, setMode] = useState<AppearanceMode>(() => readAppearanceMode());
  const [schemePreference, setSchemePreference] = useState<SchemePreference>(
    () => readSchemePreference(),
  );
  const [paletteId, setPaletteId] = useState<PaletteId>(() => readPaletteId());
  const [customOpen, setCustomOpen] = useState(false);

  const palette = paletteById(paletteId);
  const customPalette = paletteById("custom");
  const overridesPalette = appearanceOverridesPalette(mode);

  /**
   * Back to what a fresh install has: ppipac, graphite, the device scheme, no
   * wallpaper, circle avatars, emoji bubbles bare. The three file-backed
   * choices are written first, then the kv ones (a reload must not race an
   * unfinished write), then the bundle restarts once so baked styles follow.
   */
  async function performReset() {
    writeAppearanceMode("ppipac");
    // Drops the saved custom colours too, so picking "custom" later cannot
    // revive a palette the reset was supposed to forget.
    resetPalette();
    writeSchemePreference("system");
    setMode("ppipac");
    setPaletteId("graphite");
    setSchemePreference("system");
    const chatWallpapers = await clearAllChatWallpapers();
    removeWallpaperFiles(chatWallpapers);
    await resetAppearanceExtras();
    await setGenZMode(false);
    reloadBundle();
  }

  function confirmReset() {
    dialog.show({
      title: "Reset appearance?",
      message:
        "Mode, palette, colour scheme, wallpapers, avatar shape, the emoji background and Gen Z mode go back to their defaults. The app restarts once.",
      actions: [
        { label: "Cancel", cancel: true },
        {
          label: "Reset",
          destructive: true,
          onPress: () => void performReset(),
        },
      ],
    });
  }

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
            ? "This look brings its own colours."
            : "Tap a colour to repaint every screen; the app restarts once."}
        </AppText>
      </View>

      <View style={styles.block}>
        <Segmented
          label="Colour scheme"
          variant="pill"
          value={schemePreference}
          options={SCHEME_OPTIONS}
          onChange={(next) => {
            setSchemePreference(next);
            applySchemePreference(next);
          }}
        />
        <AppText variant="micro" color={colors.moss}>
          {schemePreference === "system"
            ? `Follows the device theme (now ${activeScheme}).`
            : "Applies to every mode; the app restarts once."}
        </AppText>
      </View>

      <View style={styles.block}>
        <AppText variant="micro" color={colors.moss}>
          Each look brings its own palette, wall, bubbles and shapes; YORD is
          the studio theme from yotim.
        </AppText>
        <View
          style={styles.gallery}
          accessibilityRole="radiogroup"
          accessibilityLabel="Appearance mode"
        >
          {APPEARANCES.map((entry) => (
            <View key={entry.id} style={styles.galleryItem}>
              <AppearanceCard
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
            </View>
          ))}
        </View>
      </View>

      {/* Wallpaper, avatar shape and the emoji bubble: the Beeper extras. */}
      <View style={styles.block}>
        <WallpaperSetting />
      </View>

      <View style={styles.block}>
        <AvatarShapeSetting />
      </View>

      <View style={styles.block}>
        <EmojiBackgroundSetting />
      </View>

      <View style={styles.block}>
        <GenZModeSetting />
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

      <View style={styles.block}>
        <RowList>
          <SettingsRow
            label="Reset to defaults"
            value="Appearance"
            danger
            onPress={confirmReset}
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
  /* Two previews per row; each card keeps its own miniature. */
  gallery: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  galleryItem: { flexBasis: "47%", flexGrow: 1 },
});
