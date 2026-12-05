import { useEffect, useState } from "react";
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

import type { BetaMessage } from "@/lib/types";
import { ephemeralLabel } from "@/lib/beta";
import {
  downloadMedia,
  fetchMediaObjectUrl,
  imageSource,
} from "@/lib/media";
import {
  formatBytes,
  formatDuration,
  formatFullTimestamp,
  mediaKindLabel,
} from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Button, IconButton, TextButton } from "./ui/button";
import { Icon, type IconName } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { VoiceNote } from "./voice-note";

function kindIcon(kind: BetaMessage["kind"]): IconName {
  switch (kind) {
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "document":
      return "document";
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
  const [thumbUri, setThumbUri] = useState<string | null>(null);
  const [fullUri, setFullUri] = useState<string | null>(null);

  const alreadyViewed = Boolean(message.viewed_at);
  const revealed = message.deleted && Boolean(message.text || message.media);
  const waitingToOpen = Boolean(message.view_once) && !alreadyViewed && !opened;
  const consumed =
    Boolean(message.view_once) && (alreadyViewed || opened) && !revealed;

  useEffect(() => {
    setOpened(false);
    setFullOpen(false);
    setError(null);
    setThumbUri(null);
    setFullUri(null);
  }, [message.id]);

  const thumbSource =
    media && (media.kind === "image" || media.kind === "sticker");
  const useThumb = Boolean(media?.thumbnail_available) && !waitingToOpen;

  useEffect(() => {
    if (Platform.OS !== "web" || !media || !thumbSource || waitingToOpen) return;
    let active = true;
    let objectUrl: string | null = null;
    void fetchMediaObjectUrl(media.id, {
      thumbnail: useThumb,
      ...(message.deleted ? { reveal: true } : {}),
    })
      .then((uri) => {
        objectUrl = uri;
        if (active) setThumbUri(uri);
      })
      .catch(() => {
        if (active) setError("The media could not be loaded.");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [media, message.deleted, thumbSource, useThumb, waitingToOpen]);

  useEffect(() => {
    if (!fullOpen || Platform.OS !== "web" || !media || !thumbSource) return;
    let active = true;
    let objectUrl: string | null = null;
    void fetchMediaObjectUrl(media.id, {
      ...(message.deleted ? { reveal: true } : {}),
    })
      .then((uri) => {
        objectUrl = uri;
        if (active) setFullUri(uri);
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
  }, [fullOpen, media, message.deleted, thumbSource]);

  if (!media) return null;

  const width = Math.min(screenWidth - 48, 288);
  const ratio =
    media.width && media.height && media.height > 0
      ? media.width / media.height
      : 1;
  const height = Math.max(120, Math.min(300, Math.round(width / ratio)));

  function markOpened() {
    if (message.view_once && !alreadyViewed && !opened) {
      setOpened(true);
      void onViewed(message);
    }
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
      try {
        markOpened();
        const uri = await downloadMedia(media!, { reveal: message.deleted });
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

  const label = mediaKindLabel(media.kind);

  return (
    <View style={styles.wrap}>
      {waitingToOpen ? (
        <View style={styles.once}>
          <View style={styles.onceRow}>
            <Icon name="eye" size={18} color={colors.ink} />
            <AppText variant="body" style={styles.onceTitle}>
              View-once {label.toLowerCase()}
            </AppText>
          </View>
          <AppText variant="meta">
            Opening consumes it for you. Screenshots cannot be prevented.
          </AppText>
          <Button
            variant="outline"
            size="sm"
            onPress={() => {
              if (thumbSource) openImage();
              else void openFile();
            }}
          >
            Open once
          </Button>
        </View>
      ) : consumed ? (
        <View style={styles.once}>
          <View style={styles.onceRow}>
            <Icon name="eye" size={18} color={colors.moss} />
            <AppText variant="body" color={colors.moss} style={styles.onceTitle}>
              Opened once
            </AppText>
          </View>
          <AppText variant="micro">
            The archived copy stays on your server. Screenshots cannot be prevented.
          </AppText>
        </View>
      ) : thumbSource && error ? (
        <View style={styles.mediaFallback}>
          <Icon name="image" size={20} color={colors.moss} />
          <AppText variant="micro">Photo unavailable</AppText>
          <TextButton onPress={openImage} color={colors.moss}>
            Try again
          </TextButton>
        </View>
      ) : thumbSource ? (
        <Pressable
          onPress={openImage}
          accessibilityRole="button"
          accessibilityLabel={`${label} from ${senderLabel}, ${formatBytes(media.size_bytes)}.${
            message.viewed_at ? " Already viewed." : ""
          }`}
          accessibilityHint="Opens the full image"
          style={({ pressed }) => [styles.imageFrame, pressed ? { opacity: 0.9 } : null]}
        >
          <Image
            source={
              Platform.OS === "web"
                ? thumbUri
                  ? { uri: thumbUri }
                  : undefined
                : imageSource(media.id, {
                    thumbnail: useThumb,
                    reveal: message.deleted,
                  })
            }
            placeholder={undefined}
            style={[styles.image, { width, height }]}
            contentFit="cover"
            transition={120}
            cachePolicy="memory-disk"
            onError={() => setError("The media could not be loaded.")}
            accessibilityIgnoresInvertColors
          />
          {media.kind === "video" ? (
            <View style={styles.playBadge}>
              <Icon name="play" size={16} color={colors.paper} />
            </View>
          ) : null}
        </Pressable>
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
          accessibilityHint="Downloads and opens the media"
          style={({ pressed }) => [styles.file, pressed ? { opacity: 0.75 } : null]}
        >
          <Icon name={kindIcon(media.kind)} size={22} color={colors.ink} />
          <View style={styles.fileBody}>
            <AppText variant="body" numberOfLines={1}>
              {media.file_name ?? label}
            </AppText>
            <AppText variant="micro">
              {label} · {formatBytes(media.size_bytes)}
              {media.duration_ms ? ` · ${formatDuration(media.duration_ms)}` : ""}
            </AppText>
          </View>
          {downloading ? (
            <ActivityIndicator size="small" color={colors.moss} />
          ) : (
            <Icon name="download" size={18} color={colors.moss} />
          )}
        </Pressable>
      )}

      {message.view_once && !waitingToOpen ? (
        <AppText variant="micro">
          {opened || alreadyViewed
            ? "Opened once. The archived copy stays on your server."
            : "View-once."}
        </AppText>
      ) : null}

      {ephemeralLabel(message) ? (
        <AppText variant="micro" color={colors.signal}>
          {ephemeralLabel(message)}
        </AppText>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {thumbSource ? (
        <Modal
          visible={fullOpen}
          animationType="fade"
          onRequestClose={() => setFullOpen(false)}
          statusBarTranslucent
          presentationStyle="fullScreen"
        >
          <View style={styles.modal}>
            <View style={styles.modalBar}>
              <View style={styles.modalTitle}>
                <AppText variant="body">{label}</AppText>
                <AppText variant="micro" numberOfLines={1}>
                  {senderLabel} · {formatFullTimestamp(message.timestamp)}
                </AppText>
              </View>
              <IconButton
                icon="close"
                label="Close image"
                onPress={() => setFullOpen(false)}
              />
            </View>
            <Rule />
            <View style={styles.modalImageWrap}>
              <Image
                source={
                  Platform.OS === "web"
                    ? fullUri
                      ? { uri: fullUri }
                      : undefined
                    : imageSource(media.id, { reveal: message.deleted })
                }
                style={styles.fullImage}
                contentFit="contain"
                transition={140}
                cachePolicy="memory-disk"
                onError={() => setError("The media could not be loaded.")}
                accessibilityLabel={`${label} from ${senderLabel}`}
              />
            </View>
            <View style={styles.modalFooter}>
              <AppText variant="micro">
                {formatBytes(media.size_bytes)}
                {media.width && media.height
                  ? ` · ${media.width} × ${media.height}`
                  : ""}
              </AppText>
              {message.view_once ? (
                <AppText variant="micro" color={colors.moss}>
                  View-once. The archived copy stays on your server.
                </AppText>
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginBottom: 4 },
  once: {
    borderLeftWidth: 2,
    borderLeftColor: colors.rule,
    paddingLeft: 12,
    paddingVertical: 4,
    gap: 6,
    maxWidth: 300,
  },
  onceRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  onceTitle: { fontFamily: fonts.uiMedium },
  imageFrame: { borderRadius: 2, overflow: "hidden", backgroundColor: colors.paperSunk },
  mediaFallback: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: colors.rule,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    padding: 14,
    maxWidth: 288,
  },
  image: { backgroundColor: colors.paperSunk },
  playBadge: {
    position: "absolute",
    left: 10,
    bottom: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(23,33,26,0.72)",
    alignItems: "center",
    justifyContent: "center",
  },
  file: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: 2,
    paddingHorizontal: 12,
    paddingVertical: 10,
    maxWidth: 300,
    minHeight: 54,
  },
  fileBody: { flex: 1, minWidth: 0, gap: 2 },
  modal: { flex: 1, backgroundColor: colors.paper, paddingTop: 44 },
  modalBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 12,
  },
  modalTitle: { flex: 1, gap: 2 },
  modalImageWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 12 },
  fullImage: { width: "100%", height: "100%" },
  modalFooter: { paddingHorizontal: 20, paddingVertical: 14, gap: 2 },
});
