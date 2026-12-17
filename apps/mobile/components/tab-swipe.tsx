import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { DOCK_ORDER, findClipPalChatId, type DockItemId } from "@/lib/app-dock";
import { openAssistantChat } from "@/lib/assistant";
import { afterGesture } from "@/lib/close-guard";
import { tapLight } from "@/lib/haptics";
import { motion } from "@/lib/motion";
import { queryKeys, useCachedData } from "@/lib/query";
import { adjacentTab, SWIPE_SLOP, swipeDragOffset, swipeTarget } from "@/lib/tab-swipe";
import type { ChatRow } from "@/lib/types";

/** The dock destination's route: primary tabs navigate straight there. */
function openDestination(
  router: ReturnType<typeof useRouter>,
  item: DockItemId,
) {
  if (item === "messages") router.navigate("/(app)");
  else if (item === "settings") router.navigate("/(app)/settings");
  else if (item === "account") router.navigate("/(app)/accounts");
}

/**
 * Wraps a primary destination screen so a horizontal swipe moves to the
 * neighbouring destination in `DOCK_ORDER` (Messages → clip pal → Settings →
 * Account), like yotim's pager.
 *
 * The pan waits for `SWIPE_SLOP` px sideways and fails on the same vertical
 * travel, so vertical scrolling, pull-to-refresh and lists keep their
 * gestures. A drag follows the finger a little (rubber-banded at the ends) and
 * on release pages only on a long or fast swipe; the ends clamp instead of
 * wrapping. `current` is null on a normal conversation: the wrapper stays in
 * the tree (same layout, no remount) and its worklets ignore touches.
 *
 * The pan is created once and never replaced on render: current/index/reduced
 * live in shared values and navigation is read through a ref, then deferred
 * one turn with `afterGesture` so the native gesture finishes before the route
 * change unmounts the detector.
 */
export function TabSwipe({
  current,
  slop = SWIPE_SLOP,
  children,
}: {
  current: DockItemId | null;
  slop?: number;
  children: ReactNode;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const opening = useRef(false);
  const index = current ? DOCK_ORDER.indexOf(current) : -1;

  const goTo = useCallback(
    (target: DockItemId) => {
      if (target === current) return;
      tapLight();
      if (target !== "clipPal") {
        openDestination(router, target);
        return;
      }
      // The inbox cache already knows the clip pal room: go straight there.
      const id = findClipPalChatId(rows);
      if (id) {
        router.navigate({ pathname: "/(app)/chat/[id]", params: { id } });
        return;
      }
      if (opening.current) return;
      opening.current = true;
      void openAssistantChat()
        .then((resolved) => {
          router.navigate({ pathname: "/(app)/chat/[id]", params: { id: resolved } });
        })
        .catch(() => {
          // The assistant screen owns the retry and the error line.
          router.navigate("/(app)/assistant");
        })
        .finally(() => {
          opening.current = false;
        });
    },
    [current, router, rows],
  );

  const goToRef = useRef(goTo);
  goToRef.current = goTo;

  // `slop` is a fixed per-screen constant (12 for tabs, 24 for clip pal chat):
  // the native activation offset is captured once with the stable pan.
  const initialSlop = useRef(slop).current;

  const dragX = useSharedValue(0);
  const enabledSV = useSharedValue(current !== null && index >= 0);
  const indexSV = useSharedValue(index);
  const reducedSV = useSharedValue(reduced);

  useEffect(() => {
    enabledSV.value = current !== null && index >= 0;
    indexSV.value = index;
    reducedSV.value = reduced;
  }, [current, index, reduced, enabledSV, indexSV, reducedSV]);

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
        .activeOffsetX([-initialSlop, initialSlop])
        .failOffsetY([-initialSlop, initialSlop])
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
          const direction = event.translationX < 0 ? "next" : "previous";
          const hasTarget =
            adjacentTab(DOCK_ORDER, indexSV.value, direction) !== null;
          dragX.value = swipeDragOffset(event.translationX, hasTarget);
        })
        .onEnd((event) => {
          "worklet";
          if (!enabledSV.value) {
            dragX.value = 0;
            return;
          }
          const target = swipeTarget(DOCK_ORDER, indexSV.value, {
            translationX: event.translationX,
            velocityX: event.velocityX,
          });
          dragX.value = reducedSV.value ? 0 : withSpring(0, motion.spring.snap);
          if (!target) return;
          dragX.value = 0;
          runOnJS(pageTo)(target);
        })
        .onFinalize((_event, success) => {
          "worklet";
          if (!success) {
            dragX.value = reducedSV.value ? 0 : withSpring(0, motion.spring.snap);
          }
        }),
    [dragX, enabledSV, indexSV, initialSlop, pageTo, reducedSV],
  );

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.fill, dragStyle]}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
