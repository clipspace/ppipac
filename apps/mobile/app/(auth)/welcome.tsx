/**
 * Plain welcome screen (no appearance cards or look gallery). The app has one
 * visual system (Material Design 3 baseline); the only choice here, also
 * available in Settings → Appearance, is the color scheme.
 */

import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/field";
import { useI18n } from "@/lib/i18n";
import {
  applySchemePreference,
  SCHEME_PREFERENCES,
  type SchemePreference,
} from "@/lib/scheme";
import { createStyles, useThemeVersion, colors, useResolvedScheme, useSchemePreference } from "@/lib/theme";

export default function WelcomeScreen() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();
  const preference = useSchemePreference();
  const resolved = useResolvedScheme();
  const labelKeys: Record<SchemePreference, string> = {
    system: "welcome.schemeSystem",
    light: "welcome.schemeLight",
    dark: "welcome.schemeDark",
  };
  const options = SCHEME_PREFERENCES.map((value) => ({
    value,
    label: t(labelKeys[value] as Parameters<typeof t>[0]),
  }));

  return (
    <AuthShell title={t("welcome.title")} lede={t("welcome.lede")}>
      <View style={styles.block}>
        <Segmented
          label={t("welcome.colourScheme")}
          value={preference}
          options={options}
          onChange={(next) => {
            applySchemePreference(next);
          }}
        />
        {preference === "system" ? (
          <AppText variant="micro" color={colors.onSurfaceVariant}>
            {t("welcome.schemeSystemHint", { scheme: resolved })}
          </AppText>
        ) : null}
      </View>
      <Button variant="signal" onPress={() => router.replace("/(app)")}>
        {t("welcome.continue")}
      </Button>
    </AuthShell>
  );
}

const styles = createStyles(() => ({
  block: { gap: 8 },
}));
