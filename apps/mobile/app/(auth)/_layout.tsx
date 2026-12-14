import { Redirect, Stack, usePathname } from "expo-router";

import { BootScreen } from "@/components/boot-screen";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function AuthLayout() {
  const { status } = useAuth();
  const pathname = usePathname();
  /**
   * The first-run design picker lives in this group so the workspace layout can
   * send a fresh account straight here. It is the one signed-in screen that is
   * not the workspace, hence the exemption below.
   */
  const designPicker = pathname.endsWith("/welcome");

  if (status === "booting") return <BootScreen message="Opening the workspace…" />;
  if (status === "needs_setup") return <Redirect href="/setup" />;
  if (status === "restore_failed") return <Redirect href="/" />;
  if (status === "unlocked" && !designPicker) return <Redirect href="/(app)" />;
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
