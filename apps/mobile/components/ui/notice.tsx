import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { colors } from "@/lib/theme";
import { AppText } from "./app-text";

export type NoticeTone = "plain" | "warn" | "danger" | "signal" | "offline";

const tones: Record<NoticeTone, { rule: string; text: string }> = {
  plain: { rule: colors.rule, text: colors.moss },
  warn: { rule: colors.signal, text: colors.ink },
  danger: { rule: colors.danger, text: colors.danger },
  signal: { rule: colors.signal, text: colors.ink },
  /**
   * Not an error: the app is working, it just cannot reach the server. Moss
   * keeps it quiet beside the danger notices for a broken bridge or account.
   */
  offline: { rule: colors.moss, text: colors.moss },
};

export function Notice({
  children,
  tone = "plain",
  action,
}: {
  children: ReactNode;
  tone?: NoticeTone;
  action?: ReactNode;
}) {
  const palette = tones[tone];
  return (
    <View style={[styles.notice, { borderLeftColor: palette.rule }]}>
      <View style={styles.copy}>
        {typeof children === "string" ? (
          <AppText variant="meta" color={palette.text}>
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

const styles = StyleSheet.create({
  notice: {
    borderLeftWidth: 2,
    paddingLeft: 12,
    paddingVertical: 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  copy: { flex: 1, gap: 2 },
  action: { flexShrink: 0 },
});
