//Co-created by ai DeepSeek V4.1 Flash 1017
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import * as Sharing from "expo-sharing";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { BetaMessage } from "@/lib/types";
import { ephemeralLabel } from "@/lib/beta";
import { afterGesture, closeAction, closeDecision } from "@/lib/close-guard";
import {
  downloadMedia,
  fetchMediaObjectUrl,
  imageSource,
  playMediaFile,
  savePhotoFile,
  shareFile,
} from "@/lib/media";
import { canSave, canShare } from "@/lib/media-actions";
import { mediaPreview, needsReveal, previewThumbnailAvailable } from "@/lib/media-preview";
import {
  viewerChromeShouldAutoHide,
  viewerPinchEnabled,
  viewerSurfaceFor,
} from "@/lib/media-viewer";
import {
  formatBytes,
  formatDuration,
  formatFullTimestamp,
  mediaKindLabel,
} from "@/lib/format";
import { fitMediaBox, mediaBoxWidth } from "@/lib/bubble-meta";
import { videoFitRatio } from "@/lib/video-playback";
import { bubbleTokens, colors, fonts, variant } from "@/lib/theme";
import { motion } from "@/lib/motion";
import { useDevicePrefs } from "@/lib/local-prefs";
import { usePreferences } from "@/lib/use-preferences";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { useDialog } from "./ui/dialog";
import { Icon, type IconName } from "./ui/icons";
import { PhotoAction } from "./ui/photo-action";
import { ProgressBar } from "./ui/progress-bar";
import { ZoomableImage } from "./ui/zoomable-image";
import { FullscreenVideo, inlineVideoAvailable } from "./video-player";
import { VoiceNote } from "./voice-note";

/** How long the photo's chrome stays before the picture is left alone. */
const CHROME_VISIBLE_MS = 4000;
/** A save confirmation is an aside, not a dialog. */
const NOTICE_MS = 2600;

