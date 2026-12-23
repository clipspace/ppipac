import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  ZoomIn,
  ZoomOut,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import { ClipPalAvatar } from "./clip-pal-avatar";
import {
  CAPSULE_PAD,
  CAPSULE_RADIUS,
  DOCK_CAPSULE,
  SPOT,
  dockCapsuleBottomOffset,
  dockItemForRoute,
  dockItemsForPrefs,
  dockSegments,
  dockUnreadCount,
  findClipPalChatId,
  isClipPalChat,
  splitAlpha,
  spotGlyphCap,
  spotHit,
  spotIconAt,
  spotPillAt,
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
import { queryKeys, useCachedData } from "@/lib/query";
import { chromeTokens, dockTokens, fonts } from "@/lib/theme";
import type { BetaChat, ChatRow } from "@/lib/types";

/** The capsule height: the 44 pt row plus the 6 pt padding above and below. */
export const APP_DOCK_HEIGHT = DOCK_CAPSULE.height;

/** How much the icon gives under a finger. */
const PRESS_ICON_SCALE = 0.06;

/** Base width of the pill's middle piece, scaled to the live width. */
const PILL_MID = 100;

const ICONS: Partial<Record<DockItemId, IconName>> = {
  messages: "chat",
  experimental: "grid",
  settings: "settings",
  account: "user",
};

/**
 * The expanded pill: YORD's 15 % accent tint (`accentTint15`), split into an
 * opaque fill plus a group alpha so the overlapping caps and middle never show
 * darker seams. `dockTokens` carries the exact YORD shell material and keeps
 * the previous flattened capsule for every other look.
 */
const pillTint = splitAlpha(dockTokens.pill);

/**
 * Persistent bottom destinations: Messages, clip pal, Settings, Account.
 *
 * It lives in the workspace layout, so it is one instance across the stack
 * instead of one per screen. It renders nothing where a destination does not
 * own the screen: a normal conversation (the composer owns the bottom), the
 * modals and the other stack screens. The clip pal conversation is the one
 * chat where the dock stays, because it is itself a destination.
 *
 * Spotlight dock: a floating capsule with icons only at rest. The focused
 * tab's pill expands horizontally to show its label inline; the other tabs
 * shrink into equal slots. Every position is derived from the focused index
 * (a spring) by the pure `spot*` geometry; glyphs only move by transform and
 * fade their layers, and pills are drawn as two round caps plus a scaled
 * middle so the width change never lays out the tree. Every animation jumps
 * to its end state when the system asks for reduced motion.
 */
export function AppDock() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { t } = useI18n();
  const devicePrefs = useDevicePrefs();
  const items = useMemo(
    () => dockItemsForPrefs(devicePrefs.experimentalFeed),
    [devicePrefs.experimentalFeed],
  );
  const [openingClipPal, setOpeningClipPal] = useState(false);
  /** Measured row width inside the capsule padding. */
  const [rowWidth, setRowWidth] = useState(0);
  /** Measured expanded glyph widths (icon + label + padding), per item. */
  const [glyphWidths, setGlyphWidths] = useState<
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
  const activeIndex = active ? items.indexOf(active) : -1;
  // The badge mirrors the visible inbox and hides on its own tab; a snooze
  // that runs out is picked up on the next render (a sync or a route change).
  const unread = dockUnreadCount(rows, {
    nowMs: Date.now(),
    activeItem: active,
  });

  /** Fractional focused tab; springs between items, no per-frame layout. */
  const focus = useSharedValue(Math.max(0, activeIndex));
  /** Row width and each tab's measured expanded pill width. */
  const rowW = useSharedValue(0);
  const pills = useSharedValue<number[]>([]);
  /** Finger state under a touch: which glyph and how far it is pressed. */
  const pressedIndex = useSharedValue(-1);
  const pressAmount = useSharedValue(0);
  /** Tab currently under a dragging finger (-1: none); the pill hops there. */
  const hover = useSharedValue(-1);
  /** Latest focused index for the stable dock gesture worklets. */
  const activeIndexSV = useSharedValue(Math.max(0, activeIndex));
  /** Reduced-motion flag mirrored for the stable dock gesture worklets. */
  const reducedSV = useSharedValue(reduced);
  /** False until the first real placement, so focus never springs from 0. */
  const positioned = useRef(false);

  useEffect(() => {
    activeIndexSV.value = Math.max(0, activeIndex);
    reducedSV.value = reduced;
  }, [activeIndex, reduced, activeIndexSV, reducedSV]);

  useEffect(() => {
    if (activeIndex < 0) {
      // The dock is hidden: the next appearance starts from its real place.
      positioned.current = false;
      return;
    }
    if (reduced || !positioned.current) {
      focus.value = activeIndex;
      positioned.current = true;
      return;
    }
    focus.value = withSpring(activeIndex, motion.spring.snap);
  }, [activeIndex, reduced, focus]);

  useEffect(() => {
    const measured =
      rowWidth > 0 &&
      items.every(
        (item) =>
          glyphWidths[item] !== undefined && (glyphWidths[item] ?? 0) > 0,
      );
    pills.value = measured
      ? items.map((item) => glyphWidths[item] as number)
      : [];
  }, [items, rowWidth, glyphWidths, pills]);

  const onRowLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width } = event.nativeEvent.layout;
      rowW.value = width;
      setRowWidth((previous) =>
        Math.abs(previous - width) < 0.5 ? previous : width,
      );
    },
    [rowW],
  );

  const onGlyphLayout = useCallback(
    (item: DockItemId, event: LayoutChangeEvent) => {
      const { width } = event.nativeEvent.layout;
      setGlyphWidths((previous) => {
        const old = previous[item];
        if (old !== undefined && Math.abs(old - width) < 0.5) return previous;
        return { ...previous, [item]: width };
      });
    },
    [],
  );

  const openClipPal = useCallback(async () => {
    if (openingClipPal) return;
    // The inbox cache already knows the room: go straight there.
    if (clipPalChatId) {
      openChatRoute(router, clipPalChatId);
      return;
    }
    // First open (or a cold cache): the server resolves the reserved room.
    setOpeningClipPal(true);
    try {
      const id = await openAssistantChat();
      openChatRoute(router, id);
    } catch {
      // The assistant screen owns the retry and the error line.
      router.navigate("/(app)/assistant");
    } finally {
      setOpeningClipPal(false);
    }
  }, [clipPalChatId, openingClipPal, router]);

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

  // The dock gesture is built once and never replaced on render. Navigation
  // goes through a ref and is deferred one turn with `afterGesture`, after the
  // native pan/tap has finalized.
  const activateRef = useRef(activate);
  activateRef.current = activate;
  const cancelActivate = useRef<(() => void) | null>(null);
  const scheduleActivate = useCallback((index: number) => {
    cancelActivate.current?.();
    cancelActivate.current = afterGesture(() => {
      cancelActivate.current = null;
      activateRef.current(index);
    });
  }, []);

  useEffect(
    () => () => {
      cancelActivate.current?.();
      cancelActivate.current = null;
    },
    [],
  );

  /*
   * The whole row is one hit area; Spotlight hit-tests the layout it shows at
   * rest, so a tap or a drag along the dock lands on the tab under the finger.
   * A 10 px sideways drag grabs the pill (and a vertical drag fails both so the
   * list under the floating capsule still scrolls). While dragging, the pill
   * hops to the tab under the finger with a selection tick per tab crossed; on
   * release it snaps to that tab and navigates there. A tap is the same gesture
   * without the drag. Race (not Exclusive): whichever settles first wins, so a
   * tap never waits on the pan to fail (yotim's TabBar gesture).
   */
  const dockGesture = useMemo(() => {
    const hitAt = (x: number) => {
      "worklet";
      const measured = pills.value;
      if (measured.length === 0) return -1;
      return spotHit(rowW.value, measured, activeIndexSV.value, x);
    };
    const begin = (x: number) => {
      "worklet";
      const under = hitAt(x);
      if (under < 0) return;
      hover.value = under;
      pressedIndex.value = under;
      focus.value = reducedSV.value
        ? under
        : withSpring(under, motion.spring.snap);
      if (!reducedSV.value) pressAmount.value = withSpring(1, motion.spring.press);
      runOnJS(tapLight)();
    };
    const release = (landing: number, page: boolean) => {
      "worklet";
      hover.value = -1;
      pressedIndex.value = -1;
      pressAmount.value = reducedSV.value
        ? 0
        : withSpring(0, motion.spring.press);
      if (page && landing >= 0 && landing !== activeIndexSV.value) {
        focus.value = reducedSV.value
          ? landing
          : withSpring(landing, motion.spring.snap);
        runOnJS(scheduleActivate)(landing);
      } else {
        focus.value = reducedSV.value
          ? activeIndexSV.value
          : withSpring(activeIndexSV.value, motion.spring.snap);
      }
    };
    const panGesture = Gesture.Pan()
      .shouldCancelWhenOutside(false)
      .activeOffsetX([-10, 10])
      .failOffsetY([-10, 10])
      .onBegin((event) => {
        "worklet";
        begin(event.x);
      })
      .onUpdate((event) => {
        "worklet";
        if (hover.value < 0) return;
        const at = hitAt(event.x);
        if (at < 0 || at === hover.value) return;
        hover.value = at;
        pressedIndex.value = at;
        focus.value = reducedSV.value
          ? at
          : withSpring(at, motion.spring.snap);
        runOnJS(selection)();
      })
      .onFinalize((_event, success) => {
        "worklet";
        const target = hover.value;
        if (target < 0) return; // the tap already released it
        // Dragged and let go: page there. A vertical scroll or system cancel is
        // not a choice: the pill just springs back to the active tab.
        if (success) release(target, true);
        else release(activeIndexSV.value, false);
      });
    const tapGesture = Gesture.Tap()
      .maxDistance(10)
      .maxDuration(10_000)
      .onEnd((event, success) => {
        "worklet";
        if (!success) return;
        const hit = hitAt(event.x);
        if (hit >= 0) release(hit, true);
      });
    return Gesture.Race(panGesture, tapGesture);
  }, [
    activeIndexSV,
    focus,
    hover,
    pills,
    pressAmount,
    pressedIndex,
    reducedSV,
    rowW,
    scheduleActivate,
  ]);

  // Hooks ran above; from here the dock can decide to draw nothing.
  if (!active || activeIndex < 0) return null;

  const label = (item: DockItemId) => {
    if (item === "messages") return t("nav.conversations");
    if (item === "experimental") return t("nav.feed");
    if (item === "clipPal") return "clip pal";
    if (item === "settings") return t("nav.settings");
    return t("settings.account");
  };

  const badgeFor = (item: DockItemId) =>
    item === "messages" ? unreadBadgeLabel(unread) : null;

  const glyphCap = spotGlyphCap(rowWidth, items.length);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dock,
        { marginBottom: dockCapsuleBottomOffset(insets.bottom) },
      ]}
    >
      <View style={styles.capsule} accessibilityRole="tablist">
        <GestureDetector gesture={dockGesture}>
          <View style={styles.canvas} onLayout={onRowLayout}>
            {/* One shared pill, reflowing and resizing with the focused tab. */}
            <SpotPill focus={focus} rowW={rowW} pills={pills} />
            {/* Invisible equal slots carry the tab semantics for screen readers. */}
            <View style={styles.slots}>
              {items.map((item, index) => {
                const labelText = label(item);
                const badge = badgeFor(item);
                return (
                  <SpotSlot
                    key={item}
                    label={labelText}
                    badge={badge}
                    focused={item === active}
                    onActivate={() => activate(index)}
                  />
                );
              })}
            </View>
            {/* What you see is drawn over the slots and moved by transform. */}
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={StyleSheet.absoluteFill}
            >
              {items.map((item, index) => (
                <SpotGlyph
                  key={item}
                  item={item}
                  index={index}
                  label={label(item)}
                  badge={badgeFor(item)}
                  maxWidth={glyphCap}
                  reduced={reduced}
                  onWidth={onGlyphLayout}
                  focus={focus}
                  rowW={rowW}
                  pills={pills}
                  pressedIndex={pressedIndex}
                  pressAmount={pressAmount}
                />
              ))}
            </View>
          </View>
        </GestureDetector>
      </View>
    </View>
  );
}

