import {
  Stack,
  useGlobalSearchParams,
  usePathname,
  useRouter,
} from "expo-router";
import { useEffect, useMemo, useRef } from "react";
import { View } from "react-native";

import { AppDock } from "@/components/app-dock";
import { AvatarViewerProvider } from "@/components/avatar-viewer";
import { BootScreen } from "@/components/boot-screen";
import { AuthRedirect } from "@/components/error-boundary";
import { InAppNotice } from "@/components/in-app-notice";
import { FlyingLikeOverlay } from "@/components/flying-like-overlay";
import { ReactionBurst } from "@/components/reaction-burst";
import { ServerBackupGate } from "@/components/server-backup-gate";
import { useAuth } from "@/lib/auth";
import { decideAuthRoute, isSharePathname } from "@/lib/auth-route";
import { parseDriveCallbackParams } from "@/lib/drive-backup";
import {
  driveCallbackRoute,
  rememberPendingDriveCallback,
  shouldRememberDriveCallback,
  takePendingDriveCallback,
} from "@/lib/drive-callback-pending";
import { useI18n } from "@/lib/i18n";
import { shouldShowOnboarding } from "@/lib/onboarding";
import { useShareIntentValue } from "@/lib/share-intent-native";
import { colors } from "@/lib/theme";

/**
 * The inbox is the anchor: a cold start directly into a conversation (e.g. a
 * notification tap) still seeds the inbox underneath, so back returns there
 * instead of closing the app.
 */
export const unstable_settings = { anchor: "index" };

export default function WorkspaceLayout() {
  const { t } = useI18n();
  const { status } = useAuth();
  const { hasShareIntent } = useShareIntentValue();
  const pathname = usePathname();
  const router = useRouter();
  const globalParams = useGlobalSearchParams<{
    drive?: string | string[];
    reason?: string | string[];
  }>();
  const rawDrive = globalParams.drive;
  const rawReason = globalParams.reason;
  const driveCallback = useMemo(
    () => parseDriveCallbackParams({ drive: rawDrive, reason: rawReason }),
    [rawDrive, rawReason],
  );
  const driveCallbackKey = driveCallback
    ? `${driveCallback.result}|${driveCallback.reason ?? ""}`
    : null;
  const rememberDriveCallback = shouldRememberDriveCallback(
    status,
    pathname,
    driveCallback,
  );
  const restoredDriveCallbackRef = useRef(false);

  // A locked cold start from `ppipac://settings?drive=...` is redirected to
  // `/unlock`, which drops the query. Save the callback until the vault opens.
  useEffect(() => {
    if (!rememberDriveCallback || !driveCallback) return;
    void rememberPendingDriveCallback(driveCallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, pathname, driveCallbackKey, rememberDriveCallback]);

  useEffect(() => {
    if (status !== "unlocked" || restoredDriveCallbackRef.current) return;
    restoredDriveCallbackRef.current = true;
    void takePendingDriveCallback().then((pending) => {
      if (!pending) return;
      try {
        router.replace(driveCallbackRoute(pending));
      } catch {
        // Router not ready; the callback stays consumed and the user can retry.
      }
    });
  }, [router, status]);

  const pendingShare = status === "unlocked" && hasShareIntent;

  const decision = decideAuthRoute(status, "app", pathname, { pendingShare });
  if (decision.kind === "boot") {
    return <BootScreen message={t("boot.openingWorkspace")} />;
  }
  if (decision.kind === "pending-share") {
    return <BootScreen message={t("boot.openingShare")} />;
  }
  if (decision.kind === "redirect") {
    return <AuthRedirect href={decision.href} />;
  }
  /*
   * First run, before the inbox: one design screen. The flag lives on this
   * device, so a second login never sees it and a fresh install sees it once.
   * `lib/onboarding.ts` spells out the four cases; Skip writes the flag.
   * While a share is pending (or /share is on top), let ShareIntentGate open
   * the share screen instead of racing an onboarding redirect.
   */
  if (
    !pendingShare &&
    !isSharePathname(pathname) &&
    shouldShowOnboarding()
  ) {
    return <AuthRedirect href="/(auth)/welcome" />;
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
              animationDuration: tabSwipe ? 0 : 220,
            };
          }}
        >
          <Stack.Screen
            name="index"
            options={({ route }) =>
              (route.params as { tabSwipe?: string } | undefined)?.tabSwipe ===
              "1"
                ? { animation: "none", animationDuration: 0 }
                : { animation: "fade", animationDuration: 220 }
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
        <ServerBackupGate />
      </View>
    </AvatarViewerProvider>
  );
}
