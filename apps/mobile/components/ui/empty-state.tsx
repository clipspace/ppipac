//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { colors } from "@/lib/theme";
import { AppText } from "./app-text";

/** The small brass rule that opens an empty screen, drawn rather than loaded. */
function EmptyMark() {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, {
      duration: motion.duration.base,
      easing: motion.easing.out,
    });
  }, [progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scaleX: 0.45 + progress.value * 0.55 }],
  }));

  return (
    <View style={styles.markWrap} accessibilityElementsHidden importantForAccessibility="no">
      <Animated.View style={[styles.mark, animated]} />
    </View>
  );
}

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
      <EmptyMark />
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
  markWrap: {
    width: 26,
    height: 2,
    marginBottom: 2,
  },
  mark: {
    width: 26,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.accent,
  },
  title: { fontSize: 23, lineHeight: 32 },
  body: { maxWidth: 330 },
  action: { marginTop: 8 },
});
