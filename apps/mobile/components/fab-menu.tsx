//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import { motion } from "@/lib/motion";
import { colors } from "@/lib/theme";

export interface FabMenuItem {
  key: string;
  label: string;
  icon: IconName;
  onPress: () => void;
}

/**
 * The bottom-right button as a small speed-dial: tap it, the paperclip turns
 * into a cross and the actions pop out of it as bubbles. Tapping a bubble runs
 * the action and folds the menu back up.
 */
export function FabMenu({
  open,
  bottom,
  onToggle,
  items,
}: {
  open: boolean;
  bottom: number;
  onToggle: () => void;
  items: FabMenuItem[];
}) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(open ? 1 : 0);
  const press = useSharedValue(0);

  useEffect(() => {
    progress.value = reduced
      ? open
        ? 1
        : 0
      : withSpring(open ? 1 : 0, motion.spring.settle);
  }, [open, progress, reduced]);

  const fabStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - press.value * 0.04 }],
  }));

  return (
    <View style={[styles.wrap, { bottom }]} pointerEvents="box-none">
      <View
        style={styles.items}
        pointerEvents={open ? "box-none" : "none"}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
      >
        {items.map((item, index) => (
          <Bubble
            key={item.key}
            item={item}
            progress={progress}
            index={index}
            count={items.length}
            reduced={reduced}
          />
        ))}
      </View>
      <Animated.View style={fabStyle}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? "Close menu" : "Assistant"}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          onPressIn={() => {
            if (!reduced) {
              press.value = withTiming(1, {
                duration: motion.duration.press,
                easing: motion.easing.out,
              });
            }
          }}
          onPressOut={() => {
            if (!reduced) press.value = withSpring(0, motion.spring.press);
          }}
          style={({ pressed }) => [styles.fab, pressed ? { opacity: 0.85 } : null]}
        >
          <Icon name={open ? "close" : "attach"} size={22} color={colors.paper} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

function Bubble({
  item,
  progress,
  index,
  count,
  reduced,
}: {
  item: FabMenuItem;
  progress: SharedValue<number>;
  index: number;
  count: number;
  reduced: boolean;
}) {
  const style = useAnimatedStyle(() => {
    const start = index / (count + 1);
    const p = Math.max(0, Math.min(1, (progress.value - start) / (1 - start)));
    if (reduced) return { opacity: p };
    return {
      opacity: p,
      transform: [{ translateY: (1 - p) * 14 }, { scale: 0.92 + 0.08 * p }],
    };
  });

  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.label}
        onPress={item.onPress}
        style={({ pressed }) => [styles.bubble, pressed ? { opacity: 0.75 } : null]}
      >
        <Icon name={item.icon} size={15} color={colors.ink} />
        <AppText variant="micro">{item.label}</AppText>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    right: 18,
    alignItems: "flex-end",
    gap: 10,
  },
  items: { alignItems: "flex-end", gap: 8 },
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 18,
    backgroundColor: colors.paper,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  fab: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.signal,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
});
