import { useReducedMotion } from "@/lib/reduced-motion";
import { motion } from "@/lib/motion";
import { m3Durations } from "@/lib/m3-motion";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { StyleSheet, type LayoutChangeEvent } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import {
  dockItemsForPrefs,
  findClipPalChatId,
  type DockItemId,
} from "@/lib/app-dock";
import { openAssistantChat } from "@/lib/assistant";
import { openChat, openTab } from "@/lib/chat-nav";
import { afterGesture } from "@/lib/close-guard";
import { tapLight } from "@/lib/haptics";
import { useDevicePrefs } from "@/lib/local-prefs";
import { queryKeys, useCachedData } from "@/lib/query";
import {
  adjacentTab,
  SWIPE_SLOP,
  swipeActivation,
  swipeCommitMs,
  swipeDragOffset,
  swipeTarget,
} from "@/lib/tab-swipe";
import type { ChatRow } from "@/lib/types";

/**
 * Commit timing: a short decelerating slide sized to the remaining distance
 * (`swipeCommitMs`), so a flick keeps its speed instead of easing in from a
 * standstill. Matches the app's out-going easing curve.
 */
const COMMIT_EASING = motion.easing.emphasized;
const SETTLE_EASING = motion.easing.standard;
const SETTLE_MS = m3Durations.short3;

/**
 * The dock destination's route: primary tabs navigate straight there with a
 * `tabSwipe` marker so the stack does not run its own slide on top of the
 * page slide TabSwipe already animated (yotim's pager is the only motion).
 */
function openDestination(
  router: ReturnType<typeof useRouter>,
  item: DockItemId,
) {
  if (item === "messages") openTab(router, "/(app)", { tabSwipe: true });
  else if (item === "experimental")
    openTab(router, "/(app)/experimental/feed", { tabSwipe: true });
  else if (item === "settings")
    openTab(router, "/(app)/settings", { tabSwipe: true });
  else if (item === "account")
    openTab(router, "/(app)/accounts", { tabSwipe: true });
}

/**
 * Wraps a primary destination screen so a horizontal swipe moves to the
 * neighbouring destination in `DOCK_ORDER` (Messages → Feed when enabled →
 * clip pal → Settings → Account), like yotim's pager.
 *
 * Like the pager, the page follows the finger 1:1 on the UI thread (no JS
 * per frame), the ends rubber-band instead of wrapping, and release animates
 * the page off-screen with a short decelerating timing (sized to the remaining
 * travel) before the route changes — never a spring and never navigation
 * mid-gesture. The pan decides activation manually from the touch delta:
 * horizontal-dominant travel past the slop (`SWIPE_SLOP`) claims the page and
 * vertical-dominant travel hands it straight back to the list, so diagonal
 * swipes no longer lose the native fail-before-activate race and vertical
 * scrolling, pull-to-refresh and lists keep their gestures. `current`
 * is null on a normal conversation: the wrapper stays in the tree (same
 * layout, no remount) and its worklets ignore touches.
 *
 * The pan is created once and never replaced on render: current/index/reduced
 * live in shared values and navigation goes through a ref. The route change is
 * deferred one turn with `afterGesture` so the native gesture finishes before
 * the destination mounts.
 */
