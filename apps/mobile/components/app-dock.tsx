import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  ZoomIn,
  ZoomOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import { ClipPalAvatar } from "./clip-pal-avatar";
import {
  DOCK_CAPSULE,
  dockCapsuleBottomOffset,
  dockIndicatorGeometry,
  dockItemForRoute,
  dockSegments,
  dockUnreadCount,
  findClipPalChatId,
  isClipPalChat,
  unreadBadgeLabel,
  withAlpha,
  type DockCell,
  type DockItemId,
} from "@/lib/app-dock";
import { openAssistantChat } from "@/lib/assistant";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import { queryKeys, useCachedData } from "@/lib/query";
import { mixColors } from "@/lib/scheme";
import { chromeTokens, colors, fonts, radius } from "@/lib/theme";
import type { BetaChat, ChatRow } from "@/lib/types";

/** The row of items; the capsule floats above the safe-area gap. */
export const APP_DOCK_HEIGHT = DOCK_CAPSULE.height;

/** The shared pill behind the active item; it hugs the item's content. */
const PILL_HEIGHT = 46;

/** The icon's box, so the unread badge has one stable corner to sit on. */
const ICON_SLOT = 22;

/** The active icon grows by this much; the label never moves the layout. */
const ACTIVE_ICON_SCALE = 0.08;

/** How much the icon gives under a finger. */
const PRESS_ICON_SCALE = 0.05;

const ORDER: readonly DockItemId[] = [
  "messages",
  "clipPal",
  "settings",
  "account",
];

const ICONS: Partial<Record<DockItemId, IconName>> = {
  messages: "chat",
  settings: "settings",
  account: "user",
};

/**
 * The wall with one step of surface mixed in, at 94 %: a tint, not a shadow or
 * a blur. React Native accepts the #RRGGBBAA form, so the content behind still
 * whispers through.
 */
const dockSurface = withAlpha(
  mixColors(colors.wall, colors.surface, 0.35),
  0.94,
);

/**
 * Persistent bottom destinations: Messages, clip pal, Settings, Account.
 *
 * It lives in the workspace layout, so it is one instance across the stack
 * instead of one per screen. It renders nothing where a destination does not
 * own the screen: a normal conversation (the composer owns the bottom), the
 * modals and the other stack screens. The clip pal conversation is the one
 * chat where the dock stays, because it is itself a destination.
 *
 * One shared pill springs from the old item to the new one; the items only
 * scale their icon and fade their label. Every animation jumps to its end
 * state when the system asks for reduced motion.
 */
