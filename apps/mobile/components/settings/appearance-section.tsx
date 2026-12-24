import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Segmented } from "@/components/ui/field";
import { useI18n } from "@/lib/i18n";
import {
  applySchemePreference,
  SCHEME_PREFERENCES,
  type SchemePreference,
} from "@/lib/scheme";
import { createStyles,
  colors,
  useResolvedScheme,
  useSchemePreference,
  useThemeVersion,
} from "@/lib/theme";

/**
 * Appearance: the one remaining appearance control is the M3 color scheme,
 * System | Light | Dark. Switching applies live with no restart and persists
 * under the canonical `appearanceScheme` key (`ppipac-m3-scheme.txt`).
 */
export function AppearanceSection() {
  const { t } = useI18n();
  const preference = useSchemePreference();
  const resolved = useResolvedScheme();
  useThemeVersion();
  const labelKeys: Record<SchemePreference, string> = {
    system: "settings.appearance.schemeSystem",
    light: "settings.appearance.schemeLight",
    dark: "settings.appearance.schemeDark",
  };
  const options = SCHEME_PREFERENCES.map((value) => ({
    value,
    label: t(labelKeys[value] as Parameters<typeof t>[0]),
  }));

  return (
    <View style={styles.body}>
      <View style={styles.block}>
        <Segmented
          label={t("settings.appearance.colourScheme")}
          variant="pill"
          value={preference}
          options={options}
          onChange={(next) => {
            applySchemePreference(next);
          }}
        />
        {preference === "system" ? (
          <AppText variant="micro" color={colors.onSurfaceVariant}>
            {t("settings.appearance.followsDeviceTheme", { scheme: resolved })}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = createStyles(() => ({
  body: { gap: 18 },
  block: { gap: 8 },
}));
