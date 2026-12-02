import { Redirect } from "expo-router";
import { StyleSheet, View } from "react-native";

import { BootScreen } from "@/components/boot-screen";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Screen } from "@/components/ui/screen";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";
import { useRouter } from "expo-router";

export default function Entry() {
  const auth = useAuth();
  const router = useRouter();

  if (auth.status === "booting") {
    return <BootScreen message="Opening the workspace…" />;
  }

  if (auth.status === "needs_setup") {
    return <Redirect href="/setup" />;
  }

  if (auth.status === "restore_failed") {
    return (
      <Screen edges={["top", "bottom"]}>
        <View style={styles.wrap}>
          <View>
            <AppText variant="display" style={styles.wordmark}>
              ppipac
            </AppText>
            <AppText variant="title" style={styles.title}>
              Your server is out of reach.
            </AppText>
            <AppText variant="body" color={colors.moss} style={styles.body}>
              {auth.restoreError ??
                "Check that the server is running and that this phone is on the same network."}
            </AppText>
          </View>

          <View style={styles.actions}>
            <Notice tone="plain">
              The cached conversation list stays on this device. Messages are hidden until
              the vault is unlocked.
            </Notice>
            <Button
              variant="signal"
              onPress={() => void auth.retryRestore()}
              accessibilityLabel="Try reaching the server again"
            >
              Try again
            </Button>
            <TextButton onPress={() => router.push("/setup")} color={colors.moss}>
              Change server address
            </TextButton>
          </View>
        </View>
      </Screen>
    );
  }

  if (auth.status === "signed_out") {
    return <Redirect href="/(auth)/login" />;
  }

  if (auth.status === "locked") {
    return <Redirect href="/(auth)/unlock" />;
  }

  return <Redirect href="/(app)" />;
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    justifyContent: "space-between",
    gap: 32,
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  title: { marginTop: 26 },
  body: { marginTop: 10, maxWidth: 340 },
  actions: { gap: 14 },
});