export function AppDock() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { t } = useI18n();
  const [openingClipPal, setOpeningClipPal] = useState(false);
  /** Measured flex cells, in dock order, keyed by destination. */
  const [cells, setCells] = useState<Partial<Record<DockItemId, DockCell>>>({});
  /** Measured content widths; the pill is as wide as the active one. */
  const [pillWidths, setPillWidths] = useState<
    Partial<Record<DockItemId, number>>
  >({});

  const segments = dockSegments(pathname);
  const openChatId = segments[0] === "chat" ? (segments[1] ?? null) : null;
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const openChat = useCachedData<BetaChat>(queryKeys.chat(openChatId ?? ""));
  const clipPalChatId =
    findClipPalChatId(rows) ??
    (openChat && isClipPalChat(openChat) ? openChat.id : null);
  const active = dockItemForRoute(segments, { clipPalChatId });
  // The badge mirrors the visible inbox and hides on its own tab; a snooze
  // that runs out is picked up on the next render (a sync or a route change).
  const unread = dockUnreadCount(rows, {
    nowMs: Date.now(),
    activeItem: active,
  });

  const indicatorX = useSharedValue(0);
  const indicatorWidth = useSharedValue(0);
  const indicatorOpacity = useSharedValue(0);
  /** False until the first real measurement, so the pill never slides from 0. */
  const positioned = useRef(false);

  const geometry = dockIndicatorGeometry(
    ORDER.map((item) => cells[item]),
    active ? ORDER.indexOf(active) : -1,
    active ? (pillWidths[active] ?? 0) : 0,
  );

  useLayoutEffect(() => {
    if (!geometry.visible) {
      // The dock is hidden: the next appearance starts from its real place.
      positioned.current = false;
      indicatorOpacity.value = 0;
      return;
    }
    if (reduced || !positioned.current) {
      indicatorX.value = geometry.x;
      indicatorWidth.value = geometry.width;
      indicatorOpacity.value = reduced
        ? 1
        : withTiming(1, {
            duration: motion.duration.quick,
            easing: motion.easing.out,
          });
      positioned.current = true;
      return;
    }
    indicatorX.value = withSpring(geometry.x, motion.spring.snap);
    indicatorWidth.value = withSpring(geometry.width, motion.spring.snap);
  }, [
    geometry.visible,
    geometry.x,
    geometry.width,
    reduced,
    indicatorX,
    indicatorWidth,
    indicatorOpacity,
  ]);

  const indicatorStyle = useAnimatedStyle(() => ({
    opacity: indicatorOpacity.value,
    width: indicatorWidth.value,
    transform: [{ translateX: indicatorX.value }],
  }));

  const openClipPal = useCallback(async () => {
    if (openingClipPal) return;
    // The inbox cache already knows the room: go straight there.
    if (clipPalChatId) {
      router.navigate({
        pathname: "/(app)/chat/[id]",
        params: { id: clipPalChatId },
      });
      return;
    }
    // First open (or a cold cache): the server resolves the reserved room.
    setOpeningClipPal(true);
    try {
      const id = await openAssistantChat();
      router.navigate({ pathname: "/(app)/chat/[id]", params: { id } });
    } catch {
      // The assistant screen owns the retry and the error line.
      router.navigate("/(app)/assistant");
    } finally {
      setOpeningClipPal(false);
    }
  }, [clipPalChatId, openingClipPal, router]);

  const onCellLayout = useCallback(
    (item: DockItemId, event: LayoutChangeEvent) => {
      const { x, width } = event.nativeEvent.layout;
      setCells((previous) => {
        const old = previous[item];
        if (
          old &&
          Math.abs(old.x - x) < 0.5 &&
          Math.abs(old.width - width) < 0.5
        ) {
          return previous;
        }
        return { ...previous, [item]: { x, width } };
      });
    },
    [],
  );

  const onInnerLayout = useCallback(
    (item: DockItemId, event: LayoutChangeEvent) => {
      const { width } = event.nativeEvent.layout;
      setPillWidths((previous) => {
        const old = previous[item];
        if (old !== undefined && Math.abs(old - width) < 0.5) return previous;
        return { ...previous, [item]: width };
      });
    },
    [],
  );

  // Hooks ran above; from here the dock can decide to draw nothing.
  if (!active) return null;

  const press = (item: DockItemId) => {
    if (item === active) return;
    if (item === "messages") router.navigate("/(app)");
    else if (item === "settings") router.navigate("/(app)/settings");
    else if (item === "account") router.navigate("/(app)/accounts");
    else void openClipPal();
  };

  const label = (item: DockItemId) => {
    if (item === "messages") return t("nav.conversations");
    if (item === "clipPal") return "clip pal";
    if (item === "settings") return t("nav.settings");
    return t("settings.account");
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dock,
        { paddingBottom: dockCapsuleBottomOffset(insets.bottom) },
      ]}
    >
      <View style={styles.capsule} accessibilityRole="tablist">
        <View style={styles.row}>
          {/* One pill for all four items, behind them, driven by its own value. */}
          <Animated.View
            pointerEvents="none"
            style={[styles.indicator, indicatorStyle]}
          />
          {ORDER.map((item) => (
            <DockItem
              key={item}
              item={item}
              selected={item === active}
              label={label(item)}
              unread={item === "messages" ? unread : 0}
              reduced={reduced}
              onPress={() => press(item)}
              onCellLayout={onCellLayout}
              onInnerLayout={onInnerLayout}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * One destination. It owns its drivers: the icon scale (spring), the label
 * fade/rise (timing) and the press give (spring). The active pill is not here,
 * so switching items never repaints four backgrounds.
 */
function DockItem({
  item,
  selected,
  label,
  unread,
  reduced,
  onPress,
  onCellLayout,
  onInnerLayout,
}: {
  item: DockItemId;
  selected: boolean;
  label: string;
  /** Total unread messages; 0 hides the badge. Only Messages passes it. */
  unread: number;
  reduced: boolean;
  onPress: () => void;
  onCellLayout: (item: DockItemId, event: LayoutChangeEvent) => void;
  onInnerLayout: (item: DockItemId, event: LayoutChangeEvent) => void;
}) {
  const iconProgress = useSharedValue(selected ? 1 : 0);
  /** Hidden at rest; only the active item shows its label. */
  const labelProgress = useSharedValue(selected ? 1 : 0);
  const press = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      iconProgress.value = selected ? 1 : 0;
      labelProgress.value = selected ? 1 : 0;
      return;
    }
    iconProgress.value = withSpring(selected ? 1 : 0, motion.spring.bouncy);
    if (selected) {
      // Snap to the start, then rise: the previous label fades out.
      labelProgress.value = 0;
      labelProgress.value = withTiming(1, {
        duration: motion.duration.quick,
        easing: motion.easing.out,
      });
    } else {
      labelProgress.value = withTiming(0, {
        duration: motion.duration.press,
        easing: motion.easing.out,
      });
    }
  }, [selected, reduced, iconProgress, labelProgress]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale:
          (1 + ACTIVE_ICON_SCALE * iconProgress.value) *
          (1 - PRESS_ICON_SCALE * press.value),
      },
    ],
  }));

  const labelStyle = useAnimatedStyle(() => ({
    opacity: labelProgress.value,
    transform: [{ translateY: (1 - labelProgress.value) * 2 }],
  }));

  const ink = selected ? colors.accent : colors.muted;
  const icon = ICONS[item];
  const badge = item === "messages" ? unreadBadgeLabel(unread) : null;

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      accessibilityState={{ selected }}
      onLayout={(event) => onCellLayout(item, event)}
      onPress={onPress}
      onPressIn={() => {
        if (!reduced) press.value = withSpring(1, motion.spring.press);
      }}
      onPressOut={() => {
        if (!reduced) press.value = withSpring(0, motion.spring.press);
      }}
      style={styles.item}
    >
      <View style={styles.itemInner} onLayout={(event) => onInnerLayout(item, event)}>
        <View style={styles.iconSlot}>
          <Animated.View style={iconStyle}>
            {icon ? (
              <Icon name={icon} size={20} color={ink} />
            ) : (
              <View style={selected ? null : styles.clipPalIconIdle}>
                <ClipPalAvatar size={ICON_SLOT} />
              </View>
            )}
          </Animated.View>
          {badge ? (
            <Animated.View
              entering={
                reduced ? undefined : ZoomIn.duration(motion.duration.quick)
              }
              exiting={
                reduced ? undefined : ZoomOut.duration(motion.duration.press)
              }
              style={styles.badge}
              accessibilityElementsHidden
              importantForAccessibility="no"
            >
              <AppText style={styles.badgeText}>{badge}</AppText>
            </Animated.View>
          ) : null}
        </View>
        <Animated.View style={labelStyle}>
          <AppText
            variant="micro"
            numberOfLines={1}
            color={ink}
            style={styles.label}
          >
            {label}
          </AppText>
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dock: {
    // The capsule floats on its own; the wrapper only insets it.
    backgroundColor: "transparent",
    paddingHorizontal: DOCK_CAPSULE.insetX,
  },
  capsule: {
    backgroundColor: dockSurface,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    height: APP_DOCK_HEIGHT,
  },
  indicator: {
    position: "absolute",
    left: 0,
    top: (APP_DOCK_HEIGHT - PILL_HEIGHT) / 2,
    height: PILL_HEIGHT,
    borderRadius: radius.pill,
    backgroundColor: colors.highlight,
  },
  item: {
    flex: 1,
    height: APP_DOCK_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  itemInner: {
    minWidth: 64,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  iconSlot: {
    width: ICON_SLOT,
    height: ICON_SLOT,
    alignItems: "center",
    justifyContent: "center",
  },
  // Inactive items use muted ink; the disc dims instead of tinting.
  clipPalIconIdle: { opacity: 0.7 },
  label: { fontSize: 10, lineHeight: 13 },
  badge: {
    position: "absolute",
    top: -5,
    right: -10,
    minWidth: 15,
    height: 15,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: chromeTokens.unreadBadge,
  },
  badgeText: {
    fontFamily: fonts.uiSemibold,
    fontSize: 9,
    lineHeight: 12,
    color: chromeTokens.unreadBadgeText,
  },
});
