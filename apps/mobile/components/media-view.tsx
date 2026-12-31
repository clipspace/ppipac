//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { BetaMessage } from "@/lib/types";
import { ephemeralLabel } from "@/lib/beta";
import { afterGesture, closeAction, closeDecision } from "@/lib/close-guard";
import {
  autoSaveMediaKey,
  openGallerySettings,
  saveIncomingMediaToDevice,
  shouldPrepareAutoSave,
} from "@/lib/auto-save";
import {
  useAutoDownloadPolicy,
  useNetworkSnapshot,
  useSaveToDeviceEnabled,
} from "@/lib/use-auto-download";
import {
  CHAT_PHOTO_DATA_SAVER_WIDTH,
  chatPhotoThumbnailWidth,
  shouldAutoDownloadChatPhotoMedia,
  shouldAutoLoadChatMedia,
  shouldUpgradeThumbnail,
  thumbnailWidthFor,
} from "@/lib/data-saver";
import {
  mapDownloadProgress,
  progressEmissionKey,
} from "@/lib/download-progress";
import { enqueueChatPhotoDownload } from "@/lib/media-prefetch-queue";
import { createExclusiveLock } from "@/lib/export-guard";
import { useVideoInViewport } from "@/components/video-visibility";
import {
  discardMediaDownload,
  downloadMedia,
  explainMediaFailure,
  fetchMediaObjectUrl,
  imageSource,
  isPlaceholderMedia,
  mediaErrorMessage,
  mediaFileCardCopy,
  playMediaFile,
  savePhotoFile,
  shareFile,
} from "@/lib/media";
import { canSave, canShare, exportReveal, showsKeptViewOnceCopy } from "@/lib/media-actions";
import { mediaPreview, needsReveal, previewThumbnailAvailable } from "@/lib/media-preview";
import {
  viewerChromeShouldAutoHide,
  viewerPinchEnabled,
  viewerSurfaceFor,
} from "@/lib/media-viewer";
import {
  adjacentViewerIndex,
  viewerIndexOf,
  viewerMediaKey,
  type ViewerDirection,
  type ViewerMediaItem,
} from "@/lib/media-viewer-queue";
import { useMediaViewerQueue } from "@/lib/media-viewer-queue-context";
import {
  formatBytes,
  formatDuration,
  formatFullTimestamp,
} from "@/lib/format";
import {
  translateCurrent,
  useI18n,
  type TranslationKey,
} from "@/lib/i18n";
import { fitMediaBox, mediaBoxWidth, placeholderCardBox } from "@/lib/bubble-meta";
import { videoFitRatio } from "@/lib/video-playback";
import { bubbleTokens, colors, fonts, variant } from "@/lib/theme";
import { motion } from "@/lib/motion";
import { useDevicePrefs } from "@/lib/local-prefs";
import { usePreferences } from "@/lib/use-preferences";
import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
import { useDialog } from "./ui/dialog";
import { Icon, type IconName } from "./ui/icons";
import { PhotoAction } from "./ui/photo-action";
import { ProgressBar } from "./ui/progress-bar";
import { ZoomableImage } from "./ui/zoomable-image";
import { ViewerSwipeSurface } from "./ui/viewer-swipe-surface";
import { FullscreenVideo, inlineVideoAvailable } from "./video-player";
import { InstagramPostViewer } from "./instagram-post-viewer";
import { PhotoWait, SlowFileNote } from "./media-wait";
import { VoiceNote } from "./voice-note";
import { instagramPostUrlFromMetadata } from "@/lib/instagram-reel-link";

function mediaKindKey(kind: string): TranslationKey {
  switch (kind) {
    case "video":
      return "media.kind.video";
    case "audio":
    case "voice":
      return "media.kind.audio";
    case "document":
      return "media.kind.document";
    case "sticker":
      return "media.kind.sticker";
    case "image":
      return "media.kind.photo";
    default:
      return "media.kind.media";
  }
}

/** How long the photo's chrome stays before the picture is left alone. */
const CHROME_VISIBLE_MS = 4000;
/** A save confirmation is an aside, not a dialog. */
const NOTICE_MS = 2600;

function kindIcon(kind: BetaMessage["kind"]): IconName {
  switch (kind) {
    case "video":
      return "video";
    case "audio":
    case "voice":
      return "audio";
    case "document":
      return "document";
    case "sticker":
      return "sticker";
    default:
      return "image";
  }
}

/**
 * The placeholder while an image loads: the bubble's own fill and the kind
 * icon at 12 %, breathing instead of a black wash over a raised grey box.
 */
function MediaLoading({ kind }: { kind: BetaMessage["kind"] }) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(0.12);
  useEffect(() => {
    if (reduced) return;
    pulse.value = withRepeat(withTiming(0.18, { duration: 900 }), -1, true);
  }, [pulse, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <View style={styles.loading} pointerEvents="none">
      <Animated.View style={style}>
        <Icon name={kindIcon(kind)} size={30} color={colors.text} />
      </Animated.View>
    </View>
  );
}

/**
 * Slim progress strip over a media bubble while its full bytes land. A known
 * `Content-Length` gives a determinate fill and percent; without a total the
 * strip stays indeterminate so the bubble still shows the transfer is live.
 */
function MediaDownloadProgress({
  fraction,
  label,
  style,
}: {
  fraction: number | null;
  label: string;
  style?: object;
}) {
  const view = mapDownloadProgress(fraction);
  return (
    <View style={[styles.mediaProgress, style]} pointerEvents="none">
      <AppText variant="micro" color={colors.text} numberOfLines={1}>
        {label}
        {view.indeterminate ? "" : ` · ${view.percent}%`}
      </AppText>
      <ProgressBar
        value={view.value}
        height={3}
        live={view.indeterminate}
        label={label}
      />
    </View>
  );
}

interface ViewerMediaSurfaceProps {
  item: ViewerMediaItem;
  /** This surface belongs to the message whose bubble was tapped. */
  isOriginal: boolean;
  isCurrent: boolean;
  /** Viewer is open and this is the current item (gates video playback). */
  active: boolean;
  opened: boolean;
  initialRequest: { reveal: boolean; open: boolean } | null;
  initialVideoUri: string | null;
  initialPosterUri: string | null;
  /** The bubble already auto-downloaded the full photo into the local cache. */
  initialImageUri: string | null;
  chromeVisible: boolean;
  pinchZoomPref: boolean;
  controlsBottom: number;
  dismissY: SharedValue<number>;
  dismissProgress: SharedValue<number>;
  pointers: SharedValue<number>;
  swipeX: SharedValue<number>;
  swipeEnabled: boolean;
  swipeHasPrevious: boolean;
  swipeHasNext: boolean;
  onSwipe: (direction: ViewerDirection) => void;
  onToggleChrome: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onDismiss: () => void;
  onPinchEnd: () => void;
  onZoomChange: (zoomed: boolean) => void;
  onPhotoLoad?: () => void;
  onOpenExternal: (
    media: NonNullable<BetaMessage["media"]>,
    uri: string,
  ) => void;
}

/**
 * One slide of the full-screen viewer: a photo with zoom/pan/dismiss or a
 * video that downloads on demand. The viewer renders only the current item and
 * its immediate neighbours, so swiping never mounts the whole chat's media.
 */
