//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * First run: choose the look, before the inbox.
 *
 * One screen, no tabs. The four cards are the same live miniatures Settings
 * uses (`AppearanceCard` / `appearancePreviewTokens`), with ppipac first and
 * labelled as the original, so the yellow-brown ppipac palette is a visible
 * choice and not a hidden default. Tapping a card writes the mode through
 * `applyAppearanceMode` immediately — the app really reloads and repaints, the
 * same path Settings has always used. The step itself is only marked done on
 * the primary button or on Skip (`lib/onboarding.ts`), so a killed app comes
 * straight back here with the already-applied look still selected.
 *
 * Reachable twice: as the gate after registration and, unchanged, from
 * Appearance settings with `?from=settings`. The replay never clears the
 * "onboarded" flag; it only reopens the screen.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AppearanceCard } from "@/components/appearance-preview";
import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Segmented } from "@/components/ui/field";
import {
  applyAppearanceMode,
  applySchemePreference,
  readAppearanceMode,
  readSchemePreference,
  type AppearanceMode,
} from "@/lib/appearance";
import { appearancePreviewTokens } from "@/lib/appearance-preview";
import { markOnboarded, markOnboardingOpen, onboardingChoices } from "@/lib/onboarding";
import { paletteById, readPaletteId } from "@/lib/palettes";
import type { SchemePreference } from "@/lib/scheme";
import { colors, scheme as activeScheme } from "@/lib/theme";

const SCHEME_OPTIONS: Array<{ value: SchemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export default function WelcomeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const from = Array.isArray(params.from) ? params.from[0] : params.from;
  /** Opened from Appearance settings: it is a look back, not a first run. */
  const replay = from === "settings";

  const [mode, setMode] = useState<AppearanceMode>(() => readAppearanceMode());
  const [schemePreference, setSchemePreference] = useState<SchemePreference>(
    () => readSchemePreference(),
  );
  const palette = paletteById(readPaletteId());
  const choices = onboardingChoices(palette);

  /**
   * The step is done either way: "Use this look" and "Skip" both write the
   * flag, because a skip is a decision and must not be asked again. A killed
   * app before this point reopens the screen with the pick already stored.
   */
  function finish() {
    markOnboarded();
    if (replay && router.canGoBack()) router.back();
    else router.replace("/(app)");
  }

  return (
    <AuthShell
      title={replay ? "Design picker" : "Choose your look"}
      lede={
        replay
          ? "The same picker you saw on your first run. Tap a look to apply it; nothing changes until you do."
          : "Four looks ship with ppipac. Tap one and the app repaints at once — the ppipac look is the original, and it keeps your own palette."
      }
    >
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
            : "Applies to every look. The app restarts once to repaint every screen."}
        </AppText>
      </View>

      <View
        style={styles.gallery}
        accessibilityRole="radiogroup"
        accessibilityLabel="Design"
      >
        {choices.map((choice) => (
          <AppearanceCard
            key={choice.id}
            name={choice.name}
            note={choice.note}
            tag={choice.tag || undefined}
            active={choice.id === mode}
            tokens={appearancePreviewTokens(choice.id, activeScheme, palette)}
            onPress={() => {
              if (choice.id === mode) return;
              setMode(choice.id);
              // First run only: the mode is about to be stored, which must not
              // be mistaken for "the step is over". A replay never re-opens it.
              if (!replay) markOnboardingOpen();
              // Writes the mode and reloads once, so the app truly repaints.
              applyAppearanceMode(choice.id);
            }}
          />
        ))}
      </View>

      <AppText variant="micro" color={colors.moss}>
        ppipac is the original look and the only one that follows your palette.
        The others bring their own colours — close imitations, not copies.
      </AppText>

      <Button variant="signal" onPress={finish}>
        {replay ? "Done" : "Use this look"}
      </Button>
      {replay ? null : (
        <TextButton onPress={finish} color={colors.moss}>
          Skip — keep the current look
        </TextButton>
      )}
      <AppText variant="micro">
        Tapping a card applies it immediately and restarts the app once. If you
        close the app before finishing, this screen comes back with your pick
        already saved.
      </AppText>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  block: { gap: 7 },
  gallery: { gap: 10 },
});
