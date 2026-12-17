import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { colors, space } from "@/lib/theme";

/**
 * Unmatched links land here instead of an empty navigator. Like the error
 * boundary, it always paints a way back to the app.
 */
export default function NotFoundScreen() {
  const router = useRouter();

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.wrap}>
        <View>
          <AppText variant="display" style={styles.wordmark}>
            ppipac
          </AppText>
          <AppText variant="title" style={styles.title}>
            This screen does not exist.
          </AppText>
          <AppText variant="meta" color={colors.moss} style={styles.message}>
            The link may be old or mistyped.
          </AppText>
        </View>
        <Button
          variant="signal"
          onPress={() => router.replace("/")}
          accessibilityLabel="Open ppipac"
        >
          Open ppipac
        </Button>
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
    gap: space.xxl,
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  title: { marginTop: 26 },
  message: { marginTop: 10, maxWidth: 340 },
});