function ViewerMediaSurface({
  item,
  isOriginal,
  isCurrent,
  active,
  opened: openedProp,
  initialRequest,
  initialVideoUri,
  initialPosterUri,
  initialImageUri,
  chromeVisible,
  pinchZoomPref,
  controlsBottom,
  dismissY,
  dismissProgress,
  pointers,
  swipeX,
  swipeEnabled,
  swipeHasPrevious,
  swipeHasNext,
  onSwipe,
  onToggleChrome,
  onPlayingChange,
  onDismiss,
  onPinchEnd,
  onZoomChange,
  onPhotoLoad,
  onOpenExternal,
}: ViewerMediaSurfaceProps) {
  const { t } = useI18n();
  const message = item.message;
  // Queue entries only exist for messages with media; own-fallback too.
  const media = message.media!;
  const isVideo = media.kind === "video";
  const keepViewOnce = usePreferences()["archive.keep_view_once"] !== false;
  const saveToDevice = useSaveToDeviceEnabled();

  const viewOnce = Boolean(message.view_once || media.view_once);
  const alreadyViewed = Boolean(message.viewed_at || media.viewed_at);
  const revealed = message.deleted && Boolean(message.text || message.media);
  const opened = isOriginal ? openedProp : false;
  const waitingToOpen = viewOnce && !alreadyViewed && !opened;
  const revealArchived = needsReveal({
    viewOnce,
    viewed: alreadyViewed,
    opened,
    revealed,
    keepViewOnce,
  });
  const request =
    isOriginal && initialRequest
      ? initialRequest
      : waitingToOpen
        ? { reveal: false, open: true }
        : { reveal: revealArchived, open: false };

  const label = t(mediaKindKey(media.kind));
  const [error, setError] = useState<string | null>(null);
  const [webUri, setWebUri] = useState<string | null>(() =>
    !isVideo && isOriginal ? initialImageUri : null,
  );
  const [photoLoaded, setPhotoLoaded] = useState(false);
  /** Bumped by "try again": reloads the photo or restarts the download. */
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;
  const retry = useCallback(() => {
    setError(null);
    setPhotoLoaded(false);
    setAttempt((count) => count + 1);
  }, []);
  const [videoUri, setVideoUri] = useState<string | null>(() =>
    isVideo && isOriginal ? initialVideoUri : null,
  );
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const videoProgressKeyRef = useRef<string | null>(null);
  const onPhotoLoadRef = useRef(onPhotoLoad);
  onPhotoLoadRef.current = onPhotoLoad;
  /**
   * Set as soon as a swipe commits, before the fly-out animation ends. An
   * in-flight download must not finish into an autoplaying player after the
   * user has already moved on.
   */
  const leavingRef = useRef(false);
  /** True while a finger is on the current slide; a root swap waits for rest. */
  const gestureActiveRef = useRef(false);
  /** UI-thread copy, set synchronously so a resolving download cannot race a touch. */
  const gestureActiveSV = useSharedValue(false);
  /** A download that finished during a drag/leave, applied once back at rest. */
  const pendingVideoUriRef = useRef<string | null>(null);
  /** An error from a download that finished leaving; shown if the leave cancels. */
  const pendingVideoErrorRef = useRef<string | null>(null);
  const applyTimerRef = useRef<(() => void) | null>(null);
  const isCurrentRef = useRef(isCurrent);
  isCurrentRef.current = isCurrent;
  const activeRef = useRef(active);
  activeRef.current = active;

  const cancelApplyTimer = useCallback(() => {
    applyTimerRef.current?.();
    applyTimerRef.current = null;
  }, []);

  const flushPendingVideo = useCallback(() => {
    if (gestureActiveRef.current || gestureActiveSV.value || leavingRef.current) {
      return;
    }
    const uri = pendingVideoUriRef.current;
    if (!uri) return;
    if (!isCurrentRef.current || !activeRef.current) return;
    pendingVideoUriRef.current = null;
    setVideoUri(uri);
    setError(null);
  }, [gestureActiveSV]);

  const schedulePendingVideo = useCallback(() => {
    if (applyTimerRef.current || !pendingVideoUriRef.current) return;
    applyTimerRef.current = afterGesture(() => {
      applyTimerRef.current = null;
      flushPendingVideo();
    });
  }, [flushPendingVideo]);

  const markLeaving = useCallback(() => {
    leavingRef.current = true;
    cancelApplyTimer();
  }, [cancelApplyTimer]);

  const releaseLeaving = useCallback(() => {
    leavingRef.current = false;
    const pendingError = pendingVideoErrorRef.current;
    if (pendingError) {
      pendingVideoErrorRef.current = null;
      setError(pendingError);
      setVideoProgress(null);
      return;
    }
    schedulePendingVideo();
  }, [schedulePendingVideo]);

  const handleGestureActive = useCallback(
    (gestureActive: boolean) => {
      gestureActiveRef.current = gestureActive;
      if (gestureActive) {
        cancelApplyTimer();
        return;
      }
      schedulePendingVideo();
    },
    [cancelApplyTimer, schedulePendingVideo],
  );

  const handleSurfaceSwipe = useCallback(
    (direction: ViewerDirection) => {
      onSwipe(direction);
      cancelApplyTimer();
      // If the queue could not advance (e.g. it changed mid-swipe), release
      // the deferred download instead of leaving the spinner stuck forever.
      applyTimerRef.current = afterGesture(() => {
        applyTimerRef.current = null;
        if (isCurrentRef.current) {
          // The fly-out finished but the queue could not advance; bring the
          // strip back to this slide instead of leaving it parked off-screen.
          if (swipeX.value !== 0) swipeX.value = 0;
          releaseLeaving();
        }
      });
    },
    [cancelApplyTimer, onSwipe, releaseLeaving, swipeX],
  );

  useEffect(
    () => () => {
      applyTimerRef.current?.();
      applyTimerRef.current = null;
    },
    [],
  );

  // The parent already downloaded the video whose bubble was tapped; a
  // neighbour video downloads only once it becomes the current slide.
  useEffect(() => {
    if (isOriginal && initialVideoUri && !videoUri) {
      setVideoUri(initialVideoUri);
    }
  }, [isOriginal, initialVideoUri, videoUri]);

  useEffect(() => {
    if (!isVideo && isOriginal && initialImageUri) {
      setWebUri(initialImageUri);
    }
  }, [initialImageUri, isOriginal, isVideo]);

  useEffect(() => {
    if (Platform.OS !== "web" || isVideo) return;
    if (isOriginal && initialImageUri) return;
    let alive = true;
    let objectUrl: string | null = null;
    setError(null);
    void fetchMediaObjectUrl(media.id, request)
      .then((uri) => {
        objectUrl = uri;
        if (!alive) {
          URL.revokeObjectURL(uri);
          return;
        }
        setWebUri(uri);
        onPhotoLoadRef.current?.();
      })
      .catch((cause: unknown) => {
        if (alive) {
          setError(mediaErrorMessage(cause, isVideo ? "video" : "image"));
        }
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    attempt,
    initialImageUri,
    isOriginal,
    isVideo,
    media.id,
    request.open,
    request.reveal,
    t,
  ]);

  useEffect(() => {
    if (!isVideo || !isCurrent || !active || videoUri) return;
    leavingRef.current = false;
    gestureActiveRef.current = false;
    pendingVideoErrorRef.current = null;
    const pending = pendingVideoUriRef.current;
    if (pending) {
      pendingVideoUriRef.current = null;
      setVideoUri(pending);
      setError(null);
      return;
    }
    let alive = true;
    const stillWanted = () => alive && !leavingRef.current;
    videoProgressKeyRef.current = null;
    setVideoProgress(0);
    setError(null);
    void downloadMedia(media, {
      reveal: revealArchived,
      onProgress: (fraction) => {
        if (!stillWanted()) return;
        const key = progressEmissionKey(fraction);
        if (key === videoProgressKeyRef.current) return;
        videoProgressKeyRef.current = key;
        const view = mapDownloadProgress(fraction);
        setVideoProgress(view.indeterminate ? null : view.value);
      },
    })
      .then((uri) => {
        // A neighbour video downloaded by swiping is received media too:
        // copy it to the gallery in the background without delaying playback.
        void saveIncomingMediaToDevice({
          message,
          media,
          uri,
          enabled: saveToDevice,
        });
        if (!alive) return;
        // Swapping the loading surface for the player mid-gesture would tear
        // down the gesture detector under the finger; wait for rest instead.
        if (
          leavingRef.current ||
          gestureActiveRef.current ||
          gestureActiveSV.value
        ) {
          pendingVideoUriRef.current = uri;
          return;
        }
        setVideoUri(uri);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        const message = mediaErrorMessage(cause, "video");
        if (leavingRef.current) {
          pendingVideoErrorRef.current = message;
          return;
        }
        setError(message);
      })
      .finally(() => {
        if (alive) setVideoProgress(null);
      });
    return () => {
      alive = false;
    };
  }, [
    active,
    attempt,
    gestureActiveSV,
    isCurrent,
    isVideo,
    media,
    message,
    revealArchived,
    saveToDevice,
    videoUri,
    t,
  ]);

  // A photo opened in the viewer (including one swiped to from the queue) is
  // streamed by expo-image, so with save-to-device on we fetch the original
  // bytes in the background and copy them to the gallery. The viewer opens
  // immediately; nothing here blocks the render.
  useEffect(() => {
    if (isVideo || !isCurrent || !active) return;
    if (!shouldPrepareAutoSave(saveToDevice, message, media)) return;
    void downloadMedia(media, { reveal: request.reveal, open: request.open })
      .then((uri) => {
        void saveIncomingMediaToDevice({
          message,
          media,
          uri,
          enabled: saveToDevice,
        });
      })
      .catch(() => undefined);
  }, [
    active,
    isCurrent,
    isVideo,
    media,
    message,
    request.open,
    request.reveal,
    saveToDevice,
  ]);

  const poster = viewOnce
    ? null
    : Platform.OS === "web"
      ? isOriginal && initialPosterUri
        ? { uri: initialPosterUri }
        : null
      : imageSource(media.id, { thumbnail: true, reveal: revealArchived });

  const problem = error ? (
    // Only the button takes touches, so the swipe still works around it.
    <View style={styles.viewerError} pointerEvents="box-none">
      <View pointerEvents="none">
        <AppText
          variant="micro"
          color={colors.text}
          style={styles.viewerErrorText}
        >
          {error}
        </AppText>
      </View>
      <TextButton onPress={retry} color={colors.text}>
        {t("common.tryAgain")}
      </TextButton>
    </View>
  ) : null;

  if (isVideo) {
    if (!isCurrent) {
      return (
        <View style={styles.viewerSurface}>
          {poster ? (
            <Image
              source={poster}
              style={styles.viewerPoster}
              contentFit="contain"
              accessibilityIgnoresInvertColors
            />
          ) : null}
        </View>
      );
    }
    if (!videoUri) {
      const loadingProgress = mapDownloadProgress(videoProgress);
      return (
        <ViewerSwipeSurface
          active={active && isCurrent}
          dismissOffset={dismissY}
          dismissProgress={dismissProgress}
          swipeOffset={swipeX}
          swipeEnabled={isCurrent && swipeEnabled}
          swipeHasPrevious={swipeHasPrevious}
          swipeHasNext={swipeHasNext}
          onSwipe={isCurrent ? handleSurfaceSwipe : undefined}
          onSwipeCommit={isCurrent ? markLeaving : undefined}
          onSwipeCancel={isCurrent ? releaseLeaving : undefined}
          onGestureActive={isCurrent ? handleGestureActive : undefined}
          gestureActiveValue={gestureActiveSV}
          onDismiss={isCurrent ? onDismiss : undefined}
          onDismissStart={isCurrent ? markLeaving : undefined}
          onTap={isCurrent ? onToggleChrome : undefined}
          style={styles.viewerSurface}
        >
          {poster ? (
            <Image
              source={poster}
              style={styles.viewerPoster}
              contentFit="contain"
              accessibilityIgnoresInvertColors
            />
          ) : null}
          {error ? null : (
            <View style={styles.viewerLoading} pointerEvents="none">
              <ActivityIndicator size="small" color={colors.text} />
              <AppText variant="micro" color={colors.text}>
                {!loadingProgress.indeterminate
                  ? t("media.loadingVideoProgress", {
                      progress: loadingProgress.percent,
                    })
                  : t("media.loadingVideo")}
              </AppText>
              <View style={styles.viewerProgressBar}>
                <ProgressBar
                  value={loadingProgress.value}
                  height={3}
                  live={loadingProgress.indeterminate}
                  label={t("media.loadingTheVideo")}
                />
              </View>
              {loadingProgress.indeterminate ? (
                <SlowFileNote key={attempt} color={colors.text} />
              ) : null}
            </View>
          )}
          {problem}
        </ViewerSwipeSurface>
      );
    }
    return (
      <FullscreenVideo
        id={item.messageId}
        uri={videoUri}
        poster={poster}
        label={t("media.fromSender", {
          label,
          sender: item.senderLabel,
        })}
        active={active && isCurrent}
        chromeVisible={chromeVisible}
        onToggleChrome={onToggleChrome}
        onPlayingChange={isCurrent ? onPlayingChange : undefined}
        onDismiss={onDismiss}
        dismissOffset={dismissY}
        dismissProgress={dismissProgress}
        controlsBottom={controlsBottom}
        onOpenExternal={() => onOpenExternal(media, videoUri)}
        swipeOffset={swipeX}
        swipeEnabled={isCurrent && swipeEnabled}
        swipeHasPrevious={swipeHasPrevious}
        swipeHasNext={swipeHasNext}
        onSwipe={isCurrent ? onSwipe : undefined}
      />
    );
  }

  const source =
    Platform.OS === "web"
      ? webUri
        ? { uri: webUri }
        : undefined
      : initialImageUri
        ? { uri: initialImageUri }
        : imageSource(media.id, request);

  return (
    <View style={styles.viewerSurface}>
      {/* The preview is always on the server, also when the photo is not. */}
      {!photoLoaded && poster ? (
        <View style={styles.viewerLoading} pointerEvents="none">
          <Image
            source={poster}
            style={styles.viewerPoster}
            contentFit="contain"
            accessible={false}
            accessibilityIgnoresInvertColors
          />
        </View>
      ) : null}
      <ZoomableImage
        key={attempt}
        source={source}
        imageSize={
          media.width && media.height
            ? { width: media.width, height: media.height }
            : null
        }
        resetKey={item.key}
        accessibilityLabel={t("media.fromSender", {
          label,
          sender: item.senderLabel,
        })}
        accessibilityHint={
          pinchZoomPref
            ? t("media.zoomHintPinch")
            : t("media.zoomHintDouble")
        }
        allowDownscaling
        pinchEnabled={viewerPinchEnabled(false, pinchZoomPref)}
        cachePolicy={viewOnce ? "memory" : "memory-disk"}
        pointers={isCurrent ? pointers : undefined}
        onPinchEnd={isCurrent ? onPinchEnd : undefined}
        onLoad={() => {
          setPhotoLoaded(true);
          setError(null);
          if (isOriginal) onPhotoLoadRef.current?.();
        }}
        onError={() => {
          setError(
            viewOnce
              ? t("media.viewOnceOpenFailed")
              : t("media.loadFailed"),
          );
          if (Platform.OS === "web") return;
          // expo-image does not say why; ask the server for the reason.
          const failed = attempt;
          void explainMediaFailure(media.id, { reveal: request.reveal }).then(
            (reason) => {
              if (!reason || attemptRef.current !== failed) return;
              setError((current) => (current ? reason : current));
            },
          );
        }}
        onTap={isCurrent ? onToggleChrome : undefined}
        onZoomedTap={isCurrent ? onToggleChrome : undefined}
        onZoomChange={isCurrent ? onZoomChange : undefined}
        onDismiss={isCurrent ? onDismiss : undefined}
        dismissOffset={dismissY}
        dismissProgress={dismissProgress}
        swipeOffset={swipeX}
        swipeEnabled={isCurrent && swipeEnabled}
        swipeHasPrevious={swipeHasPrevious}
        swipeHasNext={swipeHasNext}
        onSwipe={isCurrent ? onSwipe : undefined}
      />
      {photoLoaded || error ? null : (
        <View style={styles.viewerLoading} pointerEvents="none">
          <PhotoWait key={attempt} />
        </View>
      )}
      {problem}
    </View>
  );
}

interface MediaViewProps {
  message: BetaMessage;
  senderLabel: string;
  onViewed: (message: BetaMessage) => void;
  /** Cell width when the media sits in an album grid. */
  width?: number;
  /** Uniform album tile height; the thumbnail crops, the viewer does not. */
  fixedHeight?: number;
  /** Avatar gutter the row leaves; group incoming rows reserve 36 dp. */
  gutter?: number;
  /** Bubble long-press handler: the poster's Pressable must forward it. */
  onLongPress?: () => void;
}

function mediaViewPropsEqual(prev: MediaViewProps, next: MediaViewProps): boolean {
  return (
    prev.message === next.message &&
    prev.senderLabel === next.senderLabel &&
    prev.onViewed === next.onViewed &&
    prev.width === next.width &&
    prev.fixedHeight === next.fixedHeight &&
    prev.gutter === next.gutter
  );
}

/**
 * A virtualised list hands one cell a different message. Keying the body by
 * id remounts it in the same render, so the recycled cell never paints the
 * previous message's loaded/loading overlay for a frame. The memo comparator
 * ignores the re-created long-press closure when the message identity is the
 * same: the closure only calls message actions for that same row.
 */
export const MediaView = memo(function MediaView(props: MediaViewProps) {
  return <MediaViewBody key={props.message.id} {...props} />;
}, mediaViewPropsEqual);

const MediaViewBody = memo(function MediaViewBody({
  message,
  senderLabel,
  onViewed,
  width,
  fixedHeight,
  gutter = 0,
  onLongPress,
}: MediaViewProps) {
  const { t } = useI18n();
  const media = message.media;
  const visible = useVideoInViewport(message.id);
  const autoDownloadPolicy = useAutoDownloadPolicy();
  const network = useNetworkSnapshot();
  const saveToDevice = useSaveToDeviceEnabled();
  const [manualLoad, setManualLoad] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  /** A large `?w=1280` preview failed (e.g. older server): fall back to 512 px. */
  const [largeThumbFailed, setLargeThumbFailed] = useState(false);
  useEffect(() => {
    setLargeThumbFailed(false);
    setLocalImageFailed(false);
  }, [media?.id]);
  const previewAutoAllowed = shouldAutoLoadChatMedia(
    autoDownloadPolicy,
    network,
  );
  const inlineAllowed = manualLoad || (previewAutoAllowed && visible);
  const posterIsVideo = media?.kind === "video";
  const { width: screenWidth, scale: screenScale } = useWindowDimensions();
  const dialog = useDialog();
  const [opened, setOpened] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [instagramViewerOpen, setInstagramViewerOpen] = useState(false);
  // Shared Instagram posts arrive with a preview image plus ingest metadata;
  // tapping them opens the post's own carousel viewer, never the chat queue.
  const instagramPostUrl = useMemo(
    () => instagramPostUrlFromMetadata(message.raw_metadata),
    [message.raw_metadata],
  );
  // The request options for the currently opened viewer, frozen at tap time:
  // the first view-once open is a single `open=1` commit and must not change
  // into a reveal (or drop `open=1` and refetch with 410) when `viewed_at`
  // patches mid-view.
  const [viewerRequest, setViewerRequest] = useState<{
    reveal: boolean;
    open: boolean;
  }>({ reveal: false, open: false });
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const bubbleProgressKeyRef = useRef<string | null>(null);
  /** ProgressBar state for openFile/prepareAudio; ignored for stale/long waits. */
  const applyBubbleProgress = useCallback((fraction: number) => {
    const key = progressEmissionKey(fraction);
    if (key === bubbleProgressKeyRef.current) return;
    bubbleProgressKeyRef.current = key;
    const view = mapDownloadProgress(fraction);
    setDownloadProgress(view.indeterminate ? null : view.value);
  }, []);
  /** Shown under the poster when the platform had to fall back to a share sheet. */
  const [videoHint, setVideoHint] = useState<string | null>(null);
  const [thumbUri, setThumbUri] = useState<string | null>(null);
  /** The auto-downloaded full photo in the local cache (native file URI or web blob). */
  const [fullImageUri, setFullImageUri] = useState<string | null>(null);
  const [localImageFailed, setLocalImageFailed] = useState(false);
  const [photoDownloading, setPhotoDownloading] = useState(false);
  const [photoDownloadProgress, setPhotoDownloadProgress] = useState<number | null>(
    null,
  );
  const photoProgressKeyRef = useRef<string | null>(null);
  const fullImageUriRef = useRef<string | null>(null);
  fullImageUriRef.current = fullImageUri;
  const messageRef = useRef(message);
  messageRef.current = message;
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const saveToDeviceRef = useRef(saveToDevice);
  saveToDeviceRef.current = saveToDevice;
  /** The downloaded clip, once the full-screen viewer can play it. */
  const [videoUri, setVideoUri] = useState<string | null>(null);
  /** Whether the full-screen video is playing (paused clips keep chrome up). */
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [preferFull, setPreferFull] = useState(false);
  const [imageState, setImageState] = useState<
    "loading" | "loading-full" | "loaded" | "error"
  >("loading");
  const [imageRetry, setImageRetry] = useState(0);
  /** Why the preview or sticker failed, once the server said so. */
  const [imageReason, setImageReason] = useState<string | null>(null);
  /** What "try again" under the bubble repeats; null hides the button. */
  const [retryAction, setRetryAction] = useState<"file" | "audio" | null>(null);
  const [audioRetry, setAudioRetry] = useState(0);
  const reduced = useReducedMotion();
  const [viewerMounted, setViewerMounted] = useState(false);
  const viewer = useSharedValue(0);
  /** The photo's own scale: a spring, while the backdrop stays a timing fade. */
  const viewerScale = useSharedValue(0.985);
  /** The one-time view was already reported for this mount. */
  const recordedView = useRef(false);
  /** Unique one-shot (open=1) temp files this mount owns. */
  const oneShotUris = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const viewerWasOpen = useRef(false);
  const releaseOneShot = useCallback((uri: string) => {
    if (!oneShotUris.current.delete(uri)) return;
    void discardMediaDownload(uri);
  }, []);
  const releaseAllOneShot = useCallback(() => {
    const uris = [...oneShotUris.current];
    oneShotUris.current.clear();
    for (const uri of uris) void discardMediaDownload(uri);
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseAllOneShot();
      const uri = fullImageUriRef.current;
      if (uri && Platform.OS === "web" && uri.startsWith("blob:")) {
        URL.revokeObjectURL(uri);
      }
    };
  }, [releaseAllOneShot]);
  // Closing the full-screen viewer drops any one-shot view-once temp bytes
  // (and forgets the local video URI so a reopened view re-checks the server
  // instead of replaying the old temp file).
  useEffect(() => {
    if (fullOpen) {
      viewerWasOpen.current = true;
      return;
    }
    if (!viewerWasOpen.current) return;
    viewerWasOpen.current = false;
    if (videoUri && oneShotUris.current.has(videoUri)) {
      releaseOneShot(videoUri);
      setVideoUri(null);
    }
    releaseAllOneShot();
  }, [fullOpen, releaseAllOneShot, releaseOneShot, videoUri]);
  /** Fingers on the photo, written from the pinch worklets. */
  const pointers = useSharedValue(0);
  /** Swipe-down-to-dismiss: the photo area's offset and backdrop fade (0..1). */
  const dismissY = useSharedValue(0);
  const dismissProgress = useSharedValue(0);
  /** A close asked for mid-pinch, to run once the pinch finalizes. */
  const pendingClose = useRef(false);
  /** The fade ended mid-pinch, so the unmount waits for `onPinchEnd`. */
  const pendingUnmount = useRef(false);
  /** Pending next-turn unmount, cancelled if the viewer reopens. */
  const cancelUnmount = useRef<(() => void) | null>(null);
  const insets = useSafeAreaInsets();

  // The chat registers its ordered photo/clip queue; without a provider (or
  // for a message not in it, e.g. an unopened view-once photo) the viewer runs
  // as a single-item singleton and horizontal navigation is disabled.
  const queue = useMediaViewerQueue();
  const placeholderMedia = isPlaceholderMedia(media);
  const ownKey = media && !placeholderMedia ? viewerMediaKey(message) : null;
  const ownItem = useMemo<ViewerMediaItem | null>(
    () =>
      media && ownKey && !placeholderMedia
        ? {
            key: ownKey,
            messageId: message.id,
            mediaId: media.id,
            message,
            senderLabel,
            kind: media.kind === "video" ? "video" : "image",
          }
        : null,
    [media, message, ownKey, placeholderMedia, senderLabel],
  );
  const ownQueueIndex = viewerIndexOf(queue, ownKey);
  const queueUsable = queue !== null && ownQueueIndex >= 0;
  const items = useMemo(() => {
    if (queueUsable && queue) return queue;
    return ownItem ? [ownItem] : [];
  }, [queueUsable, queue, ownItem]);
  const [activeKey, setActiveKey] = useState<string | null>(ownKey);
  const foundActive = viewerIndexOf(items, activeKey);
  const activeIndex =
    foundActive >= 0 ? foundActive : queueUsable ? ownQueueIndex : 0;
  const activeItem = items[activeIndex] ?? ownItem;
  const activeMediaKind =
    (activeItem?.message.media ?? media)?.kind ?? null;
  const activePosterIsVideo = activeMediaKind === "video";
  /** Horizontal pager offset for the current ±1 strip. */
  const swipeX = useSharedValue(0);
  useLayoutEffect(() => {
    swipeX.value = 0;
  }, [activeKey, swipeX]);
  const handleSwipe = useCallback(
    (direction: ViewerDirection) => {
      const nextIndex = adjacentViewerIndex(
        items.length,
        activeIndex,
        direction,
      );
      const next = nextIndex === null ? undefined : items[nextIndex];
      if (!next) {
        // The queue changed mid-swipe; bring the strip back instead of
        // leaving it parked off-screen with no activeKey change to reset it.
        if (swipeX.value !== 0) swipeX.value = 0;
        return;
      }
      setActiveKey(next.key);
    },
    [activeIndex, items, swipeX],
  );

  /*
   * The viewer's chrome (title, close, save, share) fades out after a few
   * seconds so the photo is not framed by buttons, and a tap brings it back.
   * None of this touches the zoom: the fade is one timing per toggle.
   */
  const [chrome, setChrome] = useState(true);
  const [screenReader, setScreenReader] = useState(false);
  const [exporting, setExporting] = useState<{
    action: "save" | "share";
    progress: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDenied, setExportDenied] = useState(false);
  /** The save or share that failed, for its "try again". */
  const [exportFailed, setExportFailed] = useState<"save" | "share" | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const exportLockRef = useRef<ReturnType<typeof createExclusiveLock> | null>(
    null,
  );
  if (exportLockRef.current === null) {
    exportLockRef.current = createExclusiveLock();
  }
  const chromeOpacity = useSharedValue(1);

  const chromeVisible =
    chrome || Boolean(exporting) || Boolean(exportError) || Boolean(notice);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (active) setScreenReader(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      setScreenReader,
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  // Nothing auto-hides under a screen reader: a magnifier user cannot "tap the
  // photo to bring the buttons back" reliably. A paused video also keeps its
  // controls up, the same way a native player does.
  useEffect(() => {
    if (!fullOpen || !chromeVisible) return;
    if (
      !viewerChromeShouldAutoHide({
        isVideo: activePosterIsVideo,
        videoPlaying,
        screenReader,
      })
    ) {
      return;
    }
    const timer = setTimeout(() => setChrome(false), CHROME_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [
    activeKey,
    activePosterIsVideo,
    chromeVisible,
    fullOpen,
    screenReader,
    videoPlaying,
  ]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const target = chromeVisible ? 1 : 0;
    chromeOpacity.value = reduced
      ? target
      : withTiming(target, {
          duration: motion.duration.quick,
          easing: motion.easing.out,
        });
  }, [chromeOpacity, chromeVisible, reduced]);

  const toggleChrome = () => setChrome((visible) => !visible);

  // Open in place: the backdrop fades while the photo springs to size.
  // `viewerMounted` keeps the modal alive for the exit so closing is a fade,
  // not a cut.
  useEffect(() => {
    if (!fullOpen) return;
    cancelUnmount.current?.();
    cancelUnmount.current = null;
    pointers.value = 0;
    dismissY.value = 0;
    dismissProgress.value = 0;
    swipeX.value = 0;
    pendingClose.current = false;
    pendingUnmount.current = false;
    setActiveKey(ownKey);
    setViewerMounted(true);
    if (reduced) {
      viewer.value = 1;
      viewerScale.value = 1;
      return;
    }
    viewer.value = withTiming(1, {
      duration: motion.duration.base,
      easing: motion.easing.out,
    });
    viewerScale.value = withSpring(1, motion.spring.snap);
  }, [
    dismissProgress,
    dismissY,
    fullOpen,
    ownKey,
    pointers,
    reduced,
    swipeX,
    viewer,
    viewerScale,
  ]);

  /**
   * Unmount one turn after the fade/pinch ends, never inside the native gesture
   * callback stack. Re-checks the finger guard when the turn runs in case a
   * pinch started in the meantime.
   */
  const scheduleUnmount = useCallback(() => {
    if (cancelUnmount.current) return;
    cancelUnmount.current = afterGesture(() => {
      cancelUnmount.current = null;
      if (closeAction(pointers.value, "closing") === "defer") {
        pendingUnmount.current = true;
        return;
      }
      setViewerMounted(false);
    });
  }, [pointers]);

  useEffect(
    () => () => {
      cancelUnmount.current?.();
      cancelUnmount.current = null;
    },
    [],
  );

  /**
   * The fade reached its end. A pinch started while it ran means the detector
   * is still live, so keep the modal mounted and let `handlePinchEnd` unmount
   * it instead of tearing the gesture handler down mid-pinch.
   */
  const handleFadeEnd = useCallback(() => {
    const action = closeAction(pointers.value, "closing");
    if (action === "defer") {
      pendingUnmount.current = true;
      return;
    }
    if (action === "finish") scheduleUnmount();
  }, [pointers, scheduleUnmount]);

  useEffect(() => {
    if (fullOpen || !viewerMounted) return;
    if (reduced) {
      viewer.value = 0;
      viewerScale.value = 0.985;
      scheduleUnmount();
      return;
    }
    // The scale settles under the fade; the fade alone decides when the
    // modal may unmount.
    viewerScale.value = withTiming(0.985, {
      duration: motion.duration.quick,
      easing: motion.easing.in,
    });
    viewer.value = withTiming(
      0,
      { duration: motion.duration.quick, easing: motion.easing.in },
      (finished) => {
        if (finished) runOnJS(handleFadeEnd)();
      },
    );
  }, [
    fullOpen,
    handleFadeEnd,
    reduced,
    scheduleUnmount,
    viewer,
    viewerScale,
    viewerMounted,
  ]);

  const viewerStyle = useAnimatedStyle(() => ({ opacity: viewer.value }));
  const viewerContentStyle = useAnimatedStyle(() => ({
    opacity: viewer.value,
    transform: [{ scale: viewerScale.value }],
  }));
  const viewerBackdropStyle = useAnimatedStyle(() => ({
    opacity: 1 - dismissProgress.value,
  }));
  const dismissPhotoStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: dismissY.value },
      { scale: 1 - 0.06 * dismissProgress.value },
    ],
  }));
  const viewerStripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeX.value }],
  }));
  const chromeFadeStyle = useAnimatedStyle(() => ({
    opacity: chromeOpacity.value * (1 - dismissProgress.value),
  }));

  /**
   * Close the viewer, but never unmount the gesture handler mid-pinch: a
   * close requested while two fingers are down waits for the pinch to end.
   */
  const closeViewer = useCallback(() => {
    const decision = closeDecision(pointers.value, !fullOpen);
    if (decision === "ignore") return;
    if (decision === "defer") {
      pendingClose.current = true;
      return;
    }
    pendingClose.current = false;
    setFullOpen(false);
  }, [fullOpen, pointers]);

  const handlePinchEnd = useCallback(() => {
    if (pendingUnmount.current) {
      pendingUnmount.current = false;
      scheduleUnmount();
      return;
    }
    if (pendingClose.current) closeViewer();
  }, [closeViewer, scheduleUnmount]);

  const alreadyViewed = Boolean(message.viewed_at);
  const revealed = message.deleted && Boolean(message.text || message.media);
  const viewOnce = Boolean(message.view_once);
  // "Keep opened view-once media" turns a spent view into the archived copy
  // instead of the placeholder, exactly like the reveal action does.
  const keepViewOnce = usePreferences()["archive.keep_view_once"] !== false;
  // Off unmounts the pinch entirely; double-tap zoom still works.
  const device = useDevicePrefs();
  const previewState = mediaPreview({
    viewOnce,
    viewed: alreadyViewed,
    opened,
    revealed,
    keepViewOnce,
    // A sticker has no generated thumbnail on purpose (a JPEG thumbnail would
    // flatten its transparency), so its own webp *is* the preview; see
    // `previewThumbnailAvailable`.
    thumbnailAvailable: media !== null && previewThumbnailAvailable(media, viewOnce),
  });
  const consumed = previewState === "consumed";
  /** The archived copy is reachable: an explicit reveal, or the keep pref. */
  const revealArchived = needsReveal({
    viewOnce,
    viewed: alreadyViewed,
    opened,
    revealed,
    keepViewOnce,
  });
  /**
   * This request is the deliberate tap that spends the one view. It is only
   * ever true for the unopened message, before the server recorded the view.
   */
  const waitingToOpen = viewOnce && !alreadyViewed && !opened;
  /** Plain incoming/outgoing photo we may preview and prefetch in the clear. */
  const ordinaryPhoto =
    media?.kind === "image" &&
    previewState === "normal" &&
    !viewOnce &&
    !message.deleted;

  // Every open starts with the chrome on and the photo whole; the zoom itself
  // lives inside `ZoomableImage` and resets with the modal. A video starts
  // playing and lets its controls report when playback pauses.
  useEffect(() => {
    if (!fullOpen) return;
    setChrome(true);
    setExportError(null);
    setNotice(null);
    setVideoPlaying(false);
  }, [fullOpen]);

  // Moving to another item keeps the header/actions in sync with it; clear
  // any transient notice and let a video report its own playback state.
  useEffect(() => {
    setVideoPlaying(false);
    setExportError(null);
    setExportDenied(false);
    setNotice(null);
    setExporting(null);
    setChrome(true);
  }, [activeKey]);

  // Geometry first: the responsive thumbnail budget depends on the rendered
  // box width, and album tiles have a fixed cell width passed by AlbumRow.
  // Media bleeds to the bubble edge: the bubble leaves a 4 pt inset, the row
  // 12 pt on each side and a group incoming row a 36 pt avatar gutter. The
  // width comes from the mode's own max-width key, so WhatsApp's 79 % column
  // is never overrun (the old fixed 82 % clipped the right edge).
  const photoWidth =
    width ?? mediaBoxWidth(screenWidth, variant["bubble.maxWidthPct"], gutter);
  // A video keeps its own ratio from the metadata; without one it keeps the
  // square box every media gets, and `contentFit="contain"` never distorts it.
  const ratio =
    media?.kind === "video"
      ? videoFitRatio(media)
      : media?.width && media.height && media.height > 0
        ? media.width / media.height
        : 1;
  // Fit, do not crop: cap the height, then let the width shrink to the ratio.
  // An album cell is the exception: a uniform tile keeps the grid even, and
  // the full photo is one tap away in the viewer.
  const photo = fixedHeight
    ? { width: photoWidth, height: fixedHeight }
    : fitMediaBox(photoWidth, ratio);
  // A sticker keeps its own aspect but never takes a photo's place in the
  // thread: cap the long edge at the sticker size.
  // Placeholder/file cards need an explicit bounded width: a `width: "100%"`
  // row inside a shrink-wrapped bubble collapses to ~40 px in Yoga.
  const placeholderBox = placeholderCardBox(
    photoWidth,
    media?.width && media?.height && media.height > 0
      ? media.width / media.height
      : Number.NaN,
  );
  const stickerMax = Math.min(148, Math.round(screenWidth * 0.34));
  const stickerRatio =
    media?.width && media.height && media.height > 0
      ? media.width / media.height
      : 1;
  const stickerWidth =
    stickerRatio >= 1 ? stickerMax : Math.max(48, Math.round(stickerMax * stickerRatio));
  const stickerHeight =
    stickerRatio <= 1 ? stickerMax : Math.max(48, Math.round(stickerMax / stickerRatio));
  const boxWidth = media?.kind === "sticker" ? stickerWidth : photo.width;
  const boxHeight = media?.kind === "sticker" ? stickerHeight : photo.height;

  const dataSaver =
    chatPhotoThumbnailWidth({
      policy: autoDownloadPolicy,
      network,
    }) <= CHAT_PHOTO_DATA_SAVER_WIDTH;
  const targetThumbWidth = thumbnailWidthFor(
    width !== undefined
      ? "album"
      : media?.kind === "sticker"
        ? "sticker"
        : "chat",
    boxWidth,
    screenScale,
    dataSaver,
  );
  const [thumbRequestWidth, setThumbRequestWidth] = useState(targetThumbWidth);
  useEffect(() => {
    setThumbRequestWidth((current) =>
      shouldUpgradeThumbnail({
        currentWidth: current,
        nextWidth: targetThumbWidth,
        loaded: imageState === "loaded",
      })
        ? targetThumbWidth
        : current,
    );
  }, [targetThumbWidth, imageState]);

  // The server renders a poster frame for videos, so a video reads inline
  // exactly like a photo. A tap downloads the file and opens the same
  // full-screen viewer photos use, now playing the clip.
  const thumbSource =
    media &&
    !placeholderMedia &&
    (media.kind === "image" ||
      media.kind === "sticker" ||
      media.kind === "video");
  const isSticker = media?.kind === "sticker";
  const useThumb =
    Boolean(media?.thumbnail_available) && previewState === "normal";
  /** A broken thumbnail falls back to the full file before giving up — but a
   * view-once preview never escalates: only the thumbnail may be requested
   * before the view is spent. */
  const mayFallBackToFull = previewState === "normal" && !viewOnce;
  const thumbMode = useThumb && !preferFull;
  /** Responsive preview width: 256/512 for album tiles, 512/800/1280 for chat. */
  const thumbWidthParam =
    thumbMode && !largeThumbFailed && thumbRequestWidth > 0 &&
    thumbRequestWidth !== CHAT_PHOTO_DATA_SAVER_WIDTH
      ? thumbRequestWidth
      : undefined;
  // Once the full photo lands in the local cache, prefer it over the
  // thumbnail; it opens instantly and skips another network fetch.
  const localImageSource = useMemo(
    () =>
      fullImageUri && ordinaryPhoto ? { uri: fullImageUri } : undefined,
    [fullImageUri, ordinaryPhoto],
  );
  // Stable source object: expo-image compares source identity, so rebuilding
  // `{ uri, headers }` on every re-render can restart or drop the load.
  const nativeThumbSource = useMemo(
    () =>
      media && thumbSource
        ? (localImageSource ??
          imageSource(media.id, {
            thumbnail: thumbMode,
            reveal: revealArchived,
            ...(thumbWidthParam ? { width: thumbWidthParam } : {}),
          }))
        : undefined,
    [
      localImageSource,
      media,
      revealArchived,
      thumbMode,
      thumbSource,
      thumbWidthParam,
    ],
  );
  // Stickers get no JPEG thumbnail (that would flatten their transparency),
  // so the webp itself is the preview — but only for ordinary stickers, never
  // for a view-once message that has not been opened.
  const canPreview =
    Boolean(thumbSource) &&
    (useThumb || (isSticker && previewState === "normal"));

  useEffect(() => {
    if (
      Platform.OS !== "web" ||
      !media ||
      placeholderMedia ||
      !thumbSource ||
      !inlineAllowed ||
      previewState !== "normal"
    ) {
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    const load = async () => {
      const baseOptions = {
        thumbnail: thumbMode,
        reveal: revealArchived,
      };
      try {
        const uri = await fetchMediaObjectUrl(
          media.id,
          thumbWidthParam
            ? { ...baseOptions, width: thumbWidthParam }
            : baseOptions,
        );
        if (!active) {
          URL.revokeObjectURL(uri);
          return;
        }
        objectUrl = uri;
        setThumbUri(uri);
        setImageState("loaded");
        return;
      } catch (cause) {
        if (!active) return;
        // The card already says that it failed; only a real reason adds to it.
        const reason = mediaErrorMessage(cause, media.kind);
        setImageReason(
          reason === translateCurrent("media.loadFailed") ? null : reason,
        );
      }
      if (thumbWidthParam) {
        // An older server answers 400 for an unknown width; keep the bubble
        // usable with the default 512 px thumbnail instead of showing an error.
        try {
          const uri = await fetchMediaObjectUrl(media.id, baseOptions);
          if (!active) {
            URL.revokeObjectURL(uri);
            return;
          }
          objectUrl = uri;
          setThumbUri(uri);
          setImageState("loaded");
          return;
        } catch {
          if (!active) return;
        }
      }
      if (thumbMode && mayFallBackToFull) {
        // Do not silently fetch the full original for a list preview; the
        // retry card lets the person choose to escalate.
        setThumbFailed(true);
        setImageState("error");
      } else {
        setImageState("error");
      }
    };
    void load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    imageRetry,
    inlineAllowed,
    thumbWidthParam,
    media,
    message.deleted,
    mayFallBackToFull,
    previewState,
    revealArchived,
    thumbMode,
    thumbSource,
  ]);

  // Background full-resolution photo prefetch: show the thumbnail immediately,
  // stream the original into the cache with bounded concurrency, paint its
  // progress on the bubble, and use the cached file for the viewer. View-once,
  // deleted, non-image and explicit `never` policy items keep their own flows.
  const fullPhotoWanted =
    Boolean(media) &&
    ordinaryPhoto &&
    canPreview &&
    !localImageFailed &&
    fullImageUri === null &&
    shouldAutoDownloadChatPhotoMedia({
      policy: autoDownloadPolicy,
      network,
      kind: media?.kind,
      viewOnce,
      deleted: Boolean(message.deleted),
      visible,
      alreadyDownloaded: fullImageUri !== null,
    });

  useEffect(() => {
    if (!fullPhotoWanted) return;
    const targetMedia = mediaRef.current;
    if (!targetMedia) return;
    const controller = new AbortController();
    let alive = true;
    photoProgressKeyRef.current = null;
    setPhotoDownloading(true);
    setPhotoDownloadProgress(null);
    void enqueueChatPhotoDownload(
      () =>
        downloadMedia(targetMedia, {
          reveal: revealArchived,
          onProgress: (fraction) => {
            if (!alive) return;
            const key = progressEmissionKey(fraction);
            if (key === photoProgressKeyRef.current) return;
            photoProgressKeyRef.current = key;
            const view = mapDownloadProgress(fraction);
            setPhotoDownloadProgress(view.indeterminate ? null : view.value);
          },
        }),
      controller.signal,
    )
      .then((uri) => {
        if (!alive) return;
        setFullImageUri(uri);
        setPhotoDownloading(false);
        setPhotoDownloadProgress(null);
        void saveIncomingMediaToDevice({
          message: messageRef.current,
          media: mediaRef.current ?? targetMedia,
          uri,
          enabled: saveToDeviceRef.current,
        });
      })
      .catch(() => {
        if (!alive) return;
        setPhotoDownloading(false);
        setPhotoDownloadProgress(null);
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [
    fullPhotoWanted,
    imageRetry,
    localImageFailed,
    media?.id,
    revealArchived,
  ]);

  // A native image only reports that it failed; ask the server for the reason.
  const failedMediaId =
    Platform.OS !== "web" &&
    imageState === "error" &&
    media &&
    !placeholderMedia
      ? media.id
      : undefined;
  useEffect(() => {
    if (!failedMediaId) return;
    let current = true;
    void explainMediaFailure(failedMediaId, {
      thumbnail: thumbMode,
      reveal: revealArchived,
    }).then((reason) => {
      if (current) setImageReason(reason);
    });
    return () => {
      current = false;
    };
  }, [failedMediaId, revealArchived, thumbMode]);

  if (!media) return null;
  const label = t(mediaKindKey(media.kind));
  if (placeholderMedia) {
    // A notification seed from an older server has no real media id: show a
    // quiet loading card and never request a fake `/media/<id>` file. The head
    // refresh heals it to the canonical row with the real media ref.
    return (
      <View
        style={[
          styles.file,
          styles.boundedFile,
          {
            width: placeholderBox.width,
            height: placeholderBox.height,
            minHeight: 0,
          },
        ]}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t("media.notificationPlaceholder")}
      >
        <View style={styles.fileIcon}>
          <ActivityIndicator size="small" color={colors.muted} />
        </View>
        <View style={styles.fileBody}>
          <AppText variant="body" numberOfLines={1} color={colors.text}>
            {label}
          </AppText>
          <AppText variant="micro" numberOfLines={2}>
            {t("media.notificationPlaceholder")}
          </AppText>
        </View>
      </View>
    );
  }

  // The active queue entry drives the modal's header, actions and surface.
  const activeMessage = activeItem?.message ?? message;
  const activeMedia = activeMessage.media ?? media;
  const activeIsOriginal = activeItem?.key === ownKey;
  const activeOpened = activeIsOriginal ? opened : false;
  const activeViewOnce = Boolean(
    activeMessage.view_once || activeMedia.view_once,
  );
  const activeAlreadyViewed = Boolean(
    activeMessage.viewed_at || activeMedia.viewed_at,
  );
  const activeRevealed =
    activeMessage.deleted && Boolean(activeMessage.text || activeMessage.media);
  const activeRevealArchived = needsReveal({
    viewOnce: activeViewOnce,
    viewed: activeAlreadyViewed,
    opened: activeOpened,
    revealed: activeRevealed,
    keepViewOnce,
  });
  const activeLabel = t(mediaKindKey(activeMedia.kind));
  const activeKindLower = activeLabel.toLowerCase();
  const activeSenderLabel = activeItem?.senderLabel ?? senderLabel;
  const fileCard = mediaFileCardCopy(media, label);

  // Save and Share are gated by the same rule: nothing is exportable before a
  // view-once view is spent, and nothing after it unless the archived copy is
  // kept. `hasMedia` is true because of the guard above.
  const exportInput = {
    hasMedia: true,
    kind: activeMedia.kind,
    viewOnce: activeViewOnce,
    viewed: activeAlreadyViewed,
    opened: activeOpened,
    revealed: activeRevealed,
    deleted: activeMessage.deleted,
    keepViewOnce,
  };
  const saveAllowed = canSave(exportInput);
  const shareAllowed = canShare(exportInput);

  /** Asset widths and the media download progress view used by the bubble chrome. */
  const downloadProgressView = mapDownloadProgress(downloadProgress);

  /** Loading and error paint the bubble, never a raised grey box. */
  const bubbleFill =
    message.direction === "outgoing"
      ? bubbleTokens.outgoingColor
      : bubbleTokens.incomingColor;

  function requestForOpen(): { reveal: boolean; open: boolean } {
    if (waitingToOpen) return { reveal: false, open: true };
    return { reveal: revealArchived, open: false };
  }

  /** The bytes were served, so the one view is spent. */
  function recordView() {
    if (!viewOnce || alreadyViewed || recordedView.current) return;
    recordedView.current = true;
    setOpened(true);
    void onViewed(message);
  }

  function openImage() {
    setError(null);
    setViewerRequest(requestForOpen());
    setActiveKey(ownKey);
    setFullOpen(true);
  }

  async function openFile() {
    if (downloading) return;
    const proceed = async () => {
      setDownloading(true);
      setError(null);
      setRetryAction(null);
      setVideoHint(null);
      bubbleProgressKeyRef.current = null;
      setDownloadProgress(0);
      releaseAllOneShot();
      let oneShotUri: string | null = null;
      try {
        const request = requestForOpen();
        const uri = await downloadMedia(media!, {
          ...request,
          onProgress: applyBubbleProgress,
        });
        if (!mountedRef.current) {
          if (request.open) void discardMediaDownload(uri);
          return;
        }
        // An opt-in background copy must not block opening the media.
        void saveIncomingMediaToDevice({
          message,
          media: media!,
          uri,
          enabled: saveToDevice,
        });
        if (request.open) {
          oneShotUris.current.add(uri);
          oneShotUri = uri;
        }
        recordView();
        if (media!.kind === "video" && inlineVideoAvailable) {
          // The bytes are local and this build has a player: open the same
          // full-screen viewer the photos use, now playing the video.
          setVideoUri(uri);
          setActiveKey(ownKey);
          setFullOpen(true);
          return;
        }
        if (media!.kind === "video") {
          // The bytes are local now, so the only honest next step is a player.
          // Android opens the system video player on the cached file; the web
          // opens the blob in a tab. A build with neither says so rather than
          // leaving a poster that looks playable but does nothing.
          const target = await playMediaFile(uri, {
            mimeType: media!.mime_type,
            dialogTitle: t("media.playVideo"),
          });
          if (target === "sheet") {
            setVideoHint(t("media.noVideoPlayerShare"));
          }
        } else {
          await shareFile(uri, {
            dialogTitle: t("media.shareKind", { kind: label.toLowerCase() }),
            mimeType: media!.mime_type,
          });
        }
      } catch (cause) {
        if (oneShotUri) releaseOneShot(oneShotUri);
        const rawReason =
          cause instanceof Error
            ? cause.message
            : typeof cause === "string"
              ? cause
              : "";
        if (viewOnce && /already been opened|already viewed/i.test(rawReason)) {
          setOpened(true);
          setError(t("media.alreadyViewed"));
        } else {
          setError(mediaErrorMessage(cause, media!.kind));
          setRetryAction("file");
        }
      } finally {
        setDownloading(false);
        setDownloadProgress(null);
      }
    };

    if (message.view_once && waitingToOpen) {
      dialog.show({
        title: t("media.openOnceTitle"),
        message: t("media.openOnceBody"),
        actions: [
          { label: t("common.cancel"), cancel: true },
          { label: t("media.open"), onPress: () => void proceed() },
        ],
      });
      return;
    }
    await proceed();
  }

  function openPoster() {
    if (instagramPostUrl) {
      setError(null);
      setInstagramViewerOpen(true);
      return;
    }
    if (posterIsVideo) {
      // Already downloaded once: reopen the viewer without touching the disk.
      if (videoUri) {
        setError(null);
        setActiveKey(ownKey);
        setFullOpen(true);
        return;
      }
      void openFile();
      return;
    }
    openImage();
  }

  /** The system-player path is kept reachable from the inline player. */
  async function openVideoExternally(
    targetMedia: NonNullable<BetaMessage["media"]>,
    uri: string,
  ) {
    setError(null);
    setRetryAction(null);
    setVideoHint(null);
    try {
      const target = await playMediaFile(uri, {
        mimeType: targetMedia.mime_type,
        dialogTitle: t("media.playVideo"),
      });
      if (target === "sheet") {
        setVideoHint(t("media.noVideoPlayerShare"));
      }
    } catch (cause) {
      setError(mediaErrorMessage(cause, "video"));
    }
  }

  function retryImage() {
    setError(null);
    setImageReason(null);
    setManualLoad(true);
    const escalate = thumbFailed && mayFallBackToFull;
    if (escalate) setPreferFull(true);
    setImageState(escalate || preferFull ? "loading-full" : "loading");
    setImageRetry((count) => count + 1);
  }

  /**
   * Fetch an ordinary voice note for inline playback and hand back its local
   * URI. Never `open`s it, so a view-once clip keeps the confirmed `openFile`
   * path; this is only wired when the message is not view-once.
   */
  async function prepareAudio(): Promise<string | null> {
    if (downloading) return null;
    setDownloading(true);
    setError(null);
    bubbleProgressKeyRef.current = null;
    setRetryAction(null);
    setDownloadProgress(0);
    try {
      return await downloadMedia(media!, {
        reveal: revealArchived,
        onProgress: applyBubbleProgress,
      });
    } catch (cause) {
      setError(mediaErrorMessage(cause, "voice"));
      setRetryAction("audio");
      return null;
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  }

  /**
   * Save or share the photo at full size.
   *
   * The bytes come from the same route the viewer uses — with `reveal=1` when
   * the archived copy is the only copy — but never with `open=1`: exporting
   * must not spend a second view-once view.
   */
  async function exportPhoto(action: "save" | "share") {
    const lock = exportLockRef.current;
    if (!lock || !lock.tryAcquire()) return;
    const targetMedia = activeMedia;
    const targetMessage = activeMessage;
    const exportInputForTap = {
      hasMedia: true,
      kind: targetMedia.kind,
      viewOnce: activeViewOnce,
      viewed: activeAlreadyViewed,
      opened: activeOpened,
      revealed: activeRevealed,
      deleted: targetMessage.deleted,
      keepViewOnce,
    };
    const allowed =
      action === "save"
        ? canSave(exportInputForTap)
        : canShare(exportInputForTap);
    if (!allowed) {
      lock.release();
      return;
    }
    // Freeze the reveal decision for this export: an opened view-once item
    // stays on `reveal=1` even if `viewed_at` has not arrived over the socket
    // yet, avoiding a 410 window mid-download.
    const reveal = exportReveal(exportInputForTap);
    const kind = activeKindLower;
    setExportError(null);
    setExportDenied(false);
    setExportFailed(null);
    setNotice(null);
    setExporting({ action, progress: 0 });
    try {
      const uri = await downloadMedia(targetMedia, {
        reveal,
        onProgress: (fraction) =>
          setExporting((current) =>
            current ? { ...current, progress: fraction } : current,
          ),
      });
      if (action === "save") {
        const outcome = await savePhotoFile(uri, {
          dialogTitle: t("media.saveKind", { kind }),
          mimeType: targetMedia.mime_type,
          key: autoSaveMediaKey(targetMessage, targetMedia),
        });
        if (outcome === "gallery") setNotice(t("media.savedToPhotos"));
        else if (outcome === "opened")
          setNotice(t("media.openedInNewTab", { kind }));
        else if (outcome === "sheet")
          setNotice(t("media.saveSheetFallback"));
        else if (outcome === "denied") {
          setExportError(t("experimental.actions.savePermissionDenied"));
          setExportDenied(true);
        }
      } else {
        await shareFile(uri, {
          dialogTitle: t("media.shareKind", { kind }),
          mimeType: targetMedia.mime_type,
        });
      }
    } catch (cause) {
      const fallback =
        action === "save"
          ? t("media.saveKindFailed", { kind })
          : t("media.shareKindFailed", { kind });
      setExportError(
        cause === null || cause === undefined || cause === ""
          ? fallback
          : mediaErrorMessage(cause, activeMedia.kind),
      );
      setExportFailed(action);
    } finally {
      setExporting(null);
      lock.release();
    }
  }

  const slideIndices: number[] = [];
  for (
    let index = Math.max(0, activeIndex - 1);
    index <= Math.min(items.length - 1, activeIndex + 1);
    index += 1
  ) {
    slideIndices.push(index);
  }

  return (
    <>
      {consumed ? (
        <View style={styles.once}>
          <Icon name="eye" size={18} color={colors.muted} />
          <AppText variant="body" color={colors.muted} style={styles.onceTitle}>
            {t("media.alreadyViewed")}
          </AppText>
          <AppText variant="micro">{t("media.notKept")}</AppText>
        </View>
      ) : waitingToOpen ? (
        <Pressable
          onPress={() => {
            if (thumbSource && !posterIsVideo) openImage();
            else void openFile();
          }}
          onLongPress={onLongPress}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityLabel={t("media.viewOnceLabel", {
            kind: label.toLowerCase(),
          })}
          style={({ pressed }) => [
            styles.once,
            pressed ? { opacity: 0.8 } : null,
          ]}
        >
          <Icon name="eye" size={18} color={colors.text} />
          <AppText variant="body" color={colors.text} style={styles.onceTitle}>
            {t("media.tapToViewOnce")}
          </AppText>
        </Pressable>
      ) : thumbSource && canPreview ? (
        !inlineAllowed ? (
          <Pressable
            onPress={openPoster}
            onLongPress={onLongPress}
            delayLongPress={350}
            accessibilityRole="button"
            accessibilityLabel={`${t("media.posterLabel", {
              label,
              sender: senderLabel,
              size: formatBytes(media.size_bytes),
            })}`}
            accessibilityHint={
              posterIsVideo
                ? inlineVideoAvailable
                  ? t("media.hint.downloadOpenFullscreenVideo")
                  : Platform.OS === "android"
                    ? t("media.hint.downloadPlayVideo")
                    : t("media.hint.downloadOpenVideo")
                : t("media.hint.openPhoto")
            }
            style={({ pressed }) => [
              styles.image,
              styles.mediaDeferred,
              { width: boxWidth, height: boxHeight, backgroundColor: bubbleFill },
              pressed ? { opacity: 0.85 } : null,
            ]}
          >
            <Icon name={kindIcon(media.kind)} size={26} color={colors.muted} />
            <AppText variant="micro" color={colors.muted}>
              {t("media.open")}
            </AppText>
          </Pressable>
        ) : imageState === "error" ? (
          isSticker ? (
            // A sticker that cannot load is not worth a photo-sized frame: it
            // gets the same compact retry card as any other unreadable file.
            <Pressable
              onPress={retryImage}
              onLongPress={onLongPress}
              delayLongPress={350}
              accessibilityRole="button"
              accessibilityLabel={t("media.stickerLoadFailedRetry")}
              style={({ pressed }) => [
                styles.stickerUnavailable,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon name="sticker" size={18} color={colors.muted} />
              <View style={styles.stickerUnavailableBody}>
                <AppText variant="body" color={colors.text} numberOfLines={1}>
                  {t("media.stickerLoadFailed")}
                </AppText>
                {imageReason ? (
                  <AppText variant="micro">{imageReason}</AppText>
                ) : null}
                <AppText variant="micro">{t("media.tapToRetry")}</AppText>
              </View>
            </Pressable>
          ) : (
            // Not a photo-sized hole: the same compact retry card a sticker
            // gets, so a broken thumbnail reads as a failed file.
            <Pressable
              onPress={retryImage}
              onLongPress={onLongPress}
              delayLongPress={350}
              accessibilityRole="button"
              accessibilityLabel={t("media.kindLoadFailedRetry", { label })}
              style={({ pressed }) => [
                styles.mediaUnavailable,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon name={kindIcon(media.kind)} size={18} color={colors.muted} />
              <View style={styles.stickerUnavailableBody}>
                <AppText variant="body" color={colors.text} numberOfLines={1}>
                  {t("media.kindLoadFailed", { label })}
                </AppText>
                {imageReason ? (
                  <AppText variant="micro">{imageReason}</AppText>
                ) : null}
                <AppText variant="micro">{t("media.tapToRetry")}</AppText>
              </View>
            </Pressable>
          )
        ) : (
          <Pressable
            onPress={openPoster}
            onLongPress={onLongPress}
            delayLongPress={350}
            accessibilityRole="button"
            accessibilityLabel={`${t("media.posterLabel", {
              label,
              sender: senderLabel,
              size: formatBytes(media.size_bytes),
            })}.${
              message.viewed_at ? ` ${t("media.viewedAriaSuffix")}` : ""
            }`}
            accessibilityHint={
              posterIsVideo
                ? inlineVideoAvailable
                  ? t("media.hint.downloadOpenFullscreenVideo")
                  : Platform.OS === "android"
                    ? t("media.hint.downloadPlayVideo")
                    : t("media.hint.downloadOpenVideo")
                : t("media.hint.openPhoto")
            }
            style={({ pressed }) => [pressed ? { opacity: 0.9 } : null]}
          >
            <Image
              key={`${media.id}:${localImageSource ? "local" : thumbMode ? "thumb" : "full"}:${imageRetry}:${thumbWidthParam ?? 0}`}
              source={
                Platform.OS === "web"
                  ? (localImageSource ??
                    (thumbUri ? { uri: thumbUri } : undefined))
                  : nativeThumbSource
              }
              style={[
                styles.image,
                { width: boxWidth, height: boxHeight, backgroundColor: bubbleFill },
                isSticker ? styles.stickerImage : null,
              ]}
              contentFit={isSticker ? "contain" : "cover"}
              transition={120}
              recyclingKey={`${media.id}:${localImageSource ? "local" : thumbMode ? "thumb" : "full"}:${thumbWidthParam ?? 0}`}
              cachePolicy={viewOnce || imageRetry > 0 ? "memory" : "memory-disk"}
              priority={visible ? "normal" : "low"}
              onLoadStart={() =>
                setImageState(thumbMode && !localImageSource ? "loading" : "loading-full")
              }
              onLoad={() => setImageState("loaded")}
              onError={() => {
                if (localImageSource) {
                  // The cached file could not decode (rare); fall back to the
                  // server thumbnail rather than leaving a broken bubble.
                  setLocalImageFailed(true);
                  setFullImageUri(null);
                  setImageState("loading");
                  return;
                }
                if (thumbMode && thumbWidthParam) {
                  // Responsive width unavailable (old server or missing
                  // variant): retry once with the standard 512 px thumbnail.
                  setLargeThumbFailed(true);
                  return;
                }
                if (thumbMode && mayFallBackToFull) {
                  // Do not silently fetch the full original in the list; the
                  // retry card lets a tap escalate instead.
                  setThumbFailed(true);
                  setImageState("error");
                  return;
                }
                setImageState("error");
              }}
              accessibilityIgnoresInvertColors
            />
            {imageState !== "loaded" && !localImageSource ? (
              <MediaLoading kind={media.kind} />
            ) : null}
            {photoDownloading && !posterIsVideo ? (
              <MediaDownloadProgress
                fraction={photoDownloadProgress}
                label={t("media.downloadingKind", {
                  kind: label.toLowerCase(),
                })}
              />
            ) : null}
            {posterIsVideo && downloading ? (
              <View style={styles.videoProgress} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.text} />
                <AppText variant="micro" color={colors.text}>
                  {!downloadProgressView.indeterminate
                    ? t("media.loadingVideoProgress", {
                        progress: downloadProgressView.percent,
                      })
                    : t("media.loadingVideo")}
                </AppText>
                <View style={styles.videoProgressBar}>
                  <ProgressBar
                    value={downloadProgressView.value}
                    height={3}
                    live={downloadProgressView.indeterminate}
                    label={t("media.loadingTheVideo")}
                  />
                </View>
              </View>
            ) : null}
            {posterIsVideo ? (
              <>
                <View style={styles.playBadge}>
                  <Icon name="play" size={20} color={colors.ground} />
                </View>
                <View style={styles.durationPill}>
                  <AppText variant="micro" color={colors.text}>
                    {media.duration_ms
                      ? formatDuration(media.duration_ms)
                      : t("media.kind.video")}
                  </AppText>
                </View>
              </>
            ) : null}
            {message.view_once ? (
              <View style={styles.oncePill}>
                <Icon name="eye" size={12} color={colors.text} />
              </View>
            ) : null}
          </Pressable>
        )
      ) : media.kind === "audio" ? (
        <VoiceNote
          message={message}
          downloading={downloading}
          onOpen={() => void openFile()}
          onLongPress={onLongPress}
          // Inline playback needs the authenticated bytes on disk first. A
          // view-once clip keeps the existing open flow: playing it inline
          // would spend the one view behind the confirmation.
          onPrepare={message.view_once ? undefined : prepareAudio}
          retrySignal={audioRetry}
          senderLabel={senderLabel}
        />
      ) : (
        <Pressable
          onPress={() => void openFile()}
          onLongPress={onLongPress}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityLabel={t("media.attachmentLabel", {
            label,
            name: media.file_name ?? t("media.fileFallback"),
            size:
              Number.isFinite(media.size_bytes) && media.size_bytes > 0
                ? formatBytes(media.size_bytes)
                : "",
          })}
          accessibilityHint={
            media.kind === "video"
              ? t("media.hint.downloadPlayVideo")
              : t("media.hint.downloadOpenFile")
          }
          style={({ pressed }) => [
            styles.file,
            styles.boundedFile,
            { width: placeholderBox.width },
            pressed ? { opacity: 0.75 } : null,
          ]}
        >
          <View style={styles.fileIcon}>
            <Icon name={kindIcon(media.kind)} size={20} color={colors.text} />
          </View>
          <View style={styles.fileBody}>
            <AppText variant="body" numberOfLines={1} color={colors.text}>
              {fileCard.title}
            </AppText>
            {fileCard.subtitle ? (
              <AppText variant="micro" numberOfLines={2}>
                {fileCard.subtitle}
              </AppText>
            ) : null}
          </View>
          {downloading ? (
            <ActivityIndicator size="small" color={colors.muted} />
          ) : (
            // A video without a poster is still a clip: offer play, not a
            // generic download glyph on an empty frame.
            <Icon
              name={media.kind === "video" ? "play" : "download"}
              size={18}
              color={colors.muted}
            />
          )}
          {downloading ? (
            <View style={styles.fileProgress}>
              <ProgressBar
                value={downloadProgressView.value}
                height={3}
                live={downloadProgressView.indeterminate}
                label={t("media.downloadingAttachment")}
              />
            </View>
          ) : null}
        </Pressable>
      )}

      {downloading && !downloadProgress ? <SlowFileNote /> : null}

      {error ? (
        <AppText variant="micro" color={colors.danger}>
          {error}
        </AppText>
      ) : null}
      {error && retryAction ? (
        <TextButton
          onPress={() => {
            if (retryAction === "audio") setAudioRetry((count) => count + 1);
            else void openFile();
          }}
          color={colors.text}
        >
          {t("common.tryAgain")}
        </TextButton>
      ) : null}

      {posterIsVideo && videoHint ? (
        <AppText variant="micro" color={colors.muted}>
          {videoHint}
        </AppText>
      ) : null}

      {ephemeralLabel(message) ? (
        <AppText variant="micro" color={colors.accent}>
          {ephemeralLabel(message)}
        </AppText>
      ) : null}

      {viewerSurfaceFor(media.kind, videoUri) ? (
        <Modal
          visible={viewerMounted}
          transparent
          animationType="none"
          onRequestClose={closeViewer}
          statusBarTranslucent
          presentationStyle="overFullScreen"
        >
          {/*
            A modal is its own native view hierarchy; the app root's gesture
            handler does not reach inside it, so the pinch would never fire.
          */}
          <GestureHandlerRootView style={styles.modalRoot}>
            <Animated.View style={[styles.modalRoot, viewerStyle]}>
              <Animated.View
                style={[styles.modalBackdrop, viewerBackdropStyle]}
                pointerEvents="none"
              />
              <View style={styles.modal}>
                <Animated.View style={[styles.viewerContent, viewerContentStyle]}>
                  <Animated.View style={[styles.modalImageWrap, dismissPhotoStyle]}>
                    <Animated.View style={[styles.viewerStrip, viewerStripStyle]}>
                      {slideIndices.map((index) => {
                        const slide = items[index];
                        if (!slide) return null;
                        const isCurrent = index === activeIndex;
                        const offset = index - activeIndex;
                        return (
                          <View
                            key={slide.key}
                            style={[
                              styles.viewerSlide,
                              {
                                left: offset * screenWidth,
                                width: screenWidth,
                              },
                            ]}
                          >
                            <ViewerMediaSurface
                              item={slide}
                              isOriginal={slide.key === ownKey}
                              isCurrent={isCurrent}
                              active={fullOpen && isCurrent}
                              opened={slide.key === ownKey ? opened : false}
                              initialRequest={
                                slide.key === ownKey ? viewerRequest : null
                              }
                              initialVideoUri={
                                slide.key === ownKey ? videoUri : null
                              }
                              initialPosterUri={
                                slide.key === ownKey && Platform.OS === "web"
                                  ? thumbUri
                                  : null
                              }
                              initialImageUri={
                                slide.key === ownKey ? fullImageUri : null
                              }
                              chromeVisible={chromeVisible}
                              pinchZoomPref={device.pinchZoom}
                              controlsBottom={insets.bottom + 72}
                              dismissY={dismissY}
                              dismissProgress={dismissProgress}
                              pointers={pointers}
                              swipeX={swipeX}
                              swipeEnabled={
                                items.length > 1 && !exporting
                              }
                              swipeHasPrevious={activeIndex > 0}
                              swipeHasNext={activeIndex < items.length - 1}
                              onSwipe={handleSwipe}
                              onToggleChrome={toggleChrome}
                              onPlayingChange={
                                isCurrent ? setVideoPlaying : undefined
                              }
                              onDismiss={closeViewer}
                              onPinchEnd={handlePinchEnd}
                              onZoomChange={(next) => setChrome(!next)}
                              onPhotoLoad={
                                slide.key === ownKey ? recordView : undefined
                              }
                              onOpenExternal={(target, uri) =>
                                void openVideoExternally(target, uri)
                              }
                            />
                          </View>
                        );
                      })}
                    </Animated.View>
                  </Animated.View>

                <Animated.View
                  style={[styles.modalBar, chromeFadeStyle]}
                  pointerEvents={chromeVisible ? "auto" : "none"}
                  accessibilityElementsHidden={!chromeVisible}
                  importantForAccessibility={
                    chromeVisible ? "auto" : "no-hide-descendants"
                  }
                >
                  <View style={styles.modalTitle}>
                    <AppText variant="body" color={colors.text}>
                      {activeLabel}
                    </AppText>
                    <AppText variant="micro" numberOfLines={1}>
                      {activeSenderLabel} ·{" "}
                      {formatFullTimestamp(activeMessage.timestamp)}
                    </AppText>
                  </View>
                  <IconButton
                    icon="close"
                    label={t("media.closeKind", { kind: activeKindLower })}
                    color={colors.text}
                    onPress={closeViewer}
                  />
                </Animated.View>

                <Animated.View
                  style={[
                    styles.actionBar,
                    { paddingBottom: 12 + insets.bottom },
                    chromeFadeStyle,
                  ]}
                  pointerEvents={chromeVisible ? "auto" : "none"}
                  accessibilityElementsHidden={!chromeVisible}
                  importantForAccessibility={
                    chromeVisible ? "auto" : "no-hide-descendants"
                  }
                >
                  {exportError ? (
                    <AppText variant="micro" color={colors.danger}>
                      {exportError}
                    </AppText>
                  ) : null}
                  {exportDenied ? (
                    <TextButton
                      onPress={() => void openGallerySettings()}
                      color={colors.accent}
                      accessibilityLabel={t("media.picker.openSettings")}
                    >
                      {t("media.picker.openSettings")}
                    </TextButton>
                  ) : null}
                  {exportError && exportFailed ? (
                    <TextButton
                      onPress={() => void exportPhoto(exportFailed)}
                      color={colors.text}
                    >
                      {t("common.tryAgain")}
                    </TextButton>
                  ) : null}

                  {exporting ? (
                    <View style={styles.exportProgress}>
                      <AppText variant="micro" color={colors.text}>
                        {exporting.action === "save"
                          ? t("media.saving")
                          : t("media.preparing")}{" "}
                        {activeKindLower} ·{" "}
                        {Math.round(exporting.progress * 100)}%
                      </AppText>
                      <ProgressBar
                        value={exporting.progress}
                        height={3}
                        live={exporting.progress === 0}
                        label={t("media.downloadingKind", {
                          kind: activeKindLower,
                        })}
                      />
                      {exporting.progress === 0 ? (
                        <SlowFileNote color={colors.text} />
                      ) : null}
                    </View>
                  ) : null}

                  {notice ? (
                    <AppText variant="micro" color={colors.accent}>
                      {notice}
                    </AppText>
                  ) : null}

                  <View style={styles.actionRow}>
                    {saveAllowed ? (
                      <PhotoAction
                        icon="download"
                        label={t("media.saveKind", { kind: activeKindLower })}
                        text={t("media.save")}
                        hint={t("media.saveHint", { kind: activeKindLower })}
                        busy={exporting?.action === "save"}
                        disabled={Boolean(exporting)}
                        onPress={() => void exportPhoto("save")}
                      />
                    ) : null}
                    {shareAllowed ? (
                      <PhotoAction
                        icon="share"
                        label={t("media.shareKind", { kind: activeKindLower })}
                        text={t("media.share")}
                        hint={t("media.shareHint")}
                        busy={exporting?.action === "share"}
                        disabled={Boolean(exporting)}
                        onPress={() => void exportPhoto("share")}
                      />
                    ) : null}
                    <View style={styles.actionMeta}>
                      <AppText variant="micro" numberOfLines={1}>
                        {formatBytes(activeMedia.size_bytes)}
                        {activeMedia.width && activeMedia.height
                          ? ` · ${activeMedia.width} × ${activeMedia.height}`
                          : ""}
                      </AppText>
                      {activePosterIsVideo ? (
                        <AppText variant="micro" numberOfLines={1}>
                          {t("media.tapVideoForControls")}
                        </AppText>
                      ) : (
                        <AppText variant="micro" numberOfLines={1}>
                          {device.pinchZoom
                            ? t("media.pinchOrDoubleTapZoom")
                            : t("media.doubleTapToZoom")}
                        </AppText>
                      )}
                      {showsKeptViewOnceCopy({
                        viewOnce: activeViewOnce,
                        viewed: activeAlreadyViewed,
                        opened: activeOpened,
                        revealed: activeRevealed,
                        keepViewOnce,
                      }) ? (
                        <AppText variant="micro" numberOfLines={1}>
                          {t("composer.viewOnceKept")}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                </Animated.View>
              </Animated.View>
              </View>
            </Animated.View>
          </GestureHandlerRootView>
        </Modal>
      ) : null}
      {instagramViewerOpen && instagramPostUrl ? (
        <InstagramPostViewer
          visible
          url={instagramPostUrl}
          onClose={() => setInstagramViewerOpen(false)}
        />
      ) : null}
    </>
  );
}, mediaViewPropsEqual);

const styles = StyleSheet.create({
  once: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    minHeight: 48,
  },
  onceTitle: { fontFamily: fonts.uiMedium },
  image: {
    borderRadius: 14,
  },
  mediaDeferred: {
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  // A sticker keeps its own transparency and corners, like WhatsApp.
  stickerImage: { borderRadius: 0, backgroundColor: "transparent" },
  loading: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  // A broken photo is a file that failed, not a photo-shaped grey box.
  mediaUnavailable: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    alignSelf: "flex-start",
    backgroundColor: bubbleTokens.chipColor,
  },
  playBadge: {
    position: "absolute",
    left: 10,
    top: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.tintSolid,
    alignItems: "center",
    justifyContent: "center",
  },
  // A clip is fetched before it can play; say so over the poster instead of
  // leaving a tap that looks ignored for the length of the download.
  videoProgress: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  videoProgressBar: { width: "76%", maxWidth: 180 },
  // Slim live download bar pinned to the bottom of a photo bubble.
  mediaProgress: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingTop: 18,
    paddingBottom: 9,
    gap: 5,
    backgroundColor: "rgba(0,0,0,0.38)",
  },
  viewerProgressBar: { width: 160, maxWidth: "60%" },
  durationPill: {
    position: "absolute",
    right: 8,
    bottom: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: colors.scrim,
  },
  oncePill: {
    position: "absolute",
    left: 8,
    bottom: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
  },
  // The unopened view-once preview: a blurred frame with one obvious action.
  blurOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(0,0,0,0.18)",
  },
  blurBadge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.tintSolid,
    alignItems: "center",
    justifyContent: "center",
  },
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.raised,
    borderRadius: 12,
    padding: 8,
    minHeight: 56,
    overflow: "hidden",
  },
  boundedFile: {
    alignSelf: "flex-start",
    flexShrink: 0,
  },
  fileIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tintSoft,
    flexShrink: 0,
  },
  fileBody: { flex: 1, minWidth: 0, gap: 1 },
  // A sticker that failed to load gets a compact card, not a photo-shaped hole.
  stickerUnavailable: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.raised,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    alignSelf: "flex-start",
  },
  stickerUnavailableBody: { gap: 1 },
  fileProgress: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  modal: { flex: 1, paddingTop: 44 },
  modalBackdrop: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: colors.sunk,
  },
  modalRoot: { flex: 1 },
  viewerContent: { flex: 1 },
  // The bars float over the photo so hiding the chrome really does leave the
  // whole frame to the picture.
  modalBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 12,
    backgroundColor: colors.scrim,
  },
  modalTitle: { flex: 1, gap: 2 },
  modalImageWrap: {
    flex: 1,
    alignItems: "stretch",
    justifyContent: "center",
  },
  viewerStrip: {
    flex: 1,
    alignSelf: "stretch",
  },
  viewerSlide: {
    position: "absolute",
    top: 0,
    bottom: 0,
  },
  viewerSurface: {
    flex: 1,
    alignSelf: "stretch",
  },
  viewerPoster: {
    width: "100%",
    height: "100%",
  },
  viewerLoading: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  viewerError: {
    position: "absolute",
    left: 24,
    right: 24,
    bottom: 120,
    alignItems: "center",
    gap: 4,
  },
  viewerErrorText: { textAlign: "center" },
  actionBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
    backgroundColor: colors.scrim,
  },
  actionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionMeta: { flex: 1, minWidth: 0, alignItems: "flex-end", gap: 2 },
  exportProgress: { gap: 6 },
});
