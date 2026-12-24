import { useReducedMotion } from "@/lib/reduced-motion";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";;
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { motion } from "@/lib/motion";
import { m3MotionPatterns, m3Durations } from "@/lib/m3-motion";
import { m3Layout, m3Shape, m3State } from "@/lib/m3";
import { useI18n } from "@/lib/i18n";
import { tapLight } from "@/lib/haptics";
import {
  effectiveHandleOnlyDrag,
  resolveOpenIndex,
  resolveSnapRelease,
  rubberBand,
  snapPixelHeights,
} from "@/lib/sheet-snap";
import { createStyles, useThemeVersion, colors, withAlpha } from "@/lib/theme";
import { KeyboardAvoider } from "./keyboard-avoiding";

/** Release thresholds for dismissing a non-snapping sheet by dragging down. */
const DISMISS_DISTANCE = 96;
const DISMISS_VELOCITY = 900;

/** Horizontal padding of the sheet scroll content, shared with nested grids. */
export const SHEET_CONTENT_PADDING = 16;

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
  onClosed,
  children,
  footer,
  header,
  maxHeightRatio = 0.86,
  snapPoints,
  initialSnapIndex = 0,
  dismissible = true,
  dragFromHandleOnly = false,
  closeInPlace = false,
}: {
  visible: boolean;
  onClose: () => void;
  /** Called after the close animation finished and the Modal unmounted. */
  onClosed?: () => void;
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
  /**
   * Attach drag-to-dismiss only to the grip and header instead of the whole
   * panel. Use this when the content hosts its own vertical scroller over a
   * virtualized grid: the panel pan can then never steal the grid's drags,
   * while the grip/header still dismisses the sheet. Without a header the
   * grip alone is too thin a target, so the full-sheet pan stays attached.
   */
  dragFromHandleOnly?: boolean;
  /**
   * The `onClose` handler may keep the sheet open (e.g. a nested picker turns
   * a back/backdrop/drag close into a return to the parent view). A drag past
   * the dismiss threshold then calls `onClose` and springs the panel back
   * instead of leaving it off-screen while the sheet is still visible.
   */
  closeInPlace?: boolean;
}) {
  useThemeVersion();
  const { t } = useI18n();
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
  const contentFade = useSharedValue(0);
  const drag = useSharedValue(0);
  /** How far the panel sits below the fully expanded position, in px. */
  const offset = useSharedValue(0);
  /** `offset` when the current drag started. */
  const dragStart = useSharedValue(0);
  /** Translation at which the sheet last started taking over from the list. */
  const dragAnchor = useSharedValue(0);
  /** Whether the current pan actually moved the sheet. */
  const dragActive = useSharedValue(false);
  /** Whether the touch that started the pan landed inside the scroll area. */
  const startedInScroll = useSharedValue(false);
  /** Current ScrollView offset; the sheet only drags when the list is at top. */
  const scrollY = useSharedValue(0);
  /** Measured bounds of the scroll area inside the panel, in panel pixels. */
  const scrollTop = useSharedValue(0);
  const scrollHeight = useSharedValue(0);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const callClose = useCallback(() => {
    onCloseRef.current();
  }, []);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const notifyClosed = useCallback(() => {
    const callback = onClosedRef.current;
    if (!callback) return;
    // Let the closed Modal unmount before a caller opens its next sheet.
    setTimeout(callback, 0);
  }, []);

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
        scrollY.value = 0;
        dragActive.value = false;
        if (expandable) {
          // Open straight on a snap: `offset` is set once and the entrance
          // only animates the transform, never the panel height.
          setRestIndex(openIndex);
          setSettled(reduced);
          offset.value = maxSnapHeight - initialHeight;
          progress.value = reduced
            ? 1
            : withTiming(
                1,
                {
                  duration: m3MotionPatterns.bottomSheetEnter.duration,
                  easing: motion.easing.emphasizedDecelerate,
                },
                (finished) => {
                  if (finished) runOnJS(setSettled)(true);
                },
              );
        } else {
          drag.value = 0;
          progress.value = reduced
            ? 1
            : withTiming(1, {
                duration: m3MotionPatterns.bottomSheetEnter.duration,
                easing: motion.easing.emphasizedDecelerate,
              });
        }
        // M3 bottom sheet: scrim 0→32% over 300ms standard; content fades in
        // over the last 150ms. Reduced motion fades in place without slides.
        fade.value = withTiming(1, {
          duration: reduced ? m3Durations.short1 : m3MotionPatterns.bottomSheetEnter.scrimDuration,
          easing: motion.easing.standard,
        });
        contentFade.value = reduced
          ? 1
          : withDelay(
              200,
              withTiming(1, {
                duration: m3MotionPatterns.bottomSheetEnter.contentFade,
                easing: motion.easing.emphasizedDecelerate,
              }),
            );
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
      drag.value = reduced
        ? 0
        : withTiming(0, {
            duration: m3MotionPatterns.bottomSheetExit.duration,
            easing: motion.easing.emphasizedAccelerate,
          });
      contentFade.value = withTiming(0, {
        duration: reduced ? m3Durations.short1 : m3Durations.short2,
        easing: motion.easing.emphasizedAccelerate,
      });
      fade.value = withTiming(
        0,
        {
          duration: reduced
            ? m3Durations.short1
            : m3MotionPatterns.bottomSheetExit.scrimDuration,
          easing: motion.easing.standard,
        },
        (finished) => {
          if (finished) {
            runOnJS(setClosing)(false);
            runOnJS(notifyClosed)();
          }
        },
      );
      progress.value = reduced
        ? 0
        : withTiming(0, {
            duration: m3MotionPatterns.bottomSheetExit.duration,
            easing: motion.easing.emphasizedAccelerate,
          });
    }
  }, [
    closing,
    contentFade,
    drag,
    expandable,
    fade,
    initialHeight,
    maxSnapHeight,
    notifyClosed,
    offset,
    openIndex,
    progress,
    reduced,
    scrollY,
    dragActive,
    visible,
  ]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: fade.value * m3State.scrim,
  }));

  const contentOpacityStyle = useAnimatedStyle(() => ({
    opacity: contentFade.value,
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
   * The panel is the drag surface, not just the handle: the whole sheet follows
   * the finger when the list is at the top. The ScrollView's native gesture
   * runs simultaneously so a scrolled list keeps ownership of vertical pans
   * until it reaches offset 0; only then does a downward drag move the sheet.
   * Snapping waits for the entrance to settle and the content to lay out, so a
   * fast finger cannot drag a panel that is still arriving.
   */
  const draggable = dismissible && (!expandable || (settled && contentReady));
  const handleOnly = effectiveHandleOnlyDrag(dragFromHandleOnly, Boolean(header));

  /**
   * Wraps the ScrollView so the pan above can declare it simultaneous with
   * native scrolling instead of cancelling it.
   */
  const scrollGesture = useMemo(() => Gesture.Native(), []);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(draggable)
        // A tap stays a tap, and a horizontal swipe is left to whatever is
        // underneath instead of moving the sheet.
        .activeOffsetY([-6, 6])
        .failOffsetX([-16, 16])
        .simultaneousWithExternalGesture(scrollGesture)
        .onBegin((event) => {
          dragStart.value = expandable ? offset.value : 0;
          dragAnchor.value = 0;
          dragActive.value = false;
          // `event.y` is relative to the panel, matching the ScrollView layout,
          // unless the detector wraps only the grip/header (handle-only mode).
          startedInScroll.value = handleOnly
            ? false
            : event.y >= scrollTop.value &&
              event.y <= scrollTop.value + scrollHeight.value;
        })
        .onUpdate((event) => {
          const dy = event.translationY;
          if (startedInScroll.value && !dragActive.value) {
            if (scrollY.value > 0 || dy <= 0) {
              // The list is scrolling or pulling up: hold the sheet still and
              // move the anchor so the remaining downward travel is measured
              // from the moment the list reached the top.
              dragAnchor.value = dy;
              return;
            }
          }
          const effective = dy - dragAnchor.value;
          dragActive.value = true;
          if (expandable) {
            const raw = dragStart.value + effective;
            if (raw < 0) {
              // Past fully expanded: rubber-band instead of leaving a gap.
              offset.value = -rubberBand(-raw, maxSnapHeight);
            } else if (raw > maxSnapHeight) {
              offset.value =
                maxSnapHeight +
                rubberBand(raw - maxSnapHeight, maxSnapHeight);
            } else {
              offset.value = raw;
            }
            return;
          }
          drag.value =
            effective >= 0
              ? effective
              : -rubberBand(-effective, panelHeight);
        })
        .onEnd((event) => {
          if (!dragActive.value) return;
          if (expandable) {
            const target = resolveSnapRelease({
              heights: snapHeights,
              height: maxSnapHeight - offset.value,
              velocityY: event.velocityY,
            });
            if (target < 0) {
              runOnJS(callClose)();
              if (closeInPlace) {
                offset.value = reduced
                  ? dragStart.value
                  : withTiming(dragStart.value, {
                      duration: m3MotionPatterns.bottomSheetExit.settleDuration,
                      easing: motion.easing.emphasized,
                    });
              }
              return;
            }
            const targetOffset =
              maxSnapHeight - (snapHeights[target] ?? maxSnapHeight);
            if (reduced) {
              offset.value = targetOffset;
              runOnJS(setRestIndex)(target);
            } else {
              offset.value = withTiming(
                targetOffset,
                {
                  duration: m3MotionPatterns.bottomSheetExit.settleDuration,
                  easing: motion.easing.emphasized,
                },
                (finished) => {
                  if (finished) runOnJS(setRestIndex)(target);
                },
              );
            }
            return;
          }
          if (
            drag.value > DISMISS_DISTANCE ||
            event.velocityY > DISMISS_VELOCITY
          ) {
            runOnJS(callClose)();
            if (closeInPlace) {
              drag.value = reduced
                ? 0
                : withTiming(0, {
                    duration: m3MotionPatterns.bottomSheetExit.settleDuration,
                    easing: motion.easing.emphasized,
                  });
            }
          } else {
            drag.value = reduced
              ? 0
              : withTiming(0, {
                  duration: m3MotionPatterns.bottomSheetExit.settleDuration,
                  easing: motion.easing.emphasized,
                });
          }
        }),
    [
      callClose,
      closeInPlace,
      drag,
      dragActive,
      dragAnchor,
      dragStart,
      draggable,
      expandable,
      handleOnly,
      maxSnapHeight,
      offset,
      panelHeight,
      reduced,
      scrollGesture,
      scrollHeight,
      scrollTop,
      scrollY,
      snapHeights,
      startedInScroll,
    ],
  );

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const onScrollLayout = useCallback(
    (event: LayoutChangeEvent) => {
      scrollTop.value = event.nativeEvent.layout.y;
      scrollHeight.value = event.nativeEvent.layout.height;
    },
    [scrollHeight, scrollTop],
  );

  if (!visible && !closing) return null;

  const dragArea = (
    <View style={styles.dragArea}>
      {dismissible ? <View style={styles.handle} /> : null}
    </View>
  );
  const headerNode = header ? (
    <View style={styles.header}>{header}</View>
  ) : null;

  const panel = (
    <Animated.View
      style={[
        styles.panel,
        expandable ? { height: maxSnapHeight } : { maxHeight: panelHeight },
        panelStyle,
      ]}
      accessibilityViewIsModal
      accessibilityLabel={t("a11y.sheet")}
    >
      {handleOnly ? (
        <GestureDetector gesture={pan}>
          <View>
            {dragArea}
            {headerNode}
          </View>
        </GestureDetector>
      ) : (
        <>
          {dragArea}
          {headerNode}
        </>
      )}
      <GestureDetector gesture={scrollGesture}>
        <Animated.ScrollView
          style={[expandable ? styles.scroll : undefined, contentOpacityStyle]}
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
          keyboardDismissMode={
            Platform.OS === "ios" ? "interactive" : "on-drag"
          }
          nestedScrollEnabled
          bounces={false}
          overScrollMode="never"
          scrollEventThrottle={16}
          onScroll={onScroll}
          onLayout={onScrollLayout}
          onContentSizeChange={
            expandable ? () => setContentReady(true) : undefined
          }
        >
          {children}
        </Animated.ScrollView>
      </GestureDetector>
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
  );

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
        <KeyboardAvoider
          style={[
            styles.keyboard,
            Platform.OS === "android" && keyboardInset > 0
              ? { paddingBottom: keyboardInset }
              : null,
          ]}
          behavior="padding"
          keyboardVerticalOffset={0}
        >
          <Animated.View style={[styles.backdrop, backdropStyle]} pointerEvents="none" />
          {dismissible ? (
            <Pressable
              style={styles.backdropPress}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t("a11y.closeSheet")}
            />
          ) : (
            <View style={styles.backdropPress} pointerEvents="auto" />
          )}
          {handleOnly ? (
            panel
          ) : (
            <GestureDetector gesture={pan}>{panel}</GestureDetector>
          )}
        </KeyboardAvoider>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = createStyles(() => ({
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
    backgroundColor: colors.scrim,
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
    alignSelf: "center",
    width: "100%",
    maxWidth: m3Layout.sheetMaxWidth,
    backgroundColor: colors.surfaceContainerLow,
    borderTopLeftRadius: m3Shape.extraLarge,
    borderTopRightRadius: m3Shape.extraLarge,
    borderBottomLeftRadius: m3Shape.none,
    borderBottomRightRadius: m3Shape.none,
    paddingTop: 0,
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  dragArea: {
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 18,
    paddingBottom: 6,
  },
  handle: {
    width: m3Layout.sheetHandleWidth,
    height: m3Layout.sheetHandleHeight,
    borderRadius: m3Shape.full,
    backgroundColor: withAlpha(String(colors.onSurfaceVariant), 0.4),
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 16,
  },
  // At a snap height the panel has a fixed height, so the scroll area must
  // take the leftover space instead of sizing to its content.
  scroll: {
    flexGrow: 1,
    flexShrink: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 10,
  },
}));
