import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "./app-text";
import { colors } from "@/lib/theme";

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <View style={styles.wrap}>
      <AppText variant="readingTitle" style={styles.title}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="body" color={colors.moss} style={styles.body}>
          {body}
        </AppText>
      ) : null}
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 28,
    paddingVertical: 48,
    alignItems: "flex-start",
    gap: 10,
  },
  title: { fontSize: 23, lineHeight: 32 },
  body: { maxWidth: 330 },
  action: { marginTop: 8 },
});
