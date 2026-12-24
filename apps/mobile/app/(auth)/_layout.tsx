import { Stack, usePathname } from "expo-router";

import { BootScreen } from "@/components/boot-screen";
import { AuthRedirect } from "@/components/error-boundary";
import { useAuth } from "@/lib/auth";
import { decideAuthRoute } from "@/lib/auth-route";
import { useI18n } from "@/lib/i18n";
import { useShareIntentValue } from "@/lib/share-intent-native";
import { useThemeVersion, colors } from "@/lib/theme";
import { m3MotionPatterns } from "@/lib/m3-motion";

export default function AuthLayout() {
  useThemeVersion();
  const { t } = useI18n();
  const { status } = useAuth();
  const { hasShareIntent } = useShareIntentValue();
  const pathname = usePathname();
  const pendingShare = status === "unlocked" && hasShareIntent;

  const decision = decideAuthRoute(status, "auth", pathname, { pendingShare });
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
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.surface },
        animation: "fade",
        animationDuration: m3MotionPatterns.screenTransition.duration,
      }}
    />
  );
}
