/**
 * Full-screen viewer for a shared Instagram post or reel.
 *
 * Fetches fresh (expiring) CDN URLs on open through the connected personal
 * Instagram account, then pages horizontally only through that post's own
 * `media[]` carousel — it is deliberately outside the chat media-viewer queue.
 * Images render with expo-image, while video pages share the single
 * expo-video slot and the app-wide playback arbiter: only the active video is
 * mounted, and it pauses when the page changes, the app backgrounds or the
 * viewer closes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useEvent, useEventListener } from "expo";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "./ui/app-text";
import { IconButton, TextButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { api, getApiBaseUrl, getApiToken } from "@/lib/api";
import { pickInstagramAccount } from "@/lib/experimental-instagram";
import { initials } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { useFeedSound } from "@/lib/use-feed-sound";
import {
  expoVideoSource,
  logPlaybackFailure,
  resolveMediaPlaybackSource,
} from "@/lib/media-playback";
import {
  clampInstagramPage,
  instagramReelErrorKind,
  type InlineInstagramMedia,
  type InstagramMediaItem,
  type InstagramReelErrorKind,
} from "@/lib/instagram-reel-link";
import { colors, fonts, radius, space } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";
import { sharedPlaybackArbiter } from "@/lib/video-playback";
import { buildLinkSharePayload, shareText } from "@/lib/share";

type VideoModule = typeof import("expo-video");

function loadVideoModule(): VideoModule | null {
  try {
    return require("expo-video") as VideoModule;
  } catch {
    return null;
  }
}

const videoModule = loadVideoModule();

const WHITE = "#FFFFFF";
const WHITE_SOFT = "rgba(255,255,255,0.72)";
const OVERLAY = "rgba(0,0,0,0.56)";
const BACKDROP = "#080808";

function errorCopyKey(kind: InstagramReelErrorKind): TranslationKey {
  switch (kind) {
    case "session-expired":
      return "reels.sessionExpired";
    case "personal-session":
      return "reels.sessionRequired";
    case "rate-limited":
      return "reels.rateLimited";
    case "not-found":
      return "reels.notFound";
    case "offline":
      return "reels.offline";
    default:
      return "reels.unavailable";
  }
}

function PostImagePage({ item }: { item: InstagramMediaItem }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setFailed(false);
    setLoaded(false);
    setAttempt(0);
  }, [item.url]);
  return (
    <View style={styles.pageSurface}>
      {failed ? (
        <View style={styles.center}>
          <Icon name="image" size={28} color={WHITE} />
          <AppText variant="body" color={WHITE} style={styles.centerText}>
            {t("reels.unavailable")}
          </AppText>
          <TextButton
            color={WHITE}
            onPress={() => {
              setFailed(false);
              setLoaded(false);
              setAttempt((value) => value + 1);
            }}
          >
            {t("reels.retry")}
          </TextButton>
        </View>
      ) : (
        <>
          <Image
            key={attempt}
            source={{ uri: item.url }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={120}
            onLoadStart={() => setLoaded(false)}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
            accessibilityLabel={t("experimental.instagramMedia")}
          />
          {!loaded ? (
            <View style={styles.center} pointerEvents="none">
              <ActivityIndicator size="small" color={WHITE} />
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

interface PostVideoPageProps {
  video: VideoModule;
  item: InstagramMediaItem;
  playbackId: string;
  appActive: boolean;
  muted: boolean;
  label: string;
  onFailed: () => void;
}

function PostVideoPage({
  video,
  item,
  playbackId,
  appActive,
  muted,
  label,
  onFailed,
}: PostVideoPageProps) {
  const { t } = useI18n();
  const source =
    resolveMediaPlaybackSource(item, {
      baseUrl: getApiBaseUrl(),
      token: getApiToken(),
      kind: "video",
    }) ?? { uri: item.url, proxy: false };
  const player = video.useVideoPlayer(expoVideoSource(source), (instance) => {
    instance.loop = true;
    instance.muted = muted;
  });
  const { status, error } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const [paused, setPaused] = useState(false);
  const [firstFrame, setFirstFrame] = useState(false);

  const failed = status === "error";
  useEffect(() => {
    if (failed) onFailed();
  }, [failed, onFailed]);
  useEffect(() => {
    if (!failed) return;
    logPlaybackFailure("video", error);
  }, [error, failed]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  useEffect(() => {
    setFirstFrame(false);
  }, [item.url, source.uri]);

  // Register with the app-wide arbiter; give the slot back on unmount.
  useEffect(() => {
    sharedPlaybackArbiter.register(playbackId, () => {
      player.pause();
      setPaused(true);
    });
    return () => {
      player.pause();
      sharedPlaybackArbiter.unregister(playbackId);
    };
  }, [playbackId, player]);

  const eligible = appActive && !failed;
  const wasEligible = useRef(eligible);
  useEffect(() => {
    if (wasEligible.current && !eligible) setPaused(true);
    wasEligible.current = eligible;
  }, [eligible]);

  const shouldPlay = eligible && !paused;
  useEffect(() => {
    if (shouldPlay) {
      sharedPlaybackArbiter.requestPlay(playbackId);
      player.play();
    } else {
      player.pause();
      sharedPlaybackArbiter.requestPause(playbackId);
    }
  }, [playbackId, player, shouldPlay]);

  useEventListener(player, "playingChange", ({ isPlaying: nowPlaying }) => {
    if (nowPlaying) sharedPlaybackArbiter.requestPlay(playbackId);
    else sharedPlaybackArbiter.requestPause(playbackId);
  });

  const loading =
    !failed &&
    shouldPlay &&
    (status === "loading" ||
      status === "idle" ||
      (status === "readyToPlay" && !firstFrame));
  const posterUri = item.thumbnailUrl;

  return (
    <Pressable
      onPress={() => setPaused((value) => !value)}
      accessibilityRole="button"
      accessibilityLabel={
        shouldPlay && isPlaying ? t("reels.pause") : t("reels.play")
      }
      style={StyleSheet.absoluteFill}
    >
      {posterUri && (!firstFrame || failed) ? (
        <Image
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          transition={0}
          accessibilityIgnoresInvertColors
        />
      ) : null}
      {!failed ? (
        <video.VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          nativeControls={false}
          contentFit="contain"
          onFirstFrameRender={() => setFirstFrame(true)}
          accessibilityLabel={label}
        />
      ) : null}
      {loading ? (
        <View style={styles.center} pointerEvents="none">
          <ActivityIndicator size="small" color={WHITE} />
        </View>
      ) : null}
      {!loading && !failed && !isPlaying ? (
        <View style={styles.center} pointerEvents="none">
          <View style={styles.playBadge}>
            <Icon name="play" size={24} color={WHITE} />
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

function VideoPosterFallback({
  item,
  failed,
  onOpen,
}: {
  item: InstagramMediaItem;
  failed: boolean;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  return (
    <View style={styles.pageSurface}>
      {item.thumbnailUrl ? (
        <Image
          source={{ uri: item.thumbnailUrl }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          accessibilityIgnoresInvertColors
        />
      ) : null}
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={t("reels.openLink")}
        style={[styles.center, StyleSheet.absoluteFill]}
      >
        {failed ? (
          <AppText variant="micro" color={WHITE} style={styles.centerText}>
            {t("reels.playbackFailed")}
          </AppText>
        ) : (
          <View style={styles.playBadge}>
            <Icon name="play" size={24} color={WHITE} />
          </View>
        )}
      </Pressable>
    </View>
  );
}

export interface InstagramPostViewerProps {
  visible: boolean;
  /** Normalized Instagram post/reel URL to resolve. */
  url: string;
  onClose: () => void;
  /** Already-resolved media (avoids a duplicate fetch right after the card). */
  initialMedia?: InlineInstagramMedia | null;
  /**
   * True when `initialMedia` came from an earlier inline fetch and its CDN
   * URLs may have expired (single-video body tap). The viewer shows it right
   * away, refreshes in the background, and keeps it if the refresh fails.
   */
  refreshInitialMedia?: boolean;
}

