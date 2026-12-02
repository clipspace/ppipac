import { StyleSheet, View } from "react-native";

import { colors } from "@/lib/theme";
import { Screen } from "./ui/screen";
import { AppText } from "./ui/app-text";

export function BootScreen({ message = "Reaching your server…" }: { message?: string }) {
  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.wrap}>
        <View>
          <AppText variant="display" style={styles.wordmark}>
            ppipac
          </AppText>
          <AppText variant="statement" style={styles.statement}>
            A control room for conversations that live on your machine.
          </AppText>
        </View>
        <AppText variant="meta" color={colors.moss}>
          {message}
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    justifyContent: "space-between",
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  statement: { marginTop: 14, maxWidth: 290 },
});
