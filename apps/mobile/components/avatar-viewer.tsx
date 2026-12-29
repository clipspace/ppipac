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
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, getApiBaseUrl } from "@/lib/api";
import {
  firstLoadable,
  fullAvatarUri,
  isServerAvatarUri,
} from "@/lib/avatars";
import {
  afterGesture,
  allowsBackdropClose,
  closeAction,
  closeDecision,
  type ClosePhase,
} from "@/lib/close-guard";
import {
  downloadAuthenticatedFile,
  savePhotoFile,
  shareFile,
} from "@/lib/media";
import { motion } from "@/lib/motion";
import { translateCurrent } from "@/lib/i18n/locales";
import { useDevicePrefs } from "@/lib/local-prefs";
import { colors } from "@/lib/theme";

import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { PhotoAction } from "./ui/photo-action";
import { ProgressBar } from "./ui/progress-bar";
import {
  ZoomableImage,
  type ZoomableImageHandle,
} from "./ui/zoomable-image";

/** Where the tapped avatar sat on screen. */
export interface AvatarRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface AvatarRequest {
  /** The list thumbnail; shown at once while the full photo loads. */
  uri: string;
  title: string;
  /**
   * The avatar's rect, measured by whoever owns the circle. Optional so a call
   * site that never measured still opens the photo, just without the zoom.
   */
  rect?: AvatarRect;
  /**
   * The avatar's own corner radius, so a rounded or square avatar grows into
   * the photo from the shape it really has instead of always a circle.
   */
  radius?: number;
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
/** Profile photos are served as JPEG by the API, whatever WhatsApp stored. */
const AVATAR_MIME = "image/jpeg";
/** A save confirmation is an aside, not a dialog. */
const NOTICE_MS = 2600;

/**
 * A cache name that is stable for one photo. The URL carries the chat (or the
 * sender) and the API base, so the same person always lands on the same file —
 * which the save path then refreshes, because a profile photo can change.
 */
function avatarFileName(uri: string): string {
  const slug = uri.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `profile-${slug.slice(-60)}.jpg`;
}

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
  const device = useDevicePrefs();

  const rootRef = useRef<ViewHandle>(null);
  const photoRef = useRef<ViewHandle>(null);
  /** One state machine, so a second tap can never run two timings at once. */
  const phase = useRef<ClosePhase>("idle");
  /** The pinch/double-tap layer inside the photo; reset before the shrink. */
  const zoomRef = useRef<ZoomableImageHandle>(null);
  /** Fingers on the photo, written from the pinch worklets. */
  const pointers = useSharedValue(0);
  /** A close asked for mid-pinch, to run once the pinch finalizes. */
  const pendingClose = useRef(false);
  /** The most fingers the backdrop saw in this touch sequence. */
  const backdropPointers = useRef(0);
  /** Pending next-turn unmount, cancelled if the viewer reopens. */
  const cancelFinish = useRef<(() => void) | null>(null);

  /** Save/Share state. The photo is whole before either starts. */
  const [exporting, setExporting] = useState<{
    action: "save" | "share";
    progress: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const apiBaseUrl = getApiBaseUrl() ?? "";
  const fullUri = request ? fullAvatarUri(request.uri, apiBaseUrl) : null;
  // The token goes to this server only, whatever URL a caller hands over.
  const headers =
    request && isServerAvatarUri(request.uri, apiBaseUrl)
      ? api.mediaHeaders()
      : {};

  const progress = useSharedValue(0);
  /** 1 while the photo is being scaled out of a measured rect. */
  const zooming = useSharedValue(0);
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);
  const fromScale = useSharedValue(1);
  const fromRadius = useSharedValue(RADIUS);
  /** Swipe-down-to-dismiss: the photo frame's offset and backdrop fade (0..1). */
  const dismissY = useSharedValue(0);
  const dismissProgress = useSharedValue(0);