/**
 * One invisible equal slot: the screen reader's tab element. Touch is the
 * row's tap gesture, which hit-tests the visible Spotlight layout.
 */
function SpotSlot({
  label,
  badge,
  focused,
  onActivate,
}: {
  label: string;
  badge: string | null;
  focused: boolean;
  onActivate: () => void;
}) {
  return (
    <View
      accessible
      accessibilityRole="tab"
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      accessibilityState={{ selected: focused }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate") onActivate();
      }}
      style={styles.spotSlot}
    />
  );
}

/**
 * Spotlight: one tab's icon + inline label, laid out once at its expanded
 * width (measured here, capped by `maxWidth`) and only moved by transform: its
 * icon rides the reflowing row, the label fades in only near focus (gone by
 * half-way, so two labels never overlap).
 */
function SpotGlyph({
  item,
  index,
  label,
  badge,
  maxWidth,
  reduced,
  onWidth,
  focus,
  rowW,
  pills,
  pressedIndex,
  pressAmount,
}: {
  item: DockItemId;
  index: number;
  label: string;
  badge: string | null;
  maxWidth: number | undefined;
  reduced: boolean;
  onWidth: (item: DockItemId, event: LayoutChangeEvent) => void;
  focus: SharedValue<number>;
  rowW: SharedValue<number>;
  pills: SharedValue<number[]>;
  pressedIndex: SharedValue<number>;
  pressAmount: SharedValue<number>;
}) {
  // Distance (in tabs) from the focus: 0 = this tab is the expanded one.
  const near = useDerivedValue(() => Math.abs(focus.value - index), [
    focus,
    index,
  ]);
  const place = useAnimatedStyle(() => {
    const p = pills.value;
    if (p.length === 0) return { opacity: 0 };
    return {
      opacity: 1,
      transform: [
        {
          translateX:
            spotIconAt(rowW.value, p, focus.value, index) -
            (SPOT.pad + SPOT.icon / 2),
        },
      ],
    };
  });
  const restLayer = useAnimatedStyle(() => ({
    opacity: Math.min(1, near.value),
  }));
  const activeLayer = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - near.value),
  }));
  const labelLayer = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - 2 * near.value),
  }));
  const pressStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale:
          pressedIndex.value === index
            ? 1 + PRESS_ICON_SCALE * pressAmount.value
            : 1,
      },
    ],
  }));

  const icon = ICONS[item];
  const renderIcon = (active: boolean) => {
    if (item === "clipPal") {
      return (
        <View style={active ? null : styles.clipPalIdle}>
          <ClipPalAvatar size={SPOT.icon} />
        </View>
      );
    }
    if (!icon) return null;
    return (
      <Icon
        name={icon}
        size={SPOT.icon}
        color={active ? dockTokens.activeIcon : dockTokens.inactiveIcon}
      />
    );
  };

  return (
    <Animated.View
      pointerEvents="none"
      onLayout={(event) => onWidth(item, event)}
      style={[styles.spotGlyph, maxWidth !== undefined && { maxWidth }, place]}
    >
      <Animated.View style={[styles.iconBox, pressStyle]}>
        <Animated.View style={restLayer}>{renderIcon(false)}</Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, activeLayer]}>
          {renderIcon(true)}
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
      </Animated.View>
      <Animated.View style={[styles.spotLabel, labelLayer]}>
        <AppText
          variant="meta"
          numberOfLines={1}
          color={dockTokens.activeLabel}
          style={styles.label}
        >
          {label}
        </AppText>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * Spotlight: the expanded pill whose width changes per tab. A scaled rounded
 * view would squash its corners, so it's two round caps + a scaled middle, all
 * transform-only; they overlap, so they're drawn opaque and the group carries
 * the token's alpha (offscreen-composited, no darker seams).
 */
