//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { m3MotionPatterns } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";
import { AppText } from "./app-text";

/** The small brass rule that opens an empty screen, drawn rather than loaded. */
function EmptyMark() {
  useThemeVersion();
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, {
      duration: m3MotionPatterns.listItemAppear.duration,
      easing: motion.easing.standardDecelerate,
    });
  }, [progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: reduced ? [] : [{ scaleX: 0.45 + progress.value * 0.55 }],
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
  useThemeVersion();
  return (
    <View style={styles.wrap}>
      <EmptyMark />
      <AppText variant="titleLarge">
        {title}
      </AppText>
      {body ? (
        <AppText variant="bodyMedium" color={colors.onSurfaceVariant} style={styles.body}>
          {body}
        </AppText>
      ) : null}
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = createStyles(() => ({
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
    borderRadius: radius.extraSmall,
    backgroundColor: colors.primary,
  },
  body: { maxWidth: 330 },
  action: { marginTop: 8 },
}));
