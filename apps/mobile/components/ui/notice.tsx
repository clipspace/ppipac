import type { ReactNode } from "react";
import { View } from "react-native";

import { m3Shape } from "@/lib/m3";
import { colors, createStyles, useThemeVersion } from "@/lib/theme";
import { AppText } from "./app-text";

export type NoticeTone = "plain" | "warn" | "danger" | "signal" | "offline";

/**
 * M3 inline notice/banner. Error = errorContainer/onErrorContainer, warning =
 * tertiaryContainer/onTertiaryContainer, success/attention = primaryContainer/
 * onPrimaryContainer. Colors are resolved at render time (live theme).
 */
export function Notice({
  children,
  tone = "plain",
  action,
}: {
  children: ReactNode;
  tone?: NoticeTone;
  action?: ReactNode;
}) {
  useThemeVersion();
  const palette =
    tone === "danger"
      ? { container: colors.errorContainer, content: colors.onErrorContainer }
      : tone === "warn"
        ? {
            container: colors.tertiaryContainer,
            content: colors.onTertiaryContainer,
          }
        : tone === "signal"
          ? {
              container: colors.primaryContainer,
              content: colors.onPrimaryContainer,
            }
          : {
              container: colors.surfaceContainerHigh,
              content: colors.onSurfaceVariant,
            };
  return (
    <View style={[styles.notice, { backgroundColor: palette.container }]}>
      <View style={styles.copy}>
        {typeof children === "string" ? (
          <AppText variant="meta" color={palette.content}>
            {children}
          </AppText>
        ) : (
          children
        )}
      </View>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = createStyles(() => ({
  notice: {
    borderRadius: m3Shape.small,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  copy: { flex: 1, gap: 2 },
  action: { flexShrink: 0 },
}));