  const api_ = useMemo<AvatarViewerApi>(
    () => ({
      show: (next) => {
        // The overlay covers the screen, so a second request can only be a stale
        // callback; restarting here would leave the shared values half-way.
        if (phase.current !== "idle") return;
        phase.current = "measuring";
        zooming.value = 0;
        progress.value = 0;
        pointers.value = 0;
        dismissY.value = 0;
        dismissProgress.value = 0;
        pendingClose.current = false;
        backdropPointers.current = 0;
        setExporting(null);
        setExportError(null);
        setNotice(null);
        setRequest(next);
      },
    }),
    [dismissProgress, dismissY, pointers, progress, zooming],
  );

  const finishClose = useCallback(() => {
    phase.current = "idle";
    // Reset before the modal unmounts, so the next open starts from the avatar
    // and not from the last frame of the previous close.
    zooming.value = 0;
    progress.value = 0;
    pointers.value = 0;
    pendingClose.current = false;
    backdropPointers.current = 0;
    setExporting(null);
    setExportError(null);
    setNotice(null);
    setRequest(null);
  }, [pointers, progress, zooming]);

  /**
   * Unmount one turn after the close request/pinch end, never inside a native
   * gesture callback stack. Re-checks the finger guard when the turn runs in
   * case a pinch started in the meantime.
   */
  const scheduleFinishClose = useCallback(() => {
    if (cancelFinish.current) return;
    cancelFinish.current = afterGesture(() => {
      cancelFinish.current = null;
      if (phase.current !== "closing") return;
      if (closeAction(pointers.value, phase.current) === "defer") {
        pendingClose.current = true;
        return;
      }
      finishClose();
    });
  }, [finishClose, pointers]);

  useEffect(
    () => () => {
      cancelFinish.current?.();
      cancelFinish.current = null;
    },
    [],
  );

  /**
   * The shrink reached its end. If fingers came down while it ran, the photo
   * is still a live gesture handler: keep it mounted and let `handlePinchEnd`
   * finish once the pinch is over instead of tearing it down mid-gesture.
   */
  const handleCloseEnd = useCallback(() => {
    const action = closeAction(pointers.value, phase.current);
    if (action === "defer") {
      pendingClose.current = true;
      return;
    }
    if (action === "finish") scheduleFinishClose();
  }, [pointers, scheduleFinishClose]);

  const close = useCallback(() => {
    if (phase.current === "idle") return;
    const decision = closeDecision(
      pointers.value,
      phase.current === "closing",
    );
    if (decision === "ignore") return;
    if (decision === "defer") {
      // Unmounting the gesture handler mid-pinch is the Android crash: wait
      // for `onPinchEnd` instead of closing under the fingers.
      pendingClose.current = true;
      return;
    }
    pendingClose.current = false;
    // If the photo was pinched, put it back before it shrinks into the avatar;
    // shrinking a cropped frame would look like a different photo leaving.
    zoomRef.current?.reset();
    if (progress.value <= 0) {
      // Still measuring (or already at rest): there is nothing to shrink.
      phase.current = "closing";
      scheduleFinishClose();
      return;
    }
    phase.current = "closing";
    progress.value = withTiming(
      0,
      { duration: motion.duration.base, easing: motion.easing.in },
      (finished) => {
        if (finished) runOnJS(handleCloseEnd)();
      },
    );
  }, [finishClose, handleCloseEnd, pointers, progress, scheduleFinishClose]);

