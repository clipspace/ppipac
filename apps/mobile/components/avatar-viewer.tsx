//Co-created by ai DeepSeek V4.1 Flash 1017

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/lib/api";
import { motion } from "@/lib/motion";
import { colors } from "@/lib/theme";

import { AppText } from "./ui/app-text";

/** Where the tapped avatar sat on screen. */
export interface AvatarRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface AvatarRequest {
  uri: string;
  title: string;
  /**
   * The avatar's rect, measured by whoever owns the circle. Optional so a call
   * site that never measured still opens the photo, just without the zoom.
   */
  rect?: AvatarRect;
}

interface AvatarViewerApi {
  /** Open a profile photo full screen. Avatars without a photo do nothing. */
  show: (request: AvatarRequest) => void;
}

const AvatarViewerContext = createContext<AvatarViewerApi | null>(null);

/** A modal that has not been laid out yet reports an empty rect. */
const MEASURE_ATTEMPTS = 5;
const FRAME_MS = 16;
/** The enlarged photo's corner radius, matching the old static viewer. */
const RADIUS = 8;

/** The native handle `ref` gives a `View`; it carries the measuring methods. */
export type ViewHandle = ComponentRef<typeof View>;

function measureInWindow(node: ViewHandle | null): Promise<AvatarRect | null> {
  return new Promise((resolve) => {
    if (!node?.measureInWindow) {
      resolve(null);
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
    });
  });
}

const waitFrame = () => new Promise<void>((resolve) => setTimeout(resolve, FRAME_MS));

type Phase = "idle" | "measuring" | "open" | "closing";

/**
 * A profile photo reads too small in the header, in the contact sheet and in the
 * inbox, so tapping one enlarges it the way WhatsApp does: full screen, tap
 * anywhere to close. When the caller measured its avatar, the photo grows out of
 * that circle instead of cutting in, and closing shrinks it back. The modal owns
 * the animation because it is the only view that knows its own coordinate space.
 */