export function TabSwipe({
  current,
  slop = SWIPE_SLOP,
  children,
  swipeEnabled = true,
}: {
  current: DockItemId | null;
  slop?: number;
  /** Let a screen own horizontal drags (e.g. feed card like/skip swipes). */
  swipeEnabled?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const devicePrefs = useDevicePrefs();
  const order = useMemo(
    () => dockItemsForPrefs(devicePrefs.experimentalFeed),
    [devicePrefs.experimentalFeed],
  );
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const clipPalId = findClipPalChatId(rows);
  const opening = useRef(false);
  const index = current ? order.indexOf(current) : -1;

  const goTo = useCallback(
    (target: DockItemId) => {
      if (target === current) return;
      tapLight();
      if (target !== "clipPal") {
        openDestination(router, target);
        return;
      }
      // The inbox cache already knows the clip pal room: go straight there.
      if (clipPalId) {
        openChat(router, clipPalId, { tabSwipe: "1" });
        return;
      }
      if (opening.current) return;
      opening.current = true;
      void openAssistantChat()
        .then((resolved) => {
          openChat(router, resolved, { tabSwipe: "1" });
        })
        .catch(() => {
          // The assistant screen owns the retry and the error line.
          router.navigate("/(app)/assistant");
        })
        .finally(() => {
          opening.current = false;
        });
    },
    [clipPalId, current, router],
  );

  const goToRef = useRef(goTo);
  goToRef.current = goTo;

  // `slop` is a fixed per-screen constant: the native activation offset is
  // captured once with the stable pan.
  const initialSlop = useRef(slop).current;

  const dragX = useSharedValue(0);
  const widthSV = useSharedValue(0);
  const enabledSV = useSharedValue(
    swipeEnabled && current !== null && index >= 0,
  );
  const indexSV = useSharedValue(index);
  const orderSV = useSharedValue<DockItemId[]>(order);
  const reducedSV = useSharedValue(reduced);
  const clipPalReadySV = useSharedValue(Boolean(clipPalId));
  // Touch bookkeeping for manual activation (the native offset thresholds had
  // a same-frame fail-before-activate race) and for making the page start at
  // zero travel once the gesture activates, on both platforms.
  const touchStartX = useSharedValue(0);
  const touchStartY = useSharedValue(0);
  const panOriginX = useSharedValue(0);
  const panActive = useSharedValue(false);

  useEffect(() => {
    enabledSV.value = swipeEnabled && current !== null && index >= 0;
    indexSV.value = index;
    orderSV.value = order;
    reducedSV.value = reduced;
    clipPalReadySV.value = Boolean(clipPalId);
  }, [
    current,
    index,
    order,
    reduced,
    clipPalId,
    clipPalReadySV,
    swipeEnabled,
  ]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      widthSV.value = event.nativeEvent.layout.width;
    },
    [widthSV],
  );

  // A page that was swiped away stays mounted underneath a pushed screen; put
  // it back at rest while it is hidden so returning to it is never offset.
  useFocusEffect(
    useCallback(() => {
      dragX.value = 0;
      return () => {
        dragX.value = 0;
      };
    }, [dragX]),
  );

  const cancelPage = useRef<(() => void) | null>(null);
  const pageTo = useCallback((target: DockItemId) => {
    cancelPage.current?.();
    cancelPage.current = afterGesture(() => {
      cancelPage.current = null;
      goToRef.current(target);
    });
  }, []);

  useEffect(
    () => () => {
      cancelPage.current?.();
      cancelPage.current = null;
    },
    [],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .onTouchesDown((event) => {
          "worklet";
          panActive.value = false;
          const touch = event.allTouches[0] ?? event.changedTouches[0];
          if (!touch) return;
          touchStartX.value = touch.absoluteX;
          touchStartY.value = touch.absoluteY;
        })
        .onTouchesMove((event, manager) => {
          "worklet";
          if (panActive.value) return;
          if (!enabledSV.value) {
            manager.fail();
            return;
          }
          const touch = event.allTouches[0] ?? event.changedTouches[0];
          if (!touch) return;
          const decision = swipeActivation(
            touch.absoluteX - touchStartX.value,
            touch.absoluteY - touchStartY.value,
            initialSlop,
          );
          if (decision === "activate") {
            panActive.value = true;
            manager.activate();
          } else if (decision === "fail") {
            manager.fail();
          }
        })
        .onStart((event) => {
          "worklet";
          // Normalise away any travel before activation (iOS includes the
          // slop in translationX, Android resets it) so the page follows the
          // finger from zero with no jump.
          panOriginX.value = event.translationX;
        })
        .onUpdate((event) => {
          "worklet";
          if (!enabledSV.value) {
            dragX.value = 0;
            return;
          }
          if (reducedSV.value) {
            dragX.value = 0;
            return;
          }
          const translationX = event.translationX - panOriginX.value;
          const direction = translationX < 0 ? "next" : "previous";
          const hasTarget =
            adjacentTab(orderSV.value, indexSV.value, direction) !== null;
          dragX.value = swipeDragOffset(
            translationX,
            hasTarget,
            widthSV.value,
          );
        })
        .onEnd((event, success) => {
          "worklet";
          panActive.value = false;
          if (!success) {
            // Cancelled mid-drag (e.g. system gesture): never page on a
            // cancelled pan; onFinalize settles the page back.
            return;
          }
          if (!enabledSV.value) {
            dragX.value = 0;
            return;
          }
          const translationX = event.translationX - panOriginX.value;
          const target = swipeTarget(orderSV.value, indexSV.value, {
            translationX,
            velocityX: event.velocityX,
          });
          if (!target) {
            dragX.value = reducedSV.value
              ? 0
              : withTiming(0, { duration: SETTLE_MS, easing: SETTLE_EASING });
            return;
          }
          if (reducedSV.value) {
            dragX.value = 0;
            runOnJS(pageTo)(target);
            return;
          }
          // Cold clip pal (no cached room): the route resolves asynchronously,
          // so do not park the page off-screen while the request is in flight.
          if (target === "clipPal" && !clipPalReadySV.value) {
            dragX.value = withTiming(0, {
              duration: SETTLE_MS,
              easing: SETTLE_EASING,
            });
            runOnJS(pageTo)(target);
            return;
          }
          const width = widthSV.value;
          const exitX = translationX < 0 ? -width : width;
          const duration = swipeCommitMs(exitX - dragX.value, width);
          dragX.value = withTiming(
            exitX,
            { duration, easing: COMMIT_EASING },
            (finished) => {
              "worklet";
              // Navigate only once the slide has reached the target, like the
              // pager's onPageSelected after its settle.
              if (finished) runOnJS(pageTo)(target);
            },
          );
        })
        .onFinalize((_event, success) => {
          "worklet";
          panActive.value = false;
          if (!success && !reducedSV.value && dragX.value !== 0) {
            dragX.value = withTiming(0, {
              duration: SETTLE_MS,
              easing: SETTLE_EASING,
            });
          }
        }),
    [
      clipPalReadySV,
      dragX,
      enabledSV,
      indexSV,
      initialSlop,
      orderSV,
      pageTo,
      panActive,
      panOriginX,
      reducedSV,
      touchStartX,
      touchStartY,
      widthSV,
    ],
  );

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[styles.fill, dragStyle]}
        onLayout={onLayout}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
