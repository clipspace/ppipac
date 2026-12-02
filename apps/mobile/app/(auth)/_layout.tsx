import { Redirect, Stack, usePathname } from "expo-router";

import { BootScreen } from "@/components/boot-screen";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function AuthLayout() {
  const { status } = useAuth();
  const pathname = usePathname();

  if (status === "booting") return <BootScreen message="Opening the workspace…" />;
  if (status === "needs_setup") return <Redirect href="/setup" />;
  if (status === "restore_failed") return <Redirect href="/" />;
  if (status === "unlocked") return <Redirect href="/(app)" />;
  if (status === "locked" && !pathname.endsWith("/unlock")) {
    return <Redirect href="/(auth)/unlock" />;
  }
  if (status === "signed_out" && pathname.endsWith("/unlock")) {
    return <Redirect href="/(auth)/login" />;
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