export function AvatarViewerProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<AvatarRequest | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();

  const rootRef = useRef<ViewHandle>(null);
  const photoRef = useRef<ViewHandle>(null);
  /** One state machine, so a second tap can never run two timings at once. */
  const phase = useRef<Phase>("idle");

  const progress = useSharedValue(0);
  /** 1 while the photo is being scaled out of a measured rect. */
  const zooming = useSharedValue(0);
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  const fromScale = useSharedValue(1);
  const fromRadius = useSharedValue(RADIUS);

  const api_ = useMemo<AvatarViewerApi>(
    () => ({
      show: (next) => {
        // The overlay covers the screen, so a second request can only be a stale
        // callback; restarting here would leave the shared values half-way.
        if (phase.current !== "idle") return;
        phase.current = "measuring";
        zooming.value = 0;
        progress.value = 0;
        setRequest(next);
      },
    }),
    [progress, zooming],
  );

  const finishClose = useCallback(() => {
    phase.current = "idle";
    // Reset before the modal unmounts, so the next open starts from the avatar
    // and not from the last frame of the previous close.
    zooming.value = 0;
    progress.value = 0;
    setRequest(null);
  }, [progress, zooming]);

  const close = useCallback(() => {
    if (phase.current === "idle" || phase.current === "closing") return;
    if (progress.value <= 0) {
      // Still measuring (or already at rest): there is nothing to shrink.
      phase.current = "closing";
      finishClose();
      return;
    }
    phase.current = "closing";
    progress.value = withTiming(
      0,
      { duration: motion.duration.base, easing: motion.easing.in },
      (finished) => {
        if (finished) runOnJS(finishClose)();
      },
    );
  }, [finishClose, progress]);

  const rect = request?.rect;

  useEffect(() => {
    if (request === null || phase.current !== "measuring") return;
    let cancelled = false;

    const run = async () => {
      let rootRect: AvatarRect | null = null;
      let photoRect: AvatarRect | null = null;
      for (let attempt = 0; attempt < MEASURE_ATTEMPTS; attempt += 1) {
        rootRect = await measureInWindow(rootRef.current);
        photoRect = await measureInWindow(photoRef.current);
        if (cancelled) return;
        if (photoRect) break;
        await waitFrame();
      }
      if (cancelled || phase.current !== "measuring") return;

      /*
       * `measureInWindow` speaks window/screen coordinates, while the animation
       * runs inside the modal's own view. Measuring the modal's root and
       * subtracting it puts both rects in modal coordinates: on Android the
       * translucent status bar can shift the dialog's window, and assuming
       * window == screen would drag the photo's start point by that offset.
       */
      const originX = rootRect?.x ?? 0;
      const originY = rootRect?.y ?? 0;
      const target = photoRect
        ? {
            x: photoRect.x - originX,
            y: photoRect.y - originY,
            width: photoRect.width,
            height: photoRect.height,
          }
        : null;
      const start = rect
        ? {
            x: rect.x - originX,
            y: rect.y - originY,
            width: rect.width,
            height: rect.height,
          }
        : null;

      if (start && target && !reduced) {
        // Translate the (unscaled) photo's centre onto the avatar's centre, then
        // grow it from `fromScale` to 1. Both rects are centres, so a rounded
        // avatar becomes the same rounded rect around the same point.
        fromX.value =
          start.x + start.width / 2 - (target.x + target.width / 2);
        fromY.value =
          start.y + start.height / 2 - (target.y + target.height / 2);
        fromScale.value = Math.min(
          1,
          Math.max(0.02, start.width / target.width),
        );
        // A circle: `fromRadius` is the radius of the photo before it is
        // scaled, so scaling it down by `fromScale` shows the avatar's circle.
        fromRadius.value = target.width / 2;
        zooming.value = 1;
        phase.current = "open";
        progress.value = withTiming(1, {
          duration: motion.duration.entrance,
          easing: motion.easing.out,
        });
        return;
      }

      // No measurement, or reduced motion: a plain fade in place.
      zooming.value = 0;
      phase.current = "open";
      progress.value = withTiming(1, {
        duration: motion.duration.base,
        easing: motion.easing.out,
      });
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    fromRadius,
    fromScale,
    fromX,
    fromY,
    progress,
    rect,
    request,
    reduced,
    zooming,
  ]);

  const zoomStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const zoomingNow = zooming.value === 1;
    if (!zoomingNow) {
      // A plain fade: identity transform, so a previous zoom cannot leave a
      // scale or a translate behind on this view.
      return {
        opacity: p,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
        borderRadius: RADIUS,
      };
    }
    const scale = fromScale.value + (1 - fromScale.value) * p;
    return {
      opacity: 1,
      transform: [
        // Translate-then-scale order matters: the translation is applied after
        // the scale, so the centre lands exactly on the avatar at p = 0.
        { translateX: (1 - p) * fromX.value },
        { translateY: (1 - p) * fromY.value },
        { scale },
      ],
      borderRadius: fromRadius.value + (RADIUS - fromRadius.value) * p,
    };
  });
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: 0.92 * progress.value,
  }));
  const titleStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  const side = Math.min(width, height) - 24;

  return (
    <AvatarViewerContext.Provider value={api_}>
      {children}
      <Modal
        visible={request !== null}
        transparent
        // The zoom owns the arrival; a native fade would cut across it.
        animationType="none"
        statusBarTranslucent
        onRequestClose={close}
      >
        <View ref={rootRef} style={styles.root} collapsable={false}>
          <Animated.View
            style={[styles.backdrop, backdropStyle]}
            pointerEvents="none"
          />
          <Pressable
            style={styles.fill}
            onPress={close}
            accessibilityRole="button"
            accessibilityViewIsModal
            accessibilityLabel={
              request ? `Profile photo of ${request.title}. Close` : "Close photo"
            }
          >
            <View
              style={[
                styles.center,
                { paddingTop: insets.top, paddingBottom: insets.bottom },
              ]}
            >
              {request ? (
                <Animated.View
                  ref={photoRef}
                  style={[styles.photo, { width: side, height: side }, zoomStyle]}
                >
                  <Image
                    source={{ uri: request.uri, headers: api.mediaHeaders() }}
                    style={{ width: side, height: side }}
                    contentFit="contain"
                    // The zoom is the arrival; a second fade would double it.
                    transition={0}
                    accessibilityIgnoresInvertColors
                  />
                </Animated.View>
              ) : null}
              {request ? (
                <Animated.View style={titleStyle}>
                  <AppText
                    variant="body"
                    color={colors.text}
                    style={styles.title}
                    numberOfLines={2}
                  >
                    {request.title}
                  </AppText>
                </Animated.View>
              ) : null}
            </View>
          </Pressable>
        </View>
      </Modal>
    </AvatarViewerContext.Provider>
  );
}

/** Null outside the workspace (the web smoke pages do not enlarge avatars). */
export function useAvatarViewer(): AvatarViewerApi | null {
  return useContext(AvatarViewerContext);
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1 },
  backdrop: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: "#000",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    paddingHorizontal: 12,
  },
  photo: { overflow: "hidden" },
  title: {
    textAlign: "center",
  },
});