function SpotPill({
  focus,
  rowW,
  pills,
}: {
  focus: SharedValue<number>;
  rowW: SharedValue<number>;
  pills: SharedValue<number[]>;
}) {
  const H = SPOT.height;
  const geo = useDerivedValue(() => {
    const p = pills.value;
    if (p.length === 0) return null;
    return spotPillAt(rowW.value, p, focus.value);
  });
  const group = useAnimatedStyle(() => {
    const g = geo.value;
    return g ? { opacity: pillTint.alpha } : { opacity: 0 };
  });
  const leftCap = useAnimatedStyle(() => ({
    transform: [{ translateX: geo.value?.left ?? 0 }],
  }));
  const rightCap = useAnimatedStyle(() => {
    const g = geo.value;
    return { transform: [{ translateX: g ? g.left + g.width - H : 0 }] };
  });
  const middle = useAnimatedStyle(() => {
    const g = geo.value;
    const m = g ? Math.max(g.width - H, 0.01) : 0.01;
    return {
      transform: [
        { translateX: (g?.left ?? 0) + H / 2 + m / 2 - PILL_MID / 2 },
        { scaleX: m / PILL_MID },
      ],
    };
  });
  const fill = { backgroundColor: pillTint.solid };
  return (
    <Animated.View
      pointerEvents="none"
      needsOffscreenAlphaCompositing
      style={[styles.spotPill, group]}
    >
      <Animated.View style={[styles.spotCap, fill, leftCap]} />
      <Animated.View style={[styles.spotMid, fill, middle]} />
      <Animated.View style={[styles.spotCap, fill, rightCap]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  dock: {
    // The capsule floats on its own; the wrapper only margins it.
    backgroundColor: "transparent",
    marginHorizontal: DOCK_CAPSULE.insetX,
  },
  capsule: {
    backgroundColor: dockTokens.surface,
    borderRadius: CAPSULE_RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: dockTokens.border,
    overflow: "hidden",
    paddingTop: CAPSULE_PAD,
    paddingBottom: CAPSULE_PAD,
    paddingHorizontal: CAPSULE_PAD,
  },
  canvas: {
    height: SPOT.height,
  },
  slots: {
    flexDirection: "row",
    gap: 2,
    height: SPOT.height,
  },
  spotSlot: {
    flex: 1,
    height: SPOT.height,
  },
  spotPill: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    height: SPOT.height,
  },
  spotCap: {
    position: "absolute",
    left: 0,
    top: 0,
    width: SPOT.height,
    height: SPOT.height,
    borderRadius: SPOT.height / 2,
  },
  spotMid: {
    position: "absolute",
    left: 0,
    top: 0,
    width: PILL_MID,
    height: SPOT.height,
  },
  spotGlyph: {
    position: "absolute",
    left: 0,
    top: 0,
    height: SPOT.height,
    flexDirection: "row",
    alignItems: "center",
    gap: SPOT.gap,
    paddingHorizontal: SPOT.pad,
  },
  spotLabel: {
    flexShrink: 1,
  },
  iconBox: {
    width: SPOT.icon,
    height: SPOT.icon,
  },
  // Inactive clip pal is dimmed; the active layer shows the full disc.
  clipPalIdle: { opacity: 0.7 },
  label: {
    fontFamily: fonts.uiSemibold,
    fontSize: 13,
    lineHeight: 20,
    letterSpacing: 0,
    textAlign: "center",
  },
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
