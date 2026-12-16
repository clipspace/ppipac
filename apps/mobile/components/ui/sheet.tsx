import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { motion } from "@/lib/motion";
import { tapLight } from "@/lib/haptics";
import {
  resolveOpenIndex,
  resolveSnapRelease,
  snapPixelHeights,
} from "@/lib/sheet-snap";
import { colors } from "@/lib/theme";

/**
 * A paper bottom sheet built on Reanimated and Gesture Handler.
 *
 * It deliberately does not use a modal library: the sheet must behave the same
 * on native and in the web smoke build, and it must respect reduce motion.
 *
 * Snapping never animates layout. The panel is sized once to the tallest snap
 * and the sheet moves with `translateY` only: animating `height` from a
 * Reanimated style forces a Yoga pass on the UI thread every frame, and with a
 * ScrollView inside a Modal that is how the details sheet froze on Fabric.
 * The scroll area gets a bottom pad for the part of the panel that hangs below
 * the screen, so every row stays reachable at every snap.
 */
export function Sheet({
  visible,
  onClose,
  children,
  footer,
  header,
  maxHeightRatio = 0.86,
  snapPoints,
  initialSnapIndex = 0,
  dismissible = true,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Pinned below the scroll area, e.g. the primary action of a form. */
  footer?: ReactNode;
  /** Pinned above the scroll area, e.g. a title row or tabs. */
  header?: ReactNode;
  maxHeightRatio?: number;
  /**
   * Heights the sheet can rest at, as ratios of the available screen, e.g.
   * `[0.5, 0.9, 1]`. The last ratio is the fully expanded height. With one or
   * no point the sheet keeps its content-sized behaviour.
   *
   * A footer stays at the bottom of the tallest snap, so combine the two only
   * when the sheet opens on that snap.
   */
  snapPoints?: readonly number[];
  /** Which snap point the sheet opens at. Clamped to the available points. */
  initialSnapIndex?: number;
  /** Forced flows (e.g. a required update) ignore swipe, backdrop and back. */
  dismissible?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [closing, setClosing] = useState(false);
  /** Android IME height; see the comment on the keyboard container below. */
  const [keyboardInset, setKeyboardInset] = useState(0);
  /** The snap the sheet rests on; drives the scroll area's bottom pad. */
  const [restIndex, setRestIndex] = useState(initialSnapIndex);
  /** The entrance finished and the content is laid out; drags only start then. */
  const [settled, setSettled] = useState(false);
  const [contentReady, setContentReady] = useState(false);

  const progress = useSharedValue(0);
  const fade = useSharedValue(0);
  const drag = useSharedValue(0);
  /** How far the panel sits below the fully expanded position, in px. */
  const offset = useSharedValue(0);
  /** `offset` when the current drag started. */
  const dragStart = useSharedValue(0);

  const panelHeight = Math.min(
    640,
    Math.max(screenHeight - keyboardInset, 240) * maxHeightRatio,
  );

  /**
   * Snap heights are measured against the safe screen: a ratio of 1 stops
   * under the status bar so the handle stays reachable. `insets.top` is 0 on
   * the web build.
   */
  const snapHeights = useMemo(
    () =>
      snapPoints && snapPoints.length > 1
        ? snapPixelHeights(
            Math.max(screenHeight - keyboardInset - insets.top, 240),
            snapPoints,
          )
        : [],
    [insets.top, keyboardInset, screenHeight, snapPoints],
  );
  const expandable = snapHeights.length > 1;
  const maxSnapHeight = expandable
    ? (snapHeights[snapHeights.length - 1] ?? 0)
    : 0;
  const openIndex = resolveOpenIndex(snapHeights, initialSnapIndex);
  const initialHeight = snapHeights[openIndex] ?? maxSnapHeight;
  const restHeight = expandable
    ? (snapHeights[Math.min(restIndex, snapHeights.length - 1)] ?? maxSnapHeight)
    : 0;
  /** How much of the panel hangs below the screen at the resting snap. */
  const hiddenBelow = expandable ? Math.max(0, maxSnapHeight - restHeight) : 0;
  /** Whether the sheet was already open on the previous effect run. */
  const wasVisible = useRef(false);

  useEffect(() => {
    // `KeyboardAvoidingView` does not resize inside a Modal window on Android
    // 15 (edge-to-edge), which left the quick-PIN fields and the Save button
    // under the keys. Track the IME height ourselves and pad the bottom.
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboardInset(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardInset(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (visible) {
      setClosing(true);
      if (!wasVisible.current) {
        tapLight();
        if (expandable) {
          // Open straight on a snap: `offset` is set once and the entrance
          // only animates the transform, never the panel height.
          setRestIndex(openIndex);
          setSettled(reduced);
          offset.value = maxSnapHeight - initialHeight;
          progress.value = reduced
            ? 1
            : withSpring(1, motion.spring.snap, (finished) => {
                if (finished) runOnJS(setSettled)(true);
              });
        } else {
          drag.value = 0;
          progress.value = reduced ? 1 : withSpring(1, motion.spring.snap);
        }
        // The panel is the only thing with a spring; the backdrop stays on a
        // timing curve because it animates opacity.
        fade.value = reduced
          ? 1
          : withTiming(1, {
              duration: motion.duration.base,
              easing: motion.easing.out,
            });
      } else if (expandable) {
        // A rotation or the keyboard changed the available height; keep the
        // panel on screen instead of letting a stale offset push it off.
        offset.value = Math.min(offset.value, maxSnapHeight);
      }
      wasVisible.current = true;
    } else if (closing) {
      wasVisible.current = false;
      setSettled(false);
      setContentReady(false);
      tapLight();
      drag.value = reduced ? 0 : withTiming(0, { duration: motion.duration.quick });
      progress.value = withTiming(
        0,
        { duration: reduced ? 0 : motion.duration.base },
        (finished) => {
          if (finished) runOnJS(setClosing)(false);
        },
      );
      fade.value = withTiming(0, { duration: reduced ? 0 : motion.duration.quick });
    }
  }, [
    closing,
    drag,
    expandable,
    fade,
    initialHeight,
    maxSnapHeight,
    offset,
    openIndex,
    progress,
    reduced,
    visible,
  ]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: fade.value * 0.34,
  }));

  const panelStyle = useAnimatedStyle(() => {
    if (expandable) {
      // `offset` is the snap position; the entrance adds the visible height
      // so the sheet slides in from exactly below the screen. Both are
      // transforms - the panel height is a static style.
      return {
        transform: [
          {
            translateY:
              offset.value + (1 - progress.value) * (maxSnapHeight - offset.value),
          },
        ],
      };
    }
    return {
      transform: [
        { translateY: (1 - progress.value) * (panelHeight + 40) + drag.value },
      ],
    };
  });

  /**
   * Snapping waits for the entrance to settle and the content to lay out, so a
   * fast finger cannot drag a panel that is still arriving, and the gesture
   * lives on the handle only - it never competes with the ScrollView.
   */
  const draggable = dismissible && (!expandable || (settled && contentReady));

  const pan = Gesture.Pan()
    .enabled(draggable)
    // A tap on the handle stays a tap, and a horizontal swipe is left to
    // whatever is underneath instead of moving the sheet.
    .activeOffsetY([-6, 6])
    .failOffsetX([-16, 16])
    .onBegin(() => {
      dragStart.value = expandable ? offset.value : 0;
    })
    .onUpdate((event) => {
      if (expandable) {
        offset.value = Math.max(
          0,
          Math.min(maxSnapHeight, dragStart.value + event.translationY),
        );
        return;
      }
      drag.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      if (expandable) {
        const target = resolveSnapRelease({
          heights: snapHeights,
          height: maxSnapHeight - offset.value,
          velocityY: event.velocityY,
        });
        if (target < 0) {
          runOnJS(onClose)();
          return;
        }
        const targetOffset =
          maxSnapHeight - (snapHeights[target] ?? maxSnapHeight);
        if (reduced) {
          offset.value = targetOffset;
          runOnJS(setRestIndex)(target);
        } else {
          offset.value = withSpring(
            targetOffset,
            motion.spring.snap,
            (finished) => {
              if (finished) runOnJS(setRestIndex)(target);
            },
          );
        }
        return;
      }
      if (event.translationY > 96 || event.velocityY > 900) {
        runOnJS(onClose)();
      } else {
        drag.value = reduced ? 0 : withSpring(0, motion.spring.snap);
      }
    });

  if (!visible && !closing) return null;

  return (
    <Modal
      transparent
      visible
      animationType="none"
      onRequestClose={() => {
        if (dismissible) onClose();
      }}
      statusBarTranslucent
      presentationStyle="overFullScreen"
    >
      <GestureHandlerRootView style={styles.root}>
        {/* Android 15 draws edge to edge and the Modal window no longer
            resizes for the IME, so the sheet is lifted by the measured
            keyboard height instead of relying on KeyboardAvoidingView. iOS
            still uses the built-in padding. */}
        <KeyboardAvoidingView
          style={[
            styles.keyboard,
            Platform.OS === "android" && keyboardInset > 0
              ? { paddingBottom: keyboardInset }
              : null,
          ]}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={0}
        >
          <Animated.View style={[styles.backdrop, backdropStyle]} pointerEvents="none" />
          {dismissible ? (
            <Pressable
              style={styles.backdropPress}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close sheet"
            />
          ) : (
            <View style={styles.backdropPress} pointerEvents="auto" />
          )}
          <Animated.View
            style={[
              styles.panel,
              expandable ? { height: maxSnapHeight } : { maxHeight: panelHeight },
              panelStyle,
            ]}
            accessibilityViewIsModal
            accessibilityLabel="Sheet"
          >
            <GestureDetector gesture={pan}>
              <View style={styles.dragArea}>
                {dismissible ? <View style={styles.handle} /> : null}
              </View>
            </GestureDetector>
            {header ? <View style={styles.header}>{header}</View> : null}
            <ScrollView
              style={expandable ? styles.scroll : undefined}
              contentContainerStyle={[
                styles.content,
                {
                  paddingBottom: footer
                    ? 8
                    : Math.max(insets.bottom, 16) + 20 + hiddenBelow,
                },
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              onContentSizeChange={
                expandable ? () => setContentReady(true) : undefined
              }
            >
              {children}
            </ScrollView>
            {footer ? (
              <View
                style={[
                  styles.footer,
                  { paddingBottom: Math.max(insets.bottom, 16) },
                ]}
              >
                {footer}
              </View>
            ) : null}
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "transparent",
  },
  keyboard: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.ink,
  },
  backdropPress: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  panel: {
    // Let the sheet shrink when the keyboard takes part of the screen.
    flexShrink: 1,
    backgroundColor: colors.paper,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 6,
    shadowColor: colors.ink,
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -6 },
    elevation: 12,
  },
  dragArea: {
    minHeight: 18,
    justifyContent: "center",
    alignItems: "center",
    paddingBottom: 8,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.rule,
  },
  content: {
    paddingHorizontal: 20,
    gap: 16,
  },
  // At a snap height the panel has a fixed height, so the scroll area must
  // take the leftover space instead of sizing to its content.
  scroll: {
    flexGrow: 1,
    flexShrink: 1,
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 4,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 10,
  },
});
