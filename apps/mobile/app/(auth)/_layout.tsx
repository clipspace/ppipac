import { Stack, usePathname } from "expo-router";

import { BootScreen } from "@/components/boot-screen";
import { AuthRedirect } from "@/components/error-boundary";
import { useAuth } from "@/lib/auth";
import { decideAuthRoute } from "@/lib/auth-route";
import { colors } from "@/lib/theme";

export default function AuthLayout() {
  const { status } = useAuth();
  const pathname = usePathname();

  const decision = decideAuthRoute(status, "auth", pathname);
  if (decision.kind === "boot") {
    return <BootScreen message="Opening the workspace…" />;
  }
  if (decision.kind === "redirect") {
    return <AuthRedirect href={decision.href} />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.paper },
        animation: "fade",
        animationDuration: 180,
      }}
    />
  );
}