  /** A queued close runs only once the pinch is over and the fingers settle. */
  const handlePinchEnd = useCallback(() => {
    if (!pendingClose.current) return;
    if (phase.current === "closing") {
      // The shrink already ended under the fingers: unmount now that the
      // pinch is over instead of leaving the viewer half-closed.
      scheduleFinishClose();
      return;
    }
    close();
  }, [close, scheduleFinishClose]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /**
   * Save or share this profile photo.
   *
   * The photo is behind the same bearer token as everything else, so it is
   * downloaded with `api.mediaHeaders()` first; `refresh` is on because a
   * profile photo can change and a stale cached copy would be a lie. The full
   * photo is what leaves the app; the thumbnail only stands in when it cannot
   * be loaded.
   */
  async function exportPhoto(action: "save" | "share") {
    if (!request || exporting) return;
    setExportError(null);
    setNotice(null);
    setExporting({ action, progress: 0 });
    try {
      const uri = await firstLoadable(
        fullUri ? [fullUri, request.uri] : [request.uri],
        (source) =>
          downloadAuthenticatedFile(source, avatarFileName(source), {
            headers,
            refresh: true,
            onProgress: (progress) =>
              setExporting((current) =>
                current ? { ...current, progress } : current,
              ),
          }),
      );
      if (action === "save") {
        const outcome = await savePhotoFile(uri, {
          dialogTitle: translateCurrent("a11y.photoSaveTitle"),
          mimeType: AVATAR_MIME,
        });
        if (outcome === "gallery") {
          setNotice(translateCurrent("a11y.savedToPhotos"));
        } else if (outcome === "opened") {
          setNotice(
            translateCurrent("media.openedInNewTab", {
              kind: translateCurrent("picker.photo"),
            }),
          );
        } else if (outcome === "sheet") {
          setNotice(translateCurrent("media.saveSheetFallback"));
        } else if (outcome === "denied") {
          setExportError(
            translateCurrent("experimental.actions.savePermissionDenied"),
          );
        }
      } else {
        await shareFile(uri, {
          dialogTitle: translateCurrent("a11y.photoShareTitle"),
          mimeType: AVATAR_MIME,
        });
      }
    } catch (cause) {
      setExportError(
        cause instanceof Error && cause.message
          ? cause.message
          : translateCurrent(
              action === "save"
                ? "a11y.savePhotoFailed"
                : "a11y.sharePhotoFailed",
            ),
      );
    } finally {
      setExporting(null);
    }
  }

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
        /*
         * The photo starts as the avatar it grew out of. `fromRadius` is in the
         * photo's unscaled units and the transform scales it, so divide the
         * avatar's real corner by `fromScale`; the circle is half the width.
         */
        fromRadius.value =
          request?.radius === undefined
            ? target.width / 2
            : Math.min(
                target.width / 2,
                Math.max(0, request.radius) / fromScale.value,
              );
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
    const d = dismissProgress.value;
    const dy = dismissY.value;
    const shrink = 1 - 0.08 * d;
    const zoomingNow = zooming.value === 1;
    if (!zoomingNow) {
      // A plain fade: identity transform, so a previous zoom cannot leave a
      // scale or a translate behind on this view.
      return {
        opacity: p,
        transform: [{ translateX: 0 }, { translateY: dy }, { scale: shrink }],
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
        { translateY: (1 - p) * fromY.value + dy },
        { scale: scale * shrink },
      ],
      borderRadius: fromRadius.value + (RADIUS - fromRadius.value) * p,
    };
  });
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: 0.92 * progress.value * (1 - dismissProgress.value),
  }));
  const titleStyle = useAnimatedStyle(() => ({
    opacity: progress.value * (1 - dismissProgress.value),
  }));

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
        {/*
          A modal is its own native view hierarchy, so the app's root gesture
          handler does not reach inside it; the pinch would never fire. Wrapping
          the content is the documented fix (the same reason `ui/sheet.tsx`
          does it).
        */}
        <GestureHandlerRootView style={styles.root}>
          <View
            ref={rootRef}
            style={styles.root}
            collapsable={false}
            accessibilityViewIsModal
          >
            <Animated.View
              style={[styles.backdrop, backdropStyle]}
              pointerEvents="none"
            />
            {/* A tap outside the photo closes. The photo itself decides what a
                tap on it means (close at rest, return to 1× while zoomed), so a
                pinch can never dismiss the viewer by accident. */}
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => {
                // A stray finger anywhere outside the photo must not dismiss
                // the viewer mid-pinch: only a genuine one-finger tap closes.
                if (
                  !allowsBackdropClose(
                    pointers.value,
                    backdropPointers.current,
                  )
                )
                  return;
                close();
              }}
              onTouchStart={(event) => {
                const count = event.nativeEvent.touches.length;
                backdropPointers.current =
                  count <= 1 ? 1 : Math.max(backdropPointers.current, count);
              }}
              accessible={false}
              importantForAccessibility="no"
            />
            <View
              style={[
                styles.center,
                { paddingTop: insets.top, paddingBottom: insets.bottom },
              ]}
              pointerEvents="box-none"
            >
              {request ? (
                <Animated.View
                  ref={photoRef}
                  style={[styles.photo, { width: side, height: side }, zoomStyle]}
                >
                  <ZoomableImage
                    ref={zoomRef}
                    source={{ uri: request.uri, headers }}
                    fullSource={fullUri ? { uri: fullUri, headers } : null}
                    resetKey={request.uri}
                    accessibilityLabel={translateCurrent("a11y.profilePhotoOf", {
                      title: request.title,
                    })}
                    accessibilityHint={
                      device.pinchZoom
                        ? translateCurrent("a11y.photoCloseHint")
                        : translateCurrent("a11y.photoCloseHintDouble")
                    }
                    pinchEnabled={device.pinchZoom}
                    allowDownscaling
                    pointers={pointers}
                    onPinchEnd={handlePinchEnd}
                    onTap={close}
                    onZoomedTap={() => zoomRef.current?.reset()}
                    onDismiss={close}
                    dismissOffset={dismissY}
                    dismissProgress={dismissProgress}
                  />
                </Animated.View>
              ) : null}
              {request ? (
                <Animated.View style={[styles.footer, titleStyle]}>
                  <View style={styles.titleRow}>
                    <AppText
                      variant="body"
                      color={colors.text}
                      style={styles.title}
                      numberOfLines={2}
                    >
                      {request.title}
                    </AppText>
                    <IconButton
                      icon="close"
                      label={translateCurrent("a11y.closePhoto")}
                      color={colors.text}
                      onPress={close}
                    />
                  </View>
                  {exportError ? (
                    <AppText variant="micro" color={colors.danger}>
                      {exportError}
                    </AppText>
                  ) : null}
                  {exporting ? (
                    <View style={styles.progress}>
                      <AppText variant="micro" color={colors.text}>
                        {translateCurrent(
                          exporting.action === "save"
                            ? "avatar.saving"
                            : "avatar.preparing",
                          { progress: Math.round(exporting.progress * 100) },
                        )}
                      </AppText>
                      <ProgressBar
                        value={exporting.progress}
                        height={3}
                        live={exporting.progress === 0}
                        label={translateCurrent("a11y.downloadingPhoto")}
                      />
                    </View>
                  ) : null}
                  {notice ? (
                    <AppText variant="micro" color={colors.accent}>
                      {notice}
                    </AppText>
                  ) : null}
                  <View style={styles.actions}>
                    <PhotoAction
                      icon="download"
                      label={translateCurrent("a11y.savePhoto")}
                      text={translateCurrent("common.save")}
                      hint={translateCurrent("a11y.savePhotoHint")}
                      busy={exporting?.action === "save"}
                      disabled={Boolean(exporting)}
                      onPress={() => void exportPhoto("save")}
                    />
                    <PhotoAction
                      icon="share"
                      label={translateCurrent("a11y.sharePhoto")}
                      text={translateCurrent("common.share")}
                      hint={translateCurrent("a11y.sharePhotoHint")}
                      busy={exporting?.action === "share"}
                      disabled={Boolean(exporting)}
                      onPress={() => void exportPhoto("share")}
                    />
                  </View>
                  <AppText variant="micro" style={styles.zoomHint}>
                    {device.pinchZoom
                      ? translateCurrent("a11y.zoomPhotoHint")
                      : translateCurrent("a11y.zoomPhotoHintDouble")}
                  </AppText>
                </Animated.View>
              ) : null}
            </View>
          </View>
        </GestureHandlerRootView>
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
  footer: { width: "100%", gap: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, textAlign: "center" },
  progress: { gap: 6 },
  actions: { flexDirection: "row", justifyContent: "center", gap: 8 },
  zoomHint: { textAlign: "center" },
});
