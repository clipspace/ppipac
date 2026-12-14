//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { colors } from "@/lib/theme";
import {
  quickScrollGrabberY,
  quickScrollIndex,
} from "@/lib/media-picker";
import { AppText } from "./ui/app-text";

const GRABBER_WIDTH = 30;
const GRABBER_HEIGHT = 54;
const RAIL_WIDTH = 44;

/**
 * The floating grabber on the right edge of the gallery.
 *
 * It is a `Pan` on the handle itself, not a second scroll view: the grid keeps
 * its own momentum and this only asks it to jump. Only the handle takes
 * touches, so a thumb sliding over the tiles still scrolls them.
 *
 * The pixel→index→label mapping lives in `lib/media-picker.ts`, so the feel is
 * testable without a phone.
 */
export function GalleryScrollRail({
  itemCount,
  currentIndex,
  labelFor,
  onSeek,
  style,
}: {
  itemCount: number;
  /** Index at the top of the visible grid, synced from the list's scroll. */
  currentIndex: number;
  /** The bubble caption for an index (`Today`, `Mar 2026`). */
  labelFor: (index: number) => string;
  onSeek: (index: number) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const [railHeight, setRailHeight] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ index: number; label: string } | null>(null);

  const y = useSharedValue(0);
  const startY = useSharedValue(0);
  const maxY = useSharedValue(0);

  const draggingRef = useRef(false);
  const lastIndexRef = useRef(-1);
  const itemCountRef = useRef(itemCount);
  const labelForRef = useRef(labelFor);
  const onSeekRef = useRef(onSeek);
  itemCountRef.current = itemCount;
  labelForRef.current = labelFor;
  onSeekRef.current = onSeek;

  const trackHeight = Math.max(0, railHeight - GRABBER_HEIGHT);

  useEffect(() => {
    maxY.value = trackHeight;
    if (draggingRef.current) return;
    y.value = quickScrollGrabberY(currentIndex, itemCount, trackHeight);
  }, [currentIndex, itemCount, trackHeight, maxY, y]);

  /** Pixel position on the track → the index to jump to (and its caption). */
  function seekFromY(pixelY: number) {
    const height = maxY.value;
    const count = itemCountRef.current;
    const index = quickScrollIndex(pixelY, height, count);
    setPreview({ index, label: labelForRef.current(index) });
    if (index === lastIndexRef.current) return;
    lastIndexRef.current = index;
    onSeekRef.current(index);
  }

  function setDraggingState(next: boolean) {
    draggingRef.current = next;
    setDragging(next);
    if (!next) {
      lastIndexRef.current = -1;
      setPreview(null);
    }
  }

  const pan = Gesture.Pan()
    .activeOffsetY([-3, 3])
    .onBegin(() => {
      startY.value = y.value;
      runOnJS(setDraggingState)(true);
      runOnJS(seekFromY)(y.value);
    })
    .onUpdate((event) => {
      const limit = maxY.value;
      const next = Math.min(Math.max(startY.value + event.translationY, 0), limit);
      y.value = next;
      runOnJS(seekFromY)(next);
    })
    .onFinalize(() => {
      runOnJS(setDraggingState)(false);
    });

  const grabberStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }],
  }));

  const safeCount = Math.max(itemCount, 1);

  return (
    <View
      style={[styles.rail, style]}
      pointerEvents="box-none"
      onLayout={(event) => setRailHeight(event.nativeEvent.layout.height)}
    >
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[styles.grabberWrap, grabberStyle]}
          hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
          accessibilityRole="adjustable"
          accessibilityLabel="Scroll through photos"
          accessibilityValue={{
            min: 1,
            max: safeCount,
            now: Math.min(itemCount, Math.max(1, currentIndex + 1)),
            text: labelFor(currentIndex),
          }}
          onAccessibilityAction={(event) => {
            const step = event.nativeEvent.actionName === "increment" ? 1 : -1;
            const next = Math.min(
              Math.max(currentIndex + step, 0),
              Math.max(itemCount - 1, 0),
            );
            onSeekRef.current(next);
          }}
        >
          {dragging && preview ? (
            <View style={styles.bubble} pointerEvents="none">
              <AppText variant="micro" color={colors.text}>
                {preview.label}
              </AppText>
            </View>
          ) : null}
          <View style={styles.grabber}>
            <View style={styles.gripLine} />
            <View style={styles.gripLine} />
            <View style={styles.gripLine} />
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    width: RAIL_WIDTH,
    alignItems: "center",
    paddingVertical: 4,
  },
  grabberWrap: {
    width: GRABBER_WIDTH,
    height: GRABBER_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  grabber: {
    width: GRABBER_WIDTH,
    height: GRABBER_HEIGHT,
    borderRadius: GRABBER_WIDTH / 2,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  gripLine: {
    width: 10,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.muted,
  },
  bubble: {
    position: "absolute",
    right: GRABBER_WIDTH + 12,
    top: GRABBER_HEIGHT / 2 - 14,
    minWidth: 64,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
});
