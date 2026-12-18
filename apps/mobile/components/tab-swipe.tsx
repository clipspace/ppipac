import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { StyleSheet, type LayoutChangeEvent } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { DOCK_ORDER, findClipPalChatId, type DockItemId } from "@/lib/app-dock";
import { openAssistantChat } from "@/lib/assistant";
import { afterGesture } from "@/lib/close-guard";
import { tapLight } from "@/lib/haptics";
import { queryKeys, useCachedData } from "@/lib/query";
import {
  adjacentTab,
  SWIPE_FAIL_DISTANCE,
  SWIPE_SLOP,
  swipeDragOffset,
  swipeTarget,
} from "@/lib/tab-swipe";
import type { ChatRow } from "@/lib/types";

/**
 * Commit timing, matching yotim's pager slide: 250 ms with the CSS
 * ease-in-out curve cubic-bezier(0.42, 0, 0.58, 1)
 * (`patches/react-native-pager-view+8.0.2.patch`: SLIDE_MS/slideEasing,
 * `motion.ts` pageSlide/inOut).
 */
const COMMIT_EASING = Easing.bezier(0.42, 0, 0.58, 1);
const COMMIT_MS = 250;
/** Release-back-to-zero timing, matching yotim's 150 ms standard curve. */
const SETTLE_EASING = Easing.bezier(0.4, 0, 0.2, 1);
const SETTLE_MS = 150;

/**
 * The dock destination's route: primary tabs navigate straight there with a
 * `tabSwipe` marker so the stack does not run its own slide on top of the
 * page slide TabSwipe already animated (yotim's pager is the only motion).
 */
function openDestination(
  router: ReturnType<typeof useRouter>,
  item: DockItemId,
) {
  if (item === "messages") {
    router.navigate({ pathname: "/(app)", params: { tabSwipe: "1" } });
  } else if (item === "settings") {
    router.navigate({ pathname: "/(app)/settings", params: { tabSwipe: "1" } });
  } else if (item === "account") {
    router.navigate({ pathname: "/(app)/accounts", params: { tabSwipe: "1" } });
  }
}

/**
 * Wraps a primary destination screen so a horizontal swipe moves to the
 * neighbouring destination in `DOCK_ORDER` (Messages → clip pal → Settings →
 * Account), like yotim's pager.
 *
 * Like the pager, the page follows the finger 1:1 on the UI thread (no JS
 * per frame), the ends rubber-band instead of wrapping, and release animates
 * the page off-screen with a 250 ms ease-in-out timing before the route
 * changes — never a spring and never navigation mid-gesture. The pan activates
 * at yotim's 10 px horizontal slop and fails on 12 px of vertical travel, so
 * vertical scrolling, pull-to-refresh and lists keep their gestures. `current`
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
}: {
  current: DockItemId | null;
  slop?: number;
  children: ReactNode;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const clipPalId = findClipPalChatId(rows);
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
      if (clipPalId) {
        router.navigate({
          pathname: "/(app)/chat/[id]",
          params: { id: clipPalId, tabSwipe: "1" },
        });
        return;
      }
      if (opening.current) return;
      opening.current = true;
      void openAssistantChat()
        .then((resolved) => {
          router.navigate({
            pathname: "/(app)/chat/[id]",
            params: { id: resolved, tabSwipe: "1" },
          });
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
  const enabledSV = useSharedValue(current !== null && index >= 0);
  const indexSV = useSharedValue(index);
  const reducedSV = useSharedValue(reduced);
  const clipPalReadySV = useSharedValue(Boolean(clipPalId));

  useEffect(() => {
    enabledSV.value = current !== null && index >= 0;
    indexSV.value = index;
    reducedSV.value = reduced;
    clipPalReadySV.value = Boolean(clipPalId);
  }, [
    current,
    index,
    reduced,
    clipPalId,
    enabledSV,
    indexSV,
    reducedSV,
    clipPalReadySV,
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
        .activeOffsetX([-initialSlop, initialSlop])
        .failOffsetY([-SWIPE_FAIL_DISTANCE, SWIPE_FAIL_DISTANCE])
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
          dragX.value = swipeDragOffset(
            event.translationX,
            hasTarget,
            widthSV.value,
          );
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
          const exitX = event.translationX < 0 ? -width : width;
          dragX.value = withTiming(
            exitX,
            { duration: COMMIT_MS, easing: COMMIT_EASING },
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
          if (!success && !reducedSV.value) {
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
      pageTo,
      reducedSV,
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
