import { StyleSheet, View } from "react-native";

import { translateCurrent } from "@/lib/i18n/locales";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { Screen } from "./ui/screen";
import { AppText } from "./ui/app-text";

export function BootScreen({ message }: { message?: string }) {
  useThemeVersion();
  const shown = message ?? translateCurrent("boot.reaching");
  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.wrap}>
        <View>
          <AppText variant="display" style={styles.wordmark}>
            ppipac
          </AppText>
          <AppText variant="statement" style={styles.statement}>
            {translateCurrent("boot.statement")}
          </AppText>
        </View>
        <AppText variant="meta" color={colors.moss}>
          {shown}
        </AppText>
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
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  statement: { marginTop: 14, maxWidth: 290 },
}));
