import { useCallback, useMemo, useRef, type ReactNode } from "react";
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
import { tapLight } from "@/lib/haptics";
import { motion } from "@/lib/motion";
import { queryKeys, useCachedData } from "@/lib/query";
import { adjacentTab, SWIPE_SLOP, swipeDirection, swipeDragOffset } from "@/lib/tab-swipe";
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
 * the tree (same layout, no remount) but its gesture is disabled.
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

  const dragX = useSharedValue(0);
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(current !== null && index >= 0)
        .activeOffsetX([-slop, slop])
        .failOffsetY([-slop, slop])
        .onUpdate((event) => {
          if (reduced) {
            dragX.value = 0;
            return;
          }
          const direction = event.translationX < 0 ? "next" : "previous";
          const hasTarget = adjacentTab(DOCK_ORDER, index, direction) !== null;
          dragX.value = swipeDragOffset(event.translationX, hasTarget);
        })
        .onEnd((event) => {
          const direction = swipeDirection(event.translationX, event.velocityX);
          const target = direction
            ? adjacentTab(DOCK_ORDER, index, direction)
            : null;
          dragX.value = reduced ? 0 : withSpring(0, motion.spring.snap);
          if (!target) return;
          dragX.value = 0;
          runOnJS(goTo)(target);
        })
        .onFinalize((_event, success) => {
          if (!success) {
            dragX.value = reduced ? 0 : withSpring(0, motion.spring.snap);
          }
        }),
    [current, index, slop, reduced, goTo, dragX],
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