function kindIcon(kind: BetaMessage["kind"]): IconName {
  switch (kind) {
    case "video":
      return "video";
    case "audio":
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
}

/**
 * A virtualised list hands one cell a different message. Keying the body by
 * id remounts it in the same render, so the recycled cell never paints the
 * previous message's loaded/loading overlay for a frame.
 */
export function MediaView(props: MediaViewProps) {
  return <MediaViewBody key={props.message.id} {...props} />;
}

function MediaViewBody({
  message,
  senderLabel,
  onViewed,
  width,
  fixedHeight,
  gutter = 0,
}: MediaViewProps) {
  const media = message.media;
  const posterIsVideo = media?.kind === "video";
  const { width: screenWidth } = useWindowDimensions();
  const dialog = useDialog();
  const [opened, setOpened] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  /** Shown under the poster when the platform had to fall back to a share sheet. */
  const [videoHint, setVideoHint] = useState<string | null>(null);
  const [thumbUri, setThumbUri] = useState<string | null>(null);
  const [fullUri, setFullUri] = useState<string | null>(null);
  /** The downloaded clip, once the full-screen viewer can play it. */
  const [videoUri, setVideoUri] = useState<string | null>(null);
  /** Whether the full-screen video is playing (paused clips keep chrome up). */
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [preferFull, setPreferFull] = useState(false);
  const [imageState, setImageState] = useState<
    "loading" | "loading-full" | "loaded" | "error"
  >("loading");
  const [imageRetry, setImageRetry] = useState(0);
  const reduced = useReducedMotion();
  const [viewerMounted, setViewerMounted] = useState(false);
  const viewer = useSharedValue(0);
  /** The photo's own scale: a spring, while the backdrop stays a timing fade. */
  const viewerScale = useSharedValue(0.985);
  /** The one-time view was already reported for this mount. */
  const recordedView = useRef(false);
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
  const [notice, setNotice] = useState<string | null>(null);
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
        isVideo: posterIsVideo,
        videoPlaying,
        screenReader,
      })
    ) {
      return;
    }
    const timer = setTimeout(() => setChrome(false), CHROME_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [chromeVisible, fullOpen, posterIsVideo, screenReader, videoPlaying]);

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
    pendingClose.current = false;
    pendingUnmount.current = false;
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
  }, [dismissProgress, dismissY, fullOpen, pointers, reduced, viewer, viewerScale]);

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
  const blurred = previewState === "blurred";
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
   * This request is the deliberate tap that spends the one view. It stays a
   * commit after the local `viewed_at` patch, because the bytes are fetched
   * once and the server records the view from that same request.
   */
  const commitsView = viewOnce && (opened || !alreadyViewed);
  const waitingToOpen = viewOnce && !alreadyViewed && !opened;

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

  // The server renders a poster frame for videos, so a video reads inline
  // exactly like a photo. A tap downloads the file and opens the same
  // full-screen viewer photos use, now playing the clip.
  const thumbSource =
    media &&
    (media.kind === "image" ||
      media.kind === "sticker" ||
      media.kind === "video");
  const isSticker = media?.kind === "sticker";
  const useThumb =
    Boolean(media?.thumbnail_available) &&
    (previewState === "blurred" || previewState === "normal");
  /** A broken thumbnail falls back to the full file before giving up — but a
   * view-once preview never escalates: only the thumbnail may be requested
   * before the view is spent. */
  const mayFallBackToFull = previewState === "normal" && !viewOnce;
  const thumbMode = useThumb && !preferFull;
  // Stickers get no JPEG thumbnail (that would flatten their transparency),
  // so the webp itself is the preview — but only for ordinary stickers, never
  // for a view-once message that has not been opened.
  const canPreview =
    Boolean(thumbSource) &&
    (useThumb || (isSticker && previewState === "normal"));

  useEffect(() => {
    if (Platform.OS !== "web" || !media || !thumbSource) return;
    if (previewState !== "blurred" && previewState !== "normal") return;
    let active = true;
    let objectUrl: string | null = null;
    void fetchMediaObjectUrl(media.id, {
      thumbnail: thumbMode,
      ...(thumbMode && revealArchived ? { reveal: true } : {}),
      ...(!thumbMode ? { reveal: revealArchived, open: commitsView } : {}),
    })
      .then((uri) => {
        objectUrl = uri;
        if (active) {
          setThumbUri(uri);
          setImageState("loaded");
        }
      })
      .catch(() => {
        if (!active) return;
        if (thumbMode && mayFallBackToFull) {
          // The poster is missing or corrupt; the full photo usually is not.
          setImageState("loading-full");
          setPreferFull(true);
        } else {
          setImageState("error");
        }
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [
    commitsView,
    imageRetry,
    media,
    message.deleted,
    mayFallBackToFull,
    previewState,
    revealArchived,
    thumbMode,
    thumbSource,
  ]);

  useEffect(() => {
    if (!fullOpen || Platform.OS !== "web" || !media || !thumbSource) return;
    if (posterIsVideo) return;
    let active = true;
    let objectUrl: string | null = null;
    void fetchMediaObjectUrl(media.id, {
      reveal: revealArchived,
      open: commitsView,
    })
      .then((uri) => {
        objectUrl = uri;
        if (active) {
          setFullUri(uri);
          // The bytes are here: the one view is spent.
          recordView();
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "The media could not be loaded.");
        }
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [commitsView, fullOpen, media, posterIsVideo, revealArchived, thumbSource]);

  if (!media) return null;
  const label = mediaKindLabel(media.kind);
  const kindLower = label.toLowerCase();

  // Save and Share are gated by the same rule: nothing is exportable before a
  // view-once view is spent, and nothing after it unless the archived copy is
  // kept. `hasMedia` is true because of the guard above.
  const exportInput = {
    hasMedia: true,
    kind: media.kind,
    viewOnce,
    viewed: alreadyViewed,
    opened,
    revealed,
    deleted: message.deleted,
    keepViewOnce,
  };
  const saveAllowed = canSave(exportInput);
  const shareAllowed = canShare(exportInput);

  // Media bleeds to the bubble edge: the bubble leaves a 4 pt inset, the row
  // 12 pt on each side and a group incoming row a 36 pt avatar gutter. The
  // width comes from the mode's own max-width key, so WhatsApp's 79 % column
  // is never overrun (the old fixed 82 % clipped the right edge).
  const photoWidth =
    width ?? mediaBoxWidth(screenWidth, variant["bubble.maxWidthPct"], gutter);
  // A video keeps its own ratio from the metadata; without one it keeps the
  // square box every media gets, and `contentFit="contain"` never distorts it.
  const ratio =
    media.kind === "video"
      ? videoFitRatio(media)
      : media.width && media.height && media.height > 0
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
  const stickerMax = Math.min(148, Math.round(screenWidth * 0.34));
  const stickerRatio =
    media.width && media.height && media.height > 0
      ? media.width / media.height
      : 1;
  const stickerWidth =
    stickerRatio >= 1 ? stickerMax : Math.max(48, Math.round(stickerMax * stickerRatio));
  const stickerHeight =
    stickerRatio <= 1 ? stickerMax : Math.max(48, Math.round(stickerMax / stickerRatio));
  const boxWidth = media.kind === "sticker" ? stickerWidth : photo.width;
  const boxHeight = media.kind === "sticker" ? stickerHeight : photo.height;
  /** Loading and error paint the bubble, never a raised grey box. */
  const bubbleFill =
    message.direction === "outgoing"
      ? bubbleTokens.outgoingColor
      : bubbleTokens.incomingColor;

  function markOpened() {
    // Local only. The viewed receipt is sent once the media request has
    // actually been served: reporting it first would make the server answer
    // 410 to the very fetch that spends the view.
    if (message.view_once && !alreadyViewed && !opened) {
      setOpened(true);
    }
  }

  /** The bytes were served, so the one view is spent. */
  function recordView() {
    if (!viewOnce || alreadyViewed || recordedView.current) return;
    recordedView.current = true;
    void onViewed(message);
  }

  function openImage() {
    markOpened();
    setFullOpen(true);
  }

  async function openFile() {
    if (downloading) return;
    const proceed = async () => {
      setDownloading(true);
      setError(null);
      setVideoHint(null);
      setDownloadProgress(0);
      try {
        markOpened();
        const uri = await downloadMedia(media!, {
          reveal: revealArchived,
          open: commitsView,
          onProgress: setDownloadProgress,
        });
        recordView();
        if (media!.kind === "video" && inlineVideoAvailable) {
          // The bytes are local and this build has a player: open the same
          // full-screen viewer the photos use, now playing the video.
          setVideoUri(uri);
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
            dialogTitle: "Play video",
          });
          if (target === "sheet") {
            setVideoHint(
              "This build has no video player — the file opened in the share sheet.",
            );
          }
        } else if (Platform.OS !== "web" && (await Sharing.isAvailableAsync())) {
          await Sharing.shareAsync(uri, { mimeType: media!.mime_type });
        } else {
          await Linking.openURL(uri);
        }
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "The media could not be opened.",
        );
      } finally {
        setDownloading(false);
        setDownloadProgress(null);
      }
    };

    if (message.view_once && waitingToOpen) {
      dialog.show({
        title: "Open this once?",
        message:
          "View-once media can only be opened once. Screenshots cannot be prevented.",
        actions: [
          { label: "Cancel", cancel: true },
          { label: "Open", onPress: () => void proceed() },
        ],
      });
      return;
    }
    await proceed();
  }

  function openPoster() {
    if (posterIsVideo) {
      // Already downloaded once: reopen the viewer without touching the disk.
      if (videoUri) {
        setError(null);
        setFullOpen(true);
        return;
      }
      void openFile();
      return;
    }
    openImage();
  }

  /** The system-player path is kept reachable from the inline player. */
  async function openVideoExternally(uri: string) {
    setError(null);
    setVideoHint(null);
    try {
      const target = await playMediaFile(uri, {
        mimeType: media!.mime_type,
        dialogTitle: "Play video",
      });
      if (target === "sheet") {
        setVideoHint(
          "This build has no video player — the file opened in the share sheet.",
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The video could not be opened.",
      );
    }
  }

  function retryImage() {
    setError(null);
    setImageState(preferFull ? "loading-full" : "loading");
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
    setDownloadProgress(0);
    try {
      return await downloadMedia(media!, {
        reveal: revealArchived,
        onProgress: setDownloadProgress,
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The voice note could not be loaded.",
      );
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
    if (exporting) return;
    setExportError(null);
    setNotice(null);
    setExporting({ action, progress: 0 });
    try {
      const uri = await downloadMedia(media!, {
        reveal: revealArchived,
        onProgress: (fraction) =>
          setExporting((current) =>
            current ? { ...current, progress: fraction } : current,
          ),
      });
      if (action === "save") {
        const outcome = await savePhotoFile(uri, {
          dialogTitle: `Save ${kindLower}`,
          mimeType: media!.mime_type,
        });
        if (outcome === "gallery") setNotice("Saved to Photos");
        else if (outcome === "opened")
          setNotice(`The ${kindLower} opened in a new tab — save it from there.`);
      } else {
        await shareFile(uri, {
          dialogTitle: `Share ${kindLower}`,
          mimeType: media!.mime_type,
        });
      }
    } catch (cause) {
      setExportError(
        cause instanceof Error && cause.message
          ? cause.message
          : action === "save"
            ? `The ${kindLower} could not be saved.`
            : `The ${kindLower} could not be shared.`,
      );
    } finally {
      setExporting(null);
    }
  }

  return (
    <>
      {consumed ? (
        <View style={styles.once}>
          <Icon name="eye" size={18} color={colors.muted} />
          <AppText variant="body" color={colors.muted} style={styles.onceTitle}>
            Opened
          </AppText>
          <AppText variant="micro">Archived on your server</AppText>
        </View>
      ) : blurred && canPreview && imageState !== "error" ? (
        <Pressable
          onPress={openPoster}
          accessibilityRole="button"
          accessibilityLabel={`View-once ${label.toLowerCase()} from ${senderLabel}, ${formatBytes(media.size_bytes)}. Tap to open it once.`}
          accessibilityHint={
            posterIsVideo ? "Plays the video once" : "Opens the photo once"
          }
          style={({ pressed }) => [pressed ? { opacity: 0.9 } : null]}
        >
          <Image
            key={`${media.id}:blur:${imageRetry}`}
            source={
              Platform.OS === "web"
                ? thumbUri
                  ? { uri: thumbUri }
                  : undefined
                : imageSource(media.id, { thumbnail: true })
            }
            style={[
              styles.image,
              { width: boxWidth, height: boxHeight, backgroundColor: bubbleFill },
            ]}
            contentFit="cover"
            // The preview is the bounded thumbnail, blurred past legibility:
            // the photo only becomes readable once the view is spent.
            blurRadius={22}
            transition={120}
            // Do not persist an unopened view-once preview to disk.
            cachePolicy={imageRetry > 0 ? "none" : "memory"}
            onLoadStart={() => setImageState("loading")}
            onLoad={() => setImageState("loaded")}
            onError={() => setImageState("error")}
            accessibilityIgnoresInvertColors
          />
          {imageState !== "loaded" ? <MediaLoading kind={media.kind} /> : null}
          <View style={styles.blurOverlay} pointerEvents="none">
            <View style={styles.blurBadge}>
              <Icon
                name={posterIsVideo ? "play" : "eye"}
                size={22}
                color={colors.ground}
              />
            </View>
            <AppText variant="micro" color={colors.text}>
              Tap to view once
            </AppText>
          </View>
          <View style={styles.durationPill}>
            <AppText variant="micro" color={colors.text}>
              {posterIsVideo && media.duration_ms
                ? `${formatDuration(media.duration_ms)} · ${formatBytes(media.size_bytes)}`
                : formatBytes(media.size_bytes)}
            </AppText>
          </View>
        </Pressable>
      ) : waitingToOpen ? (
        <Pressable
          onPress={() => {
            if (thumbSource && !posterIsVideo) openImage();
            else void openFile();
          }}
          accessibilityRole="button"
          accessibilityLabel={`View-once ${label.toLowerCase()}`}
          style={({ pressed }) => [
            styles.once,
            pressed ? { opacity: 0.8 } : null,
          ]}
        >
          <Icon name="eye" size={18} color={colors.text} />
          <AppText variant="body" color={colors.text} style={styles.onceTitle}>
            View once
          </AppText>
          <AppText variant="micro">Tap to open</AppText>
        </Pressable>
      ) : thumbSource && canPreview ? (
        imageState === "error" ? (
          isSticker ? (
            // A sticker that cannot load is not worth a photo-sized frame: it
            // gets the same compact retry card as any other unreadable file.
            <Pressable
              onPress={retryImage}
              accessibilityRole="button"
              accessibilityLabel="Sticker could not be loaded. Retry."
              style={({ pressed }) => [
                styles.stickerUnavailable,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon name="sticker" size={18} color={colors.muted} />
              <View style={styles.stickerUnavailableBody}>
                <AppText variant="body" color={colors.text} numberOfLines={1}>
                  Sticker didn’t load
                </AppText>
                <AppText variant="micro">Tap to retry</AppText>
              </View>
            </Pressable>
          ) : (
            // Not a photo-sized hole: the same compact retry card a sticker
            // gets, so a broken thumbnail reads as a failed file.
            <Pressable
              onPress={retryImage}
              accessibilityRole="button"
              accessibilityLabel={`${label} could not be loaded. Retry.`}
              style={({ pressed }) => [
                styles.mediaUnavailable,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Icon name={kindIcon(media.kind)} size={18} color={colors.muted} />
              <View style={styles.stickerUnavailableBody}>
                <AppText variant="body" color={colors.text} numberOfLines={1}>
                  {label} didn’t load
                </AppText>
                <AppText variant="micro">Tap to retry</AppText>
              </View>
            </Pressable>
          )
        ) : (
          <Pressable
            onPress={openPoster}
            accessibilityRole="button"
            accessibilityLabel={`${label} from ${senderLabel}, ${formatBytes(media.size_bytes)}.${
              message.viewed_at ? " Already viewed." : ""
            }`}
            accessibilityHint={
              posterIsVideo
                ? inlineVideoAvailable
                  ? "Downloads, then opens the full-screen video player"
                  : Platform.OS === "android"
                    ? "Downloads, then plays the video in your video player"
                    : "Downloads and opens the video"
                : "Opens the photo"
            }
            style={({ pressed }) => [pressed ? { opacity: 0.9 } : null]}
          >
            <Image
              key={`${media.id}:${thumbMode ? "thumb" : "full"}:${imageRetry}`}
              source={
                Platform.OS === "web"
                  ? thumbUri
                    ? { uri: thumbUri }
                    : undefined
                  : imageSource(media.id, {
                      thumbnail: thumbMode,
                      reveal: revealArchived,
                    })
              }
              style={[
                styles.image,
                { width: boxWidth, height: boxHeight, backgroundColor: bubbleFill },
                isSticker ? styles.stickerImage : null,
              ]}
              contentFit={isSticker ? "contain" : "cover"}
              transition={120}
              cachePolicy={imageRetry > 0 ? "none" : "memory-disk"}
              onLoadStart={() =>
                setImageState(thumbMode ? "loading" : "loading-full")
              }
              onLoad={() => setImageState("loaded")}
              onError={() => {
                if (thumbMode && mayFallBackToFull) {
                  // Thumbnails are derived files; if one is missing, the full
                  // upload is often still readable.
                  setImageState("loading-full");
                  setPreferFull(true);
                  return;
                }
                setImageState("error");
              }}
              accessibilityIgnoresInvertColors
            />
            {imageState !== "loaded" ? <MediaLoading kind={media.kind} /> : null}
            {posterIsVideo && downloading ? (
              <View style={styles.videoProgress} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.text} />
                <AppText variant="micro" color={colors.text}>
                  {downloadProgress && downloadProgress > 0
                    ? `Loading video · ${Math.round(downloadProgress * 100)}%`
                    : "Loading video"}
                </AppText>
                <View style={styles.videoProgressBar}>
                  <ProgressBar
                    value={downloadProgress ?? 0}
                    height={3}
                    live={downloadProgress === 0}
                    label="Loading the video"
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
                    {media.duration_ms ? formatDuration(media.duration_ms) : "Video"}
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
          // Inline playback needs the authenticated bytes on disk first. A
          // view-once clip keeps the existing open flow: playing it inline
          // would spend the one view behind the confirmation.
          onPrepare={message.view_once ? undefined : prepareAudio}
        />
      ) : (
        <Pressable
          onPress={() => void openFile()}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${media.file_name ?? "file"}, ${formatBytes(media.size_bytes)}`}
          accessibilityHint={
            media.kind === "video"
              ? "Downloads, then plays the video in your video player"
              : "Downloads and opens the file"
          }
          style={({ pressed }) => [
            styles.file,
            pressed ? { opacity: 0.75 } : null,
          ]}
        >
          <View style={styles.fileIcon}>
            <Icon name={kindIcon(media.kind)} size={20} color={colors.text} />
          </View>
          <View style={styles.fileBody}>
            <AppText variant="body" numberOfLines={1} color={colors.text}>
              {media.file_name ?? label}
            </AppText>
            <AppText variant="micro">
              {label} · {formatBytes(media.size_bytes)}
              {media.duration_ms ? ` · ${formatDuration(media.duration_ms)}` : ""}
            </AppText>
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
                value={downloadProgress ?? 0}
                height={3}
                live={downloadProgress === 0}
                label="Downloading attachment"
              />
            </View>
          ) : null}
        </Pressable>
      )}

      {error ? (
        <AppText variant="micro" color={colors.danger}>
          {error}
        </AppText>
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
                  {posterIsVideo && videoUri ? (
                    <FullscreenVideo
                      id={message.id}
                      uri={videoUri}
                      poster={
                        viewOnce
                          ? null
                          : Platform.OS === "web"
                            ? thumbUri
                              ? { uri: thumbUri }
                              : null
                            : imageSource(media.id, {
                                thumbnail: true,
                                reveal: revealArchived,
                              })
                      }
                      label={`${label} from ${senderLabel}`}
                      active={fullOpen}
                      chromeVisible={chromeVisible}
                      onToggleChrome={toggleChrome}
                      onPlayingChange={setVideoPlaying}
                      onDismiss={closeViewer}
                      dismissOffset={dismissY}
                      dismissProgress={dismissProgress}
                      controlsBottom={insets.bottom + 72}
                      onOpenExternal={() => void openVideoExternally(videoUri)}
                    />
                  ) : (
                    <ZoomableImage
                      source={
                        Platform.OS === "web"
                          ? fullUri
                            ? { uri: fullUri }
                            : undefined
                          : imageSource(media.id, {
                              reveal: revealArchived,
                              open: commitsView,
                            })
                      }
                      imageSize={
                        media.width && media.height
                          ? { width: media.width, height: media.height }
                          : null
                      }
                      resetKey={message.id}
                      accessibilityLabel={`${label} from ${senderLabel}`}
                      accessibilityHint={
                        device.pinchZoom
                          ? "Pinch or double-tap to zoom. Drag with one finger while zoomed. Tap to show the buttons."
                          : "Double-tap to zoom. Drag with one finger while zoomed. Tap to show the buttons."
                      }
                      // Bound the decode: the viewer fills the screen, so decoding
                      // the camera's full resolution is wasted memory, and zoom
                      // scales the already-decoded bitmap rather than re-decoding.
                      allowDownscaling
                      pinchEnabled={viewerPinchEnabled(
                        posterIsVideo,
                        device.pinchZoom,
                      )}
                      // An opened view-once image is never persisted to disk.
                      cachePolicy={viewOnce ? "memory" : "memory-disk"}
                      pointers={pointers}
                      onPinchEnd={handlePinchEnd}
                      onLoad={() => recordView()}
                      onError={() => setError("The media could not be loaded.")}
                      onTap={toggleChrome}
                      onZoomedTap={toggleChrome}
                      onZoomChange={(next) => setChrome(!next)}
                      onDismiss={closeViewer}
                      dismissOffset={dismissY}
                      dismissProgress={dismissProgress}
                    />
                  )}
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
                      {label}
                    </AppText>
                    <AppText variant="micro" numberOfLines={1}>
                      {senderLabel} · {formatFullTimestamp(message.timestamp)}
                    </AppText>
                  </View>
                  <IconButton
                    icon="close"
                    label={`Close ${kindLower}`}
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

                  {exporting ? (
                    <View style={styles.exportProgress}>
                      <AppText variant="micro" color={colors.text}>
                        {exporting.action === "save" ? "Saving" : "Preparing"}{" "}
                        {kindLower} ·{" "}
                        {Math.round(exporting.progress * 100)}%
                      </AppText>
                      <ProgressBar
                        value={exporting.progress}
                        height={3}
                        live={exporting.progress === 0}
                        label={`Downloading the ${kindLower}`}
                      />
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
                        label={`Save ${kindLower}`}
                        text="Save"
                        hint={`Saves the ${kindLower} to your gallery, or opens the system save sheet when this build has no gallery access.`}
                        busy={exporting?.action === "save"}
                        disabled={Boolean(exporting)}
                        onPress={() => void exportPhoto("save")}
                      />
                    ) : null}
                    {shareAllowed ? (
                      <PhotoAction
                        icon="share"
                        label={`Share ${kindLower}`}
                        text="Share"
                        hint="Opens the system share sheet"
                        busy={exporting?.action === "share"}
                        disabled={Boolean(exporting)}
                        onPress={() => void exportPhoto("share")}
                      />
                    ) : null}
                    <View style={styles.actionMeta}>
                      <AppText variant="micro" numberOfLines={1}>
                        {formatBytes(media.size_bytes)}
                        {media.width && media.height
                          ? ` · ${media.width} × ${media.height}`
                          : ""}
                      </AppText>
                      {posterIsVideo ? (
                        <AppText variant="micro" numberOfLines={1}>
                          Tap the video for controls
                        </AppText>
                      ) : (
                        <AppText variant="micro" numberOfLines={1}>
                          {device.pinchZoom
                            ? "Pinch or double-tap to zoom"
                            : "Double-tap to zoom"}
                        </AppText>
                      )}
                    </View>
                  </View>
                </Animated.View>
              </Animated.View>
              </View>
            </Animated.View>
          </GestureHandlerRootView>
        </Modal>
      ) : null}
    </>
  );
}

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
    width: "100%",
    overflow: "hidden",
  },
  fileIcon: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tintSoft,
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
    alignItems: "center",
    justifyContent: "center",
  },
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
