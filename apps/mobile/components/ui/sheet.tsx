import { useEffect, useState, type ReactNode } from "react";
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
  maxHeightRatio = 0.86,
  dismissible = true,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Pinned below the scroll area, e.g. the primary action of a form. */
  footer?: ReactNode;
  maxHeightRatio?: number;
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

  const panelHeight = Math.min(
    640,
    Math.max(screenHeight - keyboardInset, 240) * maxHeightRatio,
  );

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
      drag.value = 0;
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
  }, [closing, drag, fade, progress, reduced, visible]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: fade.value * 0.34,
  }));

  const panelStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: (1 - progress.value) * (panelHeight + 40) + drag.value },
    ],
  }));

  const pan = Gesture.Pan()
    .enabled(dismissible)
    .onUpdate((event) => {
      drag.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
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
            style={[styles.panel, { maxHeight: panelHeight }, panelStyle]}
            accessibilityViewIsModal
            accessibilityLabel="Sheet"
          >
            <GestureDetector gesture={pan}>
              <View style={styles.dragArea}>
                {dismissible ? <View style={styles.handle} /> : null}
              </View>
            </GestureDetector>
            <ScrollView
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
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 10,
  },
});
