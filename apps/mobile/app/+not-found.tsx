import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors, space } from "@/lib/theme";

/**
 * Unmatched links land here instead of an empty navigator. Like the error
 * boundary, it always paints a way back to the app.
 */
export default function NotFoundScreen() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.wrap}>
        <View>
          <AppText variant="display" style={styles.wordmark}>
            ppipac
          </AppText>
          <AppText variant="title" style={styles.title}>
            {t("notFound.title")}
          </AppText>
          <AppText variant="meta" color={colors.moss} style={styles.message}>
            {t("notFound.message")}
          </AppText>
        </View>
        <Button
          variant="signal"
          onPress={() => router.replace("/")}
          accessibilityLabel={t("notFound.open")}
        >
          {t("notFound.open")}
        </Button>
      </View>
    </Screen>
  );
}

const styles = createStyles(() => ({
  wrap: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    justifyContent: "space-between",
    gap: space.xxl,
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  title: { marginTop: 26 },
  message: { marginTop: 10, maxWidth: 340 },
}));
