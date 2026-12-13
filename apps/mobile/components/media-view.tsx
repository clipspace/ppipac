//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import * as Sharing from "expo-sharing";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import type { BetaMessage } from "@/lib/types";
import { ephemeralLabel } from "@/lib/beta";
import {
  downloadMedia,
  fetchMediaObjectUrl,
  imageSource,
} from "@/lib/media";
import { mediaPreview, needsReveal } from "@/lib/media-preview";
import {
  formatBytes,
  formatDuration,
  formatFullTimestamp,
  mediaKindLabel,
} from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { motion } from "@/lib/motion";
import { usePreferences } from "@/lib/use-preferences";
import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
import { Icon, type IconName } from "./ui/icons";
import { ProgressBar } from "./ui/progress-bar";
import { VoiceNote } from "./voice-note";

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

export function MediaView({
  message,
  senderLabel,
  onViewed,
}: {
  message: BetaMessage;
  senderLabel: string;
  onViewed: (message: BetaMessage) => void;
}) {
  const media = message.media;
  const { width: screenWidth } = useWindowDimensions();
  const [opened, setOpened] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [thumbUri, setThumbUri] = useState<string | null>(null);
  const [fullUri, setFullUri] = useState<string | null>(null);
  const [preferFull, setPreferFull] = useState(false);
  const [imageState, setImageState] = useState<
    "loading" | "loading-full" | "loaded" | "error"
  >("loading");
  const [imageRetry, setImageRetry] = useState(0);
  const reduced = useReducedMotion();
  const [viewerMounted, setViewerMounted] = useState(false);
  const viewer = useSharedValue(0);
  /** The one-time view was already reported for this mount. */
  const recordedView = useRef(false);

  // Open in place: the backdrop and the photo settle together. `viewerMounted`
  // keeps the modal alive for the exit so closing is a fade, not a cut.
  useEffect(() => {
    if (!fullOpen) return;
    setViewerMounted(true);
    viewer.value = reduced
      ? 1
      : withTiming(1, {
          duration: motion.duration.base,
          easing: motion.easing.out,
        });
  }, [fullOpen, reduced, viewer]);

  useEffect(() => {
    if (fullOpen || !viewerMounted) return;
    if (reduced) {
      viewer.value = 0;
      setViewerMounted(false);
      return;
    }
    viewer.value = withTiming(
      0,
      { duration: motion.duration.quick, easing: motion.easing.in },
      (finished) => {
        if (finished) runOnJS(setViewerMounted)(false);
      },
    );
  }, [fullOpen, reduced, viewer, viewerMounted]);

  const viewerStyle = useAnimatedStyle(() => ({ opacity: viewer.value }));
  const viewerContentStyle = useAnimatedStyle(() => ({
    opacity: viewer.value,
    transform: [{ scale: 0.985 + viewer.value * 0.015 }],
  }));

  const alreadyViewed = Boolean(message.viewed_at);
  const revealed = message.deleted && Boolean(message.text || message.media);
  const viewOnce = Boolean(message.view_once);
  // "Keep opened view-once media" turns a spent view into the archived copy
  // instead of the placeholder, exactly like the reveal action does.
  const keepViewOnce = usePreferences()["archive.keep_view_once"] !== false;
  const previewState = mediaPreview({
    viewOnce,
    viewed: alreadyViewed,
    opened,
    revealed,
    keepViewOnce,
    thumbnailAvailable: Boolean(media?.thumbnail_available),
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

  useEffect(() => {
    setOpened(false);
    setFullOpen(false);
    setError(null);
    setThumbUri(null);
    setFullUri(null);
    setPreferFull(false);
    setImageState("loading");
    setImageRetry(0);
    recordedView.current = false;
  }, [message.id]);

  // The server renders a poster frame for videos, so a video reads inline
  // exactly like a photo; tapping it hands the file to the system player.
  const thumbSource =
    media &&
    (media.kind === "image" ||
      media.kind === "sticker" ||
      media.kind === "video");
  const posterIsVideo = media?.kind === "video";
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
  }, [commitsView, fullOpen, media, revealArchived, thumbSource]);

  if (!media) return null;

  // Media bleeds to the bubble edge: the bubble leaves a 4 pt inset, and the
  // column caps at 82% of the screen. Clamp the aspect so one tall photo cannot
  // fill the whole thread.
  const width = Math.min(Math.round((screenWidth - 24) * 0.82) - 8, 340);
  const ratio =
    media.width && media.height && media.height > 0
      ? media.width / media.height
      : 1;
  const height = Math.max(120, Math.min(340, Math.round(width / ratio)));
  // A sticker is square and should not take a photo's place in the thread.
  const stickerSize = Math.min(148, Math.round(screenWidth * 0.34));
  const boxWidth = media.kind === "sticker" ? stickerSize : width;
  const boxHeight = media.kind === "sticker" ? stickerSize : height;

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
      setDownloadProgress(0);
      try {
        markOpened();
        const uri = await downloadMedia(media!, {
          reveal: revealArchived,
          open: commitsView,
          onProgress: setDownloadProgress,
        });
        recordView();
        if (Platform.OS !== "web" && (await Sharing.isAvailableAsync())) {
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
      Alert.alert(
        "Open this once?",
        "View-once media can only be opened once. Screenshots cannot be prevented.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Open", onPress: () => void proceed() },
        ],
      );
      return;
    }
    await proceed();
  }

  function openPoster() {
    if (posterIsVideo) {
      void openFile();
      return;
    }
    openImage();
  }

  function retryImage() {
    setError(null);
    setImageState(preferFull ? "loading-full" : "loading");
    setImageRetry((count) => count + 1);
  }

  const label = mediaKindLabel(media.kind);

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
              { width: boxWidth, height: boxHeight },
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
          {imageState !== "loaded" ? (
            <View style={styles.loading} pointerEvents="none">
              <ActivityIndicator size="small" color={colors.text} />
            </View>
          ) : null}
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
          <Pressable
            onPress={retryImage}
            accessibilityRole="button"
            accessibilityLabel={`${label} could not be loaded. Retry.`}
            style={({ pressed }) => [
              styles.unavailable,
              { width: boxWidth, height: boxHeight },
              pressed ? { opacity: 0.8 } : null,
            ]}
          >
            <Icon name={kindIcon(media.kind)} size={22} color={colors.muted} />
            <AppText variant="body" color={colors.text}>
              {label} didn’t load
            </AppText>
            <AppText variant="micro">Tap to retry</AppText>
          </Pressable>
        ) : (
          <Pressable
            onPress={openPoster}
            accessibilityRole="button"
            accessibilityLabel={`${label} from ${senderLabel}, ${formatBytes(media.size_bytes)}.${
              message.viewed_at ? " Already viewed." : ""
            }`}
            accessibilityHint={posterIsVideo ? "Plays the video" : "Opens the photo"}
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
                isSticker ? styles.stickerImage : null,
                { width: boxWidth, height: boxHeight },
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
            {imageState !== "loaded" ? (
              <View style={styles.loading} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.text} />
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
        />
      ) : (
        <Pressable
          onPress={() => void openFile()}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${media.file_name ?? "file"}, ${formatBytes(media.size_bytes)}`}
          accessibilityHint="Downloads and opens the file"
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
            <Icon name="download" size={18} color={colors.muted} />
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

      {ephemeralLabel(message) ? (
        <AppText variant="micro" color={colors.accent}>
          {ephemeralLabel(message)}
        </AppText>
      ) : null}

      {thumbSource && !posterIsVideo ? (
        <Modal
          visible={viewerMounted}
          transparent
          animationType="none"
          onRequestClose={() => setFullOpen(false)}
          statusBarTranslucent
          presentationStyle="overFullScreen"
        >
          <Animated.View style={[styles.modal, viewerStyle]}>
            <Animated.View style={[styles.viewerContent, viewerContentStyle]}>
              <View style={styles.modalBar}>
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
                  label="Close photo"
                  color={colors.text}
                  onPress={() => setFullOpen(false)}
                />
              </View>
              <View style={styles.modalImageWrap}>
                <Image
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
                  style={styles.fullImage}
                  contentFit="contain"
                  transition={140}
                  // An opened view-once image is never persisted to disk.
                  cachePolicy={viewOnce ? "memory" : "memory-disk"}
                  onLoad={() => recordView()}
                  onError={() => setError("The media could not be loaded.")}
                  accessibilityLabel={`${label} from ${senderLabel}`}
                />
              </View>
              <AppText variant="micro" style={styles.modalFooter}>
                {formatBytes(media.size_bytes)}
                {media.width && media.height
                  ? ` · ${media.width} × ${media.height}`
                  : ""}
              </AppText>
            </Animated.View>
          </Animated.View>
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
    backgroundColor: colors.raised,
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
    backgroundColor: "rgba(0,0,0,0.12)",
  },
  unavailable: {
    borderRadius: 14,
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 16,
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
  fileProgress: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  modal: { flex: 1, backgroundColor: colors.sunk, paddingTop: 44 },
  viewerContent: { flex: 1 },
  modalBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 12,
  },
  modalTitle: { flex: 1, gap: 2 },
  modalImageWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 8,
  },
  fullImage: { width: "100%", height: "100%" },
  modalFooter: { paddingHorizontal: 20, paddingVertical: 14, textAlign: "center" },
});
