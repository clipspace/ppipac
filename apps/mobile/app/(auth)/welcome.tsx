//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * First run: choose the look, before the inbox.
 *
 * One screen, no tabs. The five cards are the same live miniatures Settings
 * uses (`AppearanceCard` / `appearancePreviewTokens`), with YORD first as the
 * default and ppipac labelled as the original, so the yellow-brown ppipac
 * palette is a visible choice and not a hidden default. Tapping a card writes
 * the mode through `applyAppearanceMode` immediately — the app really reloads
 * and repaints, the same path Settings has always used. The step itself is
 * only marked done on the primary button or on Skip (`lib/onboarding.ts`), so
 * a killed app comes straight back here with the already-applied look still
 * selected.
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
import { useI18n } from "@/lib/i18n";
import { markOnboarded, markOnboardingOpen, onboardingChoices } from "@/lib/onboarding";
import { paletteById, readPaletteId } from "@/lib/palettes";
import type { SchemePreference } from "@/lib/scheme";
import { colors, scheme as activeScheme } from "@/lib/theme";

export default function WelcomeScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const schemeOptions: Array<{ value: SchemePreference; label: string }> = [
    { value: "system", label: t("welcome.schemeSystem") },
    { value: "light", label: t("welcome.schemeLight") },
    { value: "dark", label: t("welcome.schemeDark") },
  ];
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
      title={replay ? t("welcome.designPickerTitle") : t("welcome.title")}
      lede={
        replay ? t("welcome.designPickerLede") : t("welcome.lede")
      }
    >
      <View style={styles.block}>
        <Segmented
          label={t("welcome.colourScheme")}
          value={schemePreference}
          options={schemeOptions}
          onChange={(next) => {
            setSchemePreference(next);
            applySchemePreference(next);
          }}
        />
        <AppText variant="micro" color={colors.moss}>
          {schemePreference === "system"
            ? t("welcome.schemeSystemHint", { scheme: activeScheme })
            : t("welcome.schemeRestartHint")}
        </AppText>
      </View>

      <View
        style={styles.gallery}
        accessibilityRole="radiogroup"
        accessibilityLabel={t("welcome.designLabel")}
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
        {t("welcome.originalNote")}
      </AppText>

      <Button variant="signal" onPress={finish}>
        {replay ? t("common.done") : t("welcome.useThisLook")}
      </Button>
      {replay ? null : (
        <TextButton onPress={finish} color={colors.moss}>
          {t("welcome.skip")}
        </TextButton>
      )}
      <AppText variant="micro">
        {t("welcome.footnote")}
      </AppText>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  block: { gap: 7 },
  gallery: { gap: 10 },
});
