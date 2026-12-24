import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import { ClipPalAvatar } from "./clip-pal-avatar";
import {
  dockItemForRoute,
  dockItemsForPrefs,
  dockSegments,
  dockUnreadCount,
  findClipPalChatId,
  isClipPalChat,
  unreadBadgeLabel,
  type DockItemId,
} from "@/lib/app-dock";
import { openAssistantChat } from "@/lib/assistant";
import { openChat as openChatRoute, openTab } from "@/lib/chat-nav";
import { afterGesture } from "@/lib/close-guard";
import { selection, tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { useDevicePrefs } from "@/lib/local-prefs";
import { motion } from "@/lib/motion";
import { m3MotionPatterns } from "@/lib/m3-motion";
import { m3Layout, m3Shape, m3State } from "@/lib/m3";
import { useReducedMotion } from "@/lib/reduced-motion";
import { queryKeys, useCachedData } from "@/lib/query";
import {
  createStyles,
  useThemeVersion,
  colors,
  withAlpha,
} from "@/lib/theme";
import type { BetaChat, ChatRow } from "@/lib/types";

/** M3 navigation bar height without the bottom safe-area inset. */
export const APP_DOCK_HEIGHT = m3Layout.navBar;
const INDICATOR_WIDTH = m3Layout.navIndicatorWidth;
const INDICATOR_HEIGHT = m3Layout.navIndicatorHeight;

const ICONS: Partial<Record<DockItemId, IconName>> = {
  messages: "chat",
  experimental: "grid",
  settings: "settings",
  account: "user",
};

/**
 * M3 navigation bar: 80 high + bottom safe area, surfaceContainer background,
 * level 0, 3–5 destinations, 64×32 secondaryContainer indicator that slides
 * with 300ms emphasized, active icon onSecondaryContainer and label onSurface,
 * inactive content onSurfaceVariant, labelMedium labels.
 */
export function AppDock() {
  useThemeVersion();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { t } = useI18n();
  const devicePrefs = useDevicePrefs();
  const { width: windowWidth } = useWindowDimensions();
  const items = useMemo(
    () => dockItemsForPrefs(devicePrefs.experimentalFeed),
    [devicePrefs.experimentalFeed],
  );
  const [openingClipPal, setOpeningClipPal] = useState(false);
  const [barWidth, setBarWidth] = useState(0);

  const segments = dockSegments(pathname);
  const openChatId = segments[0] === "chat" ? (segments[1] ?? null) : null;
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const openChat = useCachedData<BetaChat>(queryKeys.chat(openChatId ?? ""));
  const clipPalChatId =
    findClipPalChatId(rows) ??
    (openChat && isClipPalChat(openChat) ? openChat.id : null);
  const active = dockItemForRoute(segments, { clipPalChatId });
  const activeIndex = active ? items.indexOf(active) : -1;
  const unread = dockUnreadCount(rows, {
    nowMs: Date.now(),
    activeItem: active,
  });

  const indicatorX = useSharedValue(0);
  const measuredWidth = barWidth > 0 ? barWidth : windowWidth;
  const slotWidth = items.length > 0 ? measuredWidth / items.length : 0;

  useEffect(() => {
    if (activeIndex < 0 || slotWidth <= 0) return;
    const target = activeIndex * slotWidth + (slotWidth - INDICATOR_WIDTH) / 2;
    indicatorX.value = reduced
      ? target
      : withTiming(target, {
          duration: m3MotionPatterns.navIndicator.duration,
          easing: motion.easing.emphasized,
        });
  }, [activeIndex, indicatorX, reduced, slotWidth]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.value }],
  }));

  const openClipPal = async () => {
    if (openingClipPal) return;
    if (clipPalChatId) {
      openChatRoute(router, clipPalChatId);
      return;
    }
    setOpeningClipPal(true);
    try {
      const id = await openAssistantChat();
      openChatRoute(router, id);
    } catch {
      router.navigate("/(app)/assistant");
    } finally {
      setOpeningClipPal(false);
    }
  };

  const activate = (index: number) => {
    const item = items[index];
    if (!item || item === active) return;
    if (item === "messages") openTab(router, "/(app)");
    else if (item === "experimental")
      openTab(router, "/(app)/experimental/feed");
    else if (item === "settings") openTab(router, "/(app)/settings");
    else if (item === "account") openTab(router, "/(app)/accounts");
    else void openClipPal();
  };

  if (!active || activeIndex < 0) return null;

  const label = (item: DockItemId) => {
    if (item === "messages") return t("nav.conversations");
    if (item === "experimental") return t("nav.feed");
    if (item === "clipPal") return "clip pal";
    if (item === "settings") return t("nav.settings");
    return t("settings.account");
  };

  const renderIcon = (item: DockItemId, selected: boolean) => {
    if (item === "clipPal") {
      return <ClipPalAvatar size={24} />;
    }
    const icon = ICONS[item];
    if (!icon) return null;
    return (
      <Icon
        name={icon}
        size={24}
        color={selected ? colors.onSecondaryContainer : colors.onSurfaceVariant}
        filled={selected}
      />
    );
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0) setBarWidth(next);
  };

  return (
    <View
      style={[styles.barWrap, { paddingBottom: insets.bottom }]}
      accessibilityRole="tablist"
    >
      <View style={styles.bar} onLayout={onLayout}>
        {slotWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.indicator, indicatorStyle]}
          />
        ) : null}
        {items.map((item, index) => {
          const selected = item === active;
          const badge = item === "messages" ? unreadBadgeLabel(unread) : null;
          const labelText = label(item);
          return (
            <Pressable
              key={item}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={
                badge ? `${labelText}, ${badge} unread` : labelText
              }
              onPress={() => {
                tapLight();
                selection();
                afterGesture(() => activate(index));
              }}
              android_ripple={{
                color: withAlpha(
                  String(colors.onSurface),
                  m3State.ripplePressed,
                ),
                borderless: true,
              }}
              style={styles.tab}
            >
              <View style={styles.iconZone}>
                {renderIcon(item, selected)}
                {badge ? (
                  <View style={styles.badge}>
                    <AppText variant="labelSmall" color={colors.onSecondaryContainer}>
                      {badge}
                    </AppText>
                  </View>
                ) : null}
              </View>
              <AppText
                variant="labelMedium"
                color={selected ? colors.onSurface : colors.onSurfaceVariant}
                numberOfLines={1}
                style={styles.tabLabel}
              >
                {labelText}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = createStyles(() => ({
  barWrap: {
    backgroundColor: colors.surfaceContainer,
  },
  bar: {
    height: m3Layout.navBar,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceContainer,
    position: "relative",
  },
  indicator: {
    position: "absolute",
    top: 12,
    left: 0,
    width: INDICATOR_WIDTH,
    height: INDICATOR_HEIGHT,
    borderRadius: m3Shape.full,
    backgroundColor: colors.secondaryContainer,
  },
  tab: {
    flex: 1,
    height: m3Layout.navBar,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingTop: 12,
  },
  iconZone: {
    width: INDICATOR_WIDTH,
    height: INDICATOR_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: 0,
    right: 12,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: m3Shape.full,
    backgroundColor: colors.secondaryContainer,
    borderWidth: 1,
    borderColor: colors.surfaceContainer,
    alignItems: "center",
    justifyContent: "center",
  },
  tabLabel: {
    textAlign: "center",
  },
}));
