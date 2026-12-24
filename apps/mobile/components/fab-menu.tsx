import { useReducedMotion } from "@/lib/reduced-motion";
//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect } from "react";
import { m3Durations, m3MotionPatterns } from "@/lib/m3-motion";
import { m3Shape } from "@/lib/m3";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";;

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
import { tapLight } from "@/lib/haptics";
import { motion } from "@/lib/motion";
import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";

export interface FabMenuItem {
  key: string;
  label: string;
  icon: IconName;
  onPress: () => void;
}

/**
 * M3 speed-dial: a 56 dp primaryContainer FAB (radius 16, level 3) opens a
 * stack of 48 dp action pills with a 30 ms stagger. The glyph crossfades paperclip → cross while the
 * pills rise from behind the button, nearest pill first, so the stack unfolds
 * upward from the finger. Everything jumps straight to the end state when the
 * system asks for reduced motion.
 */

/** M3 FAB: 56 dp (level 3 elevation, 16 radius). */
const FAB = 56;
/** Minimum touch target for every action pill. */
const PILL = 48;
/** Gap between the pills in the stack. */
const PILL_GAP = 10;
/** Gap between the bottom pill and the button. */
const FAB_GAP = 14;
/** Right inset from the screen edge. */
const INSET = 16;
/** How far each pill travels while it arrives. */
const RISE = m3MotionPatterns.fabMenu.rise;
/** Delay per step of the opening stagger. */
const STAGGER = m3MotionPatterns.fabMenu.stagger;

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
  useThemeVersion();
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const progress = useSharedValue(open ? 1 : 0);
  const press = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      progress.value = open ? 1 : 0;
      return;
    }
    /* Opening settles, closing gets out of the way. */
    progress.value = open
      ? withTiming(1, {
          duration: m3MotionPatterns.fabMenu.openDuration,
          easing: motion.easing.emphasizedDecelerate,
        })
      : withTiming(0, {
          duration: m3MotionPatterns.fabMenu.closeDuration,
          easing: motion.easing.emphasizedAccelerate,
        });
  }, [open, progress, reduced]);

  const fabStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: 1 - press.value * (1 - m3MotionPatterns.fabPress.scalePressed),
      },
    ],
  }));

  /* The paperclip turns out of the way as the cross rotates into place. */
  const paperclipStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [
      { rotate: `${-45 * progress.value}deg` },
      { scale: 1 - 0.18 * progress.value },
    ],
  }));
  const crossStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { rotate: `${45 * (1 - progress.value)}deg` },
      { scale: 0.82 + 0.18 * progress.value },
    ],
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
          <Pill
            key={item.key}
            item={item}
            index={index}
            count={items.length}
            open={open}
            reduced={reduced}
          />
        ))}
      </View>
      <Animated.View style={fabStyle}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? t("compose.close") : t("compose.open")}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            tapLight();
            onToggle();
          }}
          onPressIn={() => {
            if (!reduced) {
              press.value = withTiming(1, {
                duration: m3MotionPatterns.fabPress.duration,
                easing: motion.easing.emphasized,
              });
            }
          }}
          onPressOut={() => {
            if (!reduced) {
              press.value = withTiming(0, {
                duration: m3Durations.short4,
                easing: motion.easing.emphasized,
              });
            }
          }}
          style={styles.fab}
          hitSlop={4}
        >
          <View style={styles.glyph}>
            <Animated.View style={[styles.glyphLayer, paperclipStyle]}>
              <Icon name="attach" size={26} color={colors.onPrimaryContainer} />
            </Animated.View>
            <Animated.View style={[styles.glyphLayer, crossStyle]}>
              <Icon name="close" size={26} color={colors.onPrimaryContainer} />
            </Animated.View>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

/**
 * One action pill. It owns its own driver so the opening stagger can start
 * each pill at a different time; closing is immediate for all of them.
 */
function Pill({
  item,
  index,
  count,
  open,
  reduced,
}: {
  item: FabMenuItem;
  index: number;
  count: number;
  open: boolean;
  reduced: boolean;
}) {
  useThemeVersion();
  /** Steps from the button: the pill closest to it arrives first. */
  const rank = count - 1 - index;
  const value = useSharedValue(open ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      value.value = open ? 1 : 0;
      return;
    }
    value.value = open
      ? withDelay(
          rank * STAGGER,
          withTiming(1, {
            duration: m3MotionPatterns.fabMenu.openDuration,
            easing: motion.easing.emphasizedDecelerate,
          }),
        )
      : withTiming(0, {
          duration: m3MotionPatterns.fabMenu.closeDuration,
          easing: motion.easing.emphasizedAccelerate,
        });
  }, [open, rank, reduced, value]);

  const animated = useAnimatedStyle(() => {
    const p = value.value;
    if (reduced) return { opacity: p };
    return {
      opacity: p,
      transform: [{ translateY: (1 - p) * RISE }, { scale: 0.94 + 0.06 * p }],
    };
  });

  return (
    <Animated.View style={animated}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.label}
        onPress={() => {
          tapLight();
          item.onPress();
        }}
        style={({ pressed }) => [
          styles.pill,
          pressed ? styles.pillPressed : null,
        ]}
      >
        <Icon name={item.icon} size={20} color={colors.onSecondaryContainer} />
        <AppText variant="body">{item.label}</AppText>
      </Pressable>
    </Animated.View>
  );
}

const styles = createStyles(() => ({
  wrap: {
    position: "absolute",
    right: INSET,
    alignItems: "flex-end",
    gap: FAB_GAP,
  },
  items: { alignItems: "flex-end", gap: PILL_GAP },
  pill: {
    minHeight: PILL,
    minWidth: PILL,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    /* A level-2 surface tinted with the shadow token. */
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  pillPressed: { opacity: 0.7 },
  fab: {
    width: FAB,
    height: FAB,
    borderRadius: m3Shape.large,
    backgroundColor: colors.primaryContainer,
    alignItems: "center",
    justifyContent: "center",
    /* Material 3 level-3 FAB elevation. */
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  glyph: { width: 26, height: 26 },
  glyphLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
}));
