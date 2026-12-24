import { Stack, usePathname } from "expo-router";
import { View } from "react-native";

import { AppDock } from "@/components/app-dock";
import { AvatarViewerProvider } from "@/components/avatar-viewer";
import { BootScreen } from "@/components/boot-screen";
import { AuthRedirect } from "@/components/error-boundary";
import { InAppNotice } from "@/components/in-app-notice";
import { FlyingLikeOverlay } from "@/components/flying-like-overlay";
import { ReactionBurst } from "@/components/reaction-burst";
import { useAuth } from "@/lib/auth";
import { decideAuthRoute } from "@/lib/auth-route";
import { useI18n } from "@/lib/i18n";
import { m3MotionPatterns } from "@/lib/m3-motion";
import { colors, useThemeVersion } from "@/lib/theme";

/**
 * The inbox is the anchor: a cold start directly into a conversation (e.g. a
 * notification tap) still seeds the inbox underneath, so back returns there
 * instead of closing the app.
 */
export const unstable_settings = { anchor: "index" };

export default function WorkspaceLayout() {
  useThemeVersion();
  const { t } = useI18n();
  const { status } = useAuth();
  const pathname = usePathname();

  const decision = decideAuthRoute(status, "app", pathname);
  if (decision.kind === "boot") {
    return <BootScreen message={t("boot.openingWorkspace")} />;
  }
  if (decision.kind === "pending-share") {
    return <BootScreen message={t("boot.openingShare")} />;
  }
  if (decision.kind === "redirect") {
    return <AuthRedirect href={decision.href} />;
  }

  return (
    <AvatarViewerProvider>
      <View style={{ flex: 1 }}>
        <Stack
          screenOptions={({ route }) => {
            // TabSwipe already animated the page off-screen before navigating;
            // the stack must not add its own slide on top of that.
            const tabSwipe =
              (route.params as { tabSwipe?: string } | undefined)?.tabSwipe ===
              "1";
            return {
              headerShown: false,
              contentStyle: { backgroundColor: colors.paper },
              animation: tabSwipe ? "none" : "slide_from_right",
              animationDuration: tabSwipe
                ? 0
                : m3MotionPatterns.screenTransition.duration,
            };
          }}
        >
          <Stack.Screen
            name="index"
            options={({ route }) =>
              (route.params as { tabSwipe?: string } | undefined)?.tabSwipe ===
              "1"
                ? { animation: "none", animationDuration: 0 }
                : {
                    animation: "fade",
                    animationDuration: m3MotionPatterns.screenTransition.duration,
                  }
            }
          />
          <Stack.Screen name="chat/[id]" dangerouslySingular />
          <Stack.Screen name="settings" />
          <Stack.Screen name="experimental/instagram" />
          <Stack.Screen name="experimental/feed" />
          <Stack.Screen name="experimental/tiktok-chats" />
          <Stack.Screen name="accounts" />
          <Stack.Screen name="sms-setup" />
          <Stack.Screen name="sms-new" />
          <Stack.Screen name="new-chat" />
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
            name="camera"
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
        {/* Below the stack, so screens (and the inbox FAB) end above it. */}
        <AppDock />
        <InAppNotice />
        <ReactionBurst />
        <FlyingLikeOverlay />
      </View>
    </AvatarViewerProvider>
  );
}