export function InstagramPostViewer({
  visible,
  url,
  onClose,
  initialMedia = null,
  refreshInitialMedia = false,
}: InstagramPostViewerProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { accounts } = useAccounts();
  const account = useMemo(() => pickInstagramAccount(accounts), [accounts]);
  const accountId = account?.id ?? null;

  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [errorKind, setErrorKind] = useState<InstagramReelErrorKind | null>(
    null,
  );
  const [media, setMedia] = useState<InlineInstagramMedia | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const { muted, toggleMuted } = useFeedSound();
  const [videoFailed, setVideoFailed] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(
    () => () => {
      requestRef.current?.abort();
    },
    [],
  );

  const fetchMedia = useCallback(
    (
      signal: AbortSignal,
      fallback: InlineInstagramMedia | null = null,
    ) => {
      if (!account) {
        if (fallback) {
          setMedia(fallback);
          setErrorKind(null);
          setPhase("ready");
          return;
        }
        setMedia(null);
        setErrorKind("personal-session");
        setPhase("error");
        return;
      }
      if (!fallback) {
        setPhase("loading");
        setErrorKind(null);
      }
      setVideoFailed(false);
      api
        .instagramMedia(url, account.id, signal)
        .then((next) => {
          if (signal.aborted) return;
          setMedia(next);
          setActiveIndex(0);
          setErrorKind(null);
          setPhase("ready");
        })
        .catch((error: unknown) => {
          if (signal.aborted) return;
          if (fallback) {
            setMedia(fallback);
            setErrorKind(null);
            setPhase("ready");
            return;
          }
          setErrorKind(instagramReelErrorKind(error));
          setPhase("error");
        });
    },
    [account, url],
  );

  // Fetch on every open: Instagram CDN URLs expire, so a stale response from
  // an earlier open must not be reused. A card may hand over freshly fetched
  // media to avoid a duplicate request; stale handoffs (inline single-video
  // card) still refetch in the background and fall back to that media.
  useEffect(() => {
    if (!visible) {
      requestRef.current?.abort();
      requestRef.current = null;
      setPhase("loading");
      setErrorKind(null);
      setMedia(null);
      setActiveIndex(0);
      setVideoFailed(false);
      setAvatarFailed(false);
      return;
    }
    requestRef.current?.abort();
    setActiveIndex(0);
    setVideoFailed(false);
    setAvatarFailed(false);
    if (initialMedia) {
      setMedia(initialMedia);
      setErrorKind(null);
      setPhase("ready");
      if (!refreshInitialMedia) return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    fetchMedia(controller.signal, initialMedia ?? null);
    return () => {
      controller.abort();
    };
    // `fetchMedia` changes with the account; only refetch when the viewer
    // opens or the URL changes while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, url, initialMedia, refreshInitialMedia, accountId]);

  const retry = useCallback(() => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    fetchMedia(controller.signal);
  }, [fetchMedia]);

  const items = media?.media ?? [];
  const safeIndex = clampInstagramPage(activeIndex, items.length);
  const activeItem = items[safeIndex] ?? null;

  useEffect(() => {
    setVideoFailed(false);
  }, [safeIndex]);

  const openExternal = useCallback(() => {
    void Linking.openURL(url).catch(() => undefined);
  }, [url]);

  const sharePost = useCallback(async () => {
    const title =
      media?.caption.trim() ||
      (media?.author ? `@${media.author}` : "");
    const payload = buildLinkSharePayload({ url, title });
    if (!payload) return;
    try {
      await shareText(payload);
      setShareError(null);
    } catch {
      setShareError(t("share.failed"));
    }
  }, [media?.author, media?.caption, t, url]);

  const handleFailed = useCallback(() => {
    setVideoFailed(true);
  }, []);

  const handleScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const width = Math.max(1, screenWidth);
      const index = Math.round(event.nativeEvent.contentOffset.x / width);
      setActiveIndex(clampInstagramPage(index, items.length));
    },
    [items.length, screenWidth],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: InstagramMediaItem; index: number }) => {
      const isActive = index === safeIndex;
      if (item.type === "image") {
        return (
          <View style={[styles.page, { width: screenWidth }]}>
            <PostImagePage item={item} />
          </View>
        );
      }
      const playbackId = `instagram-post:${media?.id ?? url}:${index}`;
      return (
        <View style={[styles.page, { width: screenWidth }]}>
          {isActive && videoModule && !videoFailed ? (
            <PostVideoPage
              video={videoModule}
              item={item}
              playbackId={playbackId}
              appActive={appActive}
              muted={muted}
              label={media?.caption || t("reels.play")}
              onFailed={handleFailed}
            />
          ) : (
            <VideoPosterFallback
              item={item}
              failed={isActive && videoFailed}
              onOpen={openExternal}
            />
          )}
        </View>
      );
    },
    [
      appActive,
      handleFailed,
      media?.caption,
      media?.id,
      muted,
      openExternal,
      safeIndex,
      screenWidth,
      t,
      url,
      videoFailed,
    ],
  );

  const authorName = media?.author ?? "";
  const authorFullName = media?.authorFullName ?? "";
  const showFullName =
    authorFullName.length > 0 &&
    authorFullName.toLowerCase() !== authorName.toLowerCase();
  const showAvatar = Boolean(media?.authorAvatarUrl) && !avatarFailed;
  const caption = media?.caption.trim() ?? "";
  const errorText = errorKind ? t(errorCopyKey(errorKind)) : null;
  const showMute = activeItem?.type === "video" && videoModule !== null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      presentationStyle="overFullScreen"
    >
      {visible ? (
        <View style={styles.root} accessibilityViewIsModal>
          {phase === "ready" && media ? (
            <FlatList
              data={media.media}
              horizontal
              pagingEnabled
              bounces={false}
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item, index) =>
                `${index}:${item.type}:${item.url}`
              }
              getItemLayout={(_data, index) => ({
                length: screenWidth,
                offset: screenWidth * index,
                index,
              })}
              renderItem={renderItem}
              extraData={`${safeIndex}:${muted}:${videoFailed}:${appActive}`}
              onMomentumScrollEnd={handleScrollEnd}
              style={StyleSheet.absoluteFill}
            />
          ) : phase === "loading" ? (
            <View style={styles.center}>
              <ActivityIndicator size="small" color={WHITE} />
              <AppText variant="body" color={WHITE} style={styles.centerText}>
                {t("reels.loading")}
              </AppText>
            </View>
          ) : (
            <View style={styles.center}>
              <Icon name="alert" size={30} color={WHITE} />
              <AppText variant="body" color={WHITE} style={styles.centerText}>
                {errorText ?? t("reels.unavailable")}
              </AppText>
              <View style={styles.errorActions}>
                <TextButton color={WHITE} onPress={retry}>
                  {t("reels.retry")}
                </TextButton>
                <TextButton color={WHITE} onPress={openExternal}>
                  {t("reels.openLink")}
                </TextButton>
              </View>
            </View>
          )}

          <View
            style={[styles.topBar, { paddingTop: insets.top + space.xs }]}
            pointerEvents="box-none"
          >
            <IconButton
              icon="close"
              label={t("common.close")}
              color={WHITE}
              onPress={onClose}
              style={styles.headerButton}
            />
            {media ? (
              <View style={styles.author}>
                <View style={styles.avatar}>
                  {showAvatar ? (
                    <Image
                      source={{ uri: media.authorAvatarUrl! }}
                      style={styles.avatarImage}
                      contentFit="cover"
                      onError={() => setAvatarFailed(true)}
                      accessibilityIgnoresInvertColors
                    />
                  ) : (
                    <AppText
                      variant="micro"
                      color={WHITE}
                      style={styles.avatarInitials}
                    >
                      {initials(showFullName ? authorFullName : authorName)}
                    </AppText>
                  )}
                </View>
                <View style={styles.authorCopy}>
                  <AppText
                    variant="label"
                    color={WHITE}
                    numberOfLines={1}
                    style={styles.username}
                  >
                    @{authorName}
                  </AppText>
                  {showFullName ? (
                    <AppText
                      variant="micro"
                      color={WHITE_SOFT}
                      numberOfLines={1}
                    >
                      {authorFullName}
                    </AppText>
                  ) : null}
                </View>
              </View>
            ) : (
              <View style={styles.author} />
            )}
            {showMute ? (
              <IconButton
                icon={muted ? "volumeOff" : "volume"}
                label={muted ? t("reels.unmute") : t("reels.mute")}
                color={WHITE}
                onPress={toggleMuted}
                style={styles.headerButton}
              />
            ) : null}
            <IconButton
              icon="share"
              label={t("experimental.actions.share")}
              color={WHITE}
              onPress={() => void sharePost()}
              style={styles.headerButton}
            />
            <IconButton
              icon="link"
              label={t("reels.openLink")}
              color={WHITE}
              onPress={openExternal}
              style={styles.headerButton}
            />
          </View>
          {shareError ? (
            <View
              style={[
                styles.shareError,
                { bottom: insets.bottom + 64 },
              ]}
              pointerEvents="none"
            >
              <AppText variant="micro" color={WHITE}>
                {shareError}
              </AppText>
            </View>
          ) : null}

          {phase === "ready" && media && media.media.length > 1 ? (
            <View
              style={[styles.counter, { top: insets.top + 58 }]}
              pointerEvents="none"
            >
              <AppText variant="micro" color={WHITE} style={styles.counterText}>
                {safeIndex + 1} / {media.media.length}
              </AppText>
            </View>
          ) : null}

          {phase === "ready" && media && caption ? (
            <View
              style={[styles.captionBar, { paddingBottom: insets.bottom + 12 }]}
              pointerEvents="none"
            >
              <AppText
                variant="body"
                color={WHITE}
                numberOfLines={5}
                style={styles.caption}
              >
                {caption}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BACKDROP },
  page: { flex: 1, backgroundColor: BACKDROP },
  pageSurface: { flex: 1, alignItems: "center", justifyContent: "center" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: space.xl,
  },
  centerText: { textAlign: "center" },
  playBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: OVERLAY,
  },
  errorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    marginTop: 4,
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 10,
    backgroundColor: "rgba(0,0,0,0.38)",
  },
  author: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  avatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: OVERLAY,
  },
  avatarImage: { width: "100%", height: "100%" },
  avatarInitials: {
    fontFamily: fonts.uiSemibold,
    fontSize: 11,
    lineHeight: 14,
  },
  authorCopy: { flex: 1, minWidth: 0, gap: 1 },
  username: { fontFamily: fonts.uiSemibold },
  headerButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: OVERLAY,
  },
  counter: {
    position: "absolute",
    alignSelf: "center",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: OVERLAY,
  },
  counterText: { fontFamily: fonts.uiMedium },
  captionBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 28,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  caption: { lineHeight: 21 },
  shareError: {
    position: "absolute",
    alignSelf: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: OVERLAY,
  },
});
