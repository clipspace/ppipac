import { Redirect, Stack } from "expo-router";
import { View } from "react-native";

import { AvatarViewerProvider } from "@/components/avatar-viewer";
import { BootScreen } from "@/components/boot-screen";
import { InAppNotice } from "@/components/in-app-notice";
import { ReactionBurst } from "@/components/reaction-burst";
import { useAuth } from "@/lib/auth";
import { shouldShowOnboarding } from "@/lib/onboarding";
import { colors } from "@/lib/theme";

export default function WorkspaceLayout() {
  const { status } = useAuth();

  if (status === "booting") return <BootScreen message="Opening the workspace…" />;
  if (status === "needs_setup") return <Redirect href="/setup" />;
  if (status === "restore_failed") return <Redirect href="/" />;
  if (status === "signed_out") return <Redirect href="/(auth)/login" />;
  if (status === "locked") return <Redirect href="/(auth)/unlock" />;
  /*
   * First run, before the inbox: one design screen. The flag lives on this
   * device, so a second login never sees it and a fresh install sees it once.
   * `lib/onboarding.ts` spells out the four cases; Skip writes the flag.
   */
  if (shouldShowOnboarding()) return <Redirect href="/(auth)/welcome" />;

  return (
    <AvatarViewerProvider>
      <View style={{ flex: 1 }}>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.paper },
            animation: "slide_from_right",
            animationDuration: 220,
          }}
        >
          <Stack.Screen name="index" options={{ animation: "fade" }} />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="accounts" />
          <Stack.Screen name="saved" />
          <Stack.Screen name="rules" />
          <Stack.Screen name="search" />
          <Stack.Screen name="scheduled" />
          <Stack.Screen name="reminders" />
          <Stack.Screen
            name="picker"
            options={{
              animation: "fade",
              presentation: "fullScreenModal",
              gestureEnabled: false,
            }}
          />
          <Stack.Screen
            name="assistant"
            options={{ presentation: "modal", animation: "slide_from_bottom" }}
          />
          <Stack.Screen
            name="connect"
            options={{ presentation: "modal", animation: "slide_from_bottom" }}
          />
        </Stack>
        <InAppNotice />
        <ReactionBurst />
      </View>
    </AvatarViewerProvider>
  );
}
