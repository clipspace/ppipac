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
import { resolveSnapRelease, snapPixelHeights } from "@/lib/sheet-snap";
import { colors } from "@/lib/theme";

/**
 * A paper bottom sheet built on Reanimated and Gesture Handler.
 *
 * It deliberately does not use a modal library: the sheet must behave the same
 * on native and in the web smoke build, and it must respect reduce motion.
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
  const progress = useSharedValue(0);
  const fade = useSharedValue(0);
  const drag = useSharedValue(0);
  /** Panel height while the sheet rests on a snap point. */
  const height = useSharedValue(0);
  /** Panel height when the current drag started. */
  const startHeight = useSharedValue(0);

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
  const openIndex = expandable
    ? Math.min(Math.max(initialSnapIndex, 0), snapHeights.length - 1)
    : 0;
  const initialHeight = expandable ? (snapHeights[openIndex] ?? 0) : 0;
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
        drag.value = 0;
        if (expandable) height.value = initialHeight;
      } else if (expandable) {
        // The keyboard or a rotation changed the available height; keep the
        // sheet on screen instead of yanking it back to the opening snap.
        height.value = Math.min(height.value, maxSnapHeight);
      }
      wasVisible.current = true;
      // The panel is the only thing with a spring; the backdrop stays on a
      // timing curve because it animates opacity.
      progress.value = reduced ? 1 : withSpring(1, motion.spring.snap);
      fade.value = reduced
        ? 1
        : withTiming(1, {
            duration: motion.duration.base,
            easing: motion.easing.out,
          });
    } else if (closing) {
      wasVisible.current = false;
      drag.value = withTiming(0, { duration: motion.duration.quick });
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
    height,
    initialHeight,
    maxSnapHeight,
    progress,
    reduced,
    visible,
  ]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: fade.value * 0.34,
  }));

  const panelStyle = useAnimatedStyle(() => {
    if (expandable) {
      // Height is the snap position; the entrance/exit slides the whole panel
      // down by its own height so closing still reads as a sheet leaving.
      return {
        height: height.value,
        transform: [{ translateY: (1 - progress.value) * (height.value + 40) }],
      };
    }
    return {
      transform: [
        { translateY: (1 - progress.value) * (panelHeight + 40) + drag.value },
      ],
    };
  });

  const pan = Gesture.Pan()
    .enabled(dismissible)
    .onBegin(() => {
      startHeight.value = expandable ? height.value : 0;
    })
    .onUpdate((event) => {
      if (expandable) {
        height.value = Math.min(
          maxSnapHeight,
          Math.max(0, startHeight.value - event.translationY),
        );
        return;
      }
      drag.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      if (expandable) {
        const target = resolveSnapRelease({
          heights: snapHeights,
          height: height.value,
          velocityY: event.velocityY,
        });
        if (target < 0) {
          runOnJS(onClose)();
        } else {
          const targetHeight = snapHeights[target] ?? maxSnapHeight;
          height.value = reduced
            ? targetHeight
            : withSpring(targetHeight, motion.spring.snap);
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
              { maxHeight: expandable ? maxSnapHeight : panelHeight },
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
                    : Math.max(insets.bottom, 16) + 20,
                },
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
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
