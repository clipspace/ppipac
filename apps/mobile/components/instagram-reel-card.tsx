/**
 * Inline player for a shared Instagram reel/post link in a text bubble.
 *
 * The preview (poster, title) comes from the normal link-preview pipeline, but
 * the playable CDN URLs are resolved lazily on tap via the connected personal
 * Instagram account — Instagram's CDN links expire, so nothing is fetched
 * while the row merely renders or scrolls. Playback uses `expo-video`
 * defensively (old APKs without the native module fall back to the poster and
 * an external link), loops muted by default, and shares the app-wide video
 * arbitration slot so only one clip plays at a time. Scrolling away,
 * backgrounding the app or leaving the screen pauses immediately; unmounting
 * pauses and releases the arbitration slot.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useEvent, useEventListener } from "expo";
import { Image } from "expo-image";
import { useIsFocused } from "expo-router";
import { useReducedMotion } from "react-native-reanimated";

import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { InstagramPostViewer } from "./instagram-post-viewer";
import { useVideoInViewport } from "./video-visibility";
import { api, getApiBaseUrl, getApiToken } from "@/lib/api";
import { pickInstagramAccount } from "@/lib/experimental-instagram";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  expoVideoSource,
  logPlaybackFailure,
  resolveMediaPlaybackSource,
} from "@/lib/media-playback";
import {
  instagramMediaIsSingleVideo,
  instagramReelErrorKind,
  reelInlineShouldPlay,
  type InlineInstagramMedia,
  type InstagramReelErrorKind,
} from "@/lib/instagram-reel-link";
import type { LinkPreview } from "@/lib/link-preview";
import {
  fetchLinkPreview,
  getCachedLinkPreview,
  linkPreviewImageSource,
} from "@/lib/link-preview-client";
import { autoDownloadAllowed, shouldAutoLoadLinkPreview } from "@/lib/data-saver";
import { colors, fonts, radius, rules, space } from "@/lib/theme";
import {
  useAutoDownloadPolicy,
  useNetworkSnapshot,
} from "@/lib/use-auto-download";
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

const CARD_WIDTH = 236;
const IMAGE_ASPECT_RATIO = 16 / 9;

export interface InstagramReelCardProps {
  /** Normalized URL extracted from the message text. */
  url: string;
  /** Message id, used for viewport visibility and playback arbitration. */
  messageId: string;
  /** Maximum card width in px, derived from the bubble column. */
  maxWidth: number;
  /** Forwarded so a long press on the card still opens message actions. */
  onLongPress?: () => void;
}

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

type PosterSource =
  | ReturnType<typeof linkPreviewImageSource>
  | { uri: string }
  | null;

interface InlineReelPlayerProps {
  video: VideoModule;
  media: InlineInstagramMedia;
  playbackId: string;
  inViewport: boolean;
  screenFocused: boolean;
  posterSource: PosterSource;
  label: string;
  onFailed: () => void;
  onLongPress?: () => void;
}

function InlineReelPlayer({
  video,
  media,
  playbackId,
  inViewport,
  screenFocused,
  posterSource,
  label,
  onFailed,
  onLongPress,
}: InlineReelPlayerProps) {
  const { t } = useI18n();
  const source =
    resolveMediaPlaybackSource(media, {
      baseUrl: getApiBaseUrl(),
      token: getApiToken(),
      kind: "video",
    }) ?? { uri: media.videoUrl, proxy: false };
  const player = video.useVideoPlayer(expoVideoSource(source), (instance) => {
    instance.loop = true;
    instance.muted = true;
  });
  const { status, error } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [firstFrame, setFirstFrame] = useState(false);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  const failed = status === "error";
  useEffect(() => {
    if (failed) onFailed();
  }, [failed, onFailed]);
  useEffect(() => {
    if (!failed) return;
    logPlaybackFailure("reel", error);
  }, [error, failed]);

  const eligible = reelInlineShouldPlay({
    started: true,
    failed,
    inViewport,
    appActive,
    screenFocused,
  });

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

  // Leaving the viewport, backgrounding the app or leaving the screen pauses
  // the reel; resuming is an explicit tap so a returning row never steals the
  // playback slot from another clip the person started on purpose.
  const wasEligibleRef = useRef(eligible);
  useEffect(() => {
    if (wasEligibleRef.current && !eligible) setPaused(true);
    wasEligibleRef.current = eligible;
  }, [eligible]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  useEffect(() => {
    setFirstFrame(false);
  }, [media.videoUrl, source.uri]);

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

  // Native side can start/stop without our button; keep the arbiter in step.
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
  const showPoster = posterSource !== null && !firstFrame;

  return (
    <Pressable
      onPress={() => {
        setPaused((value) => !value);
      }}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={
        shouldPlay && isPlaying ? t("reels.pause") : t("reels.play")
      }
      style={StyleSheet.absoluteFill}
    >
      {showPoster ? (
        <Image
          source={posterSource}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={0}
          accessible={false}
        />
      ) : null}
      <video.VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        nativeControls={false}
        contentFit="cover"
        onFirstFrameRender={() => setFirstFrame(true)}
        accessibilityLabel={label}
      />
      {loading ? (
        <View style={styles.centerOverlay} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.paper} />
        </View>
      ) : null}
      {!loading && !isPlaying ? (
        <View style={styles.centerOverlay} pointerEvents="none">
          <View style={styles.playBadge}>
            <Icon name="play" size={20} color={colors.paper} />
          </View>
        </View>
      ) : null}
      <Pressable
        onPress={(event) => {
          event.stopPropagation();
          setMuted((value) => !value);
        }}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={muted ? t("reels.unmute") : t("reels.mute")}
        style={styles.muteButton}
      >
        <Icon
          name={muted ? "volumeOff" : "volume"}
          size={16}
          color={colors.paper}
        />
      </Pressable>
    </Pressable>
  );
}

export function InstagramReelCard({
  url,
  messageId,
  maxWidth,
  onLongPress,
}: InstagramReelCardProps) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const inViewport = useVideoInViewport(messageId);
  const policy = useAutoDownloadPolicy();
  const network = useNetworkSnapshot();
  const autoDownload = autoDownloadAllowed(policy, network);
  const screenFocused = useIsFocused();
  const { accounts } = useAccounts();
  const account = useMemo(() => pickInstagramAccount(accounts), [accounts]);

  const [preview, setPreview] = useState<LinkPreview | null>(() =>
    getCachedLinkPreview(url),
  );
  const [previewFailed, setPreviewFailed] = useState(false);
  const [manualPreview, setManualPreview] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const allowPreviewFetch = shouldAutoLoadLinkPreview(policy, network, {
    visible: inViewport,
    manual: manualPreview,
  });

  const [phase, setPhase] = useState<"idle" | "loading" | "error" | "ready">(
    "idle",
  );
  const [errorKind, setErrorKind] = useState<InstagramReelErrorKind | null>(
    null,
  );
  const [media, setMedia] = useState<InlineInstagramMedia | null>(null);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!allowPreviewFetch || preview || previewFailed) return;
    const controller = new AbortController();
    let mounted = true;
    fetchLinkPreview(url, controller.signal)
      .then((next) => {
        if (!mounted) return;
        setPreview(next);
      })
      .catch(() => {
        if (!mounted || controller.signal.aborted) return;
        setPreviewFailed(true);
      });
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [allowPreviewFetch, preview, previewFailed, url]);

  useEffect(
    () => () => {
      requestRef.current?.abort();
    },
    [],
  );

  const start = useCallback(() => {
    if (phase === "loading") return;
    if (!account) {
      setErrorKind("personal-session");
      setPhase("error");
      return;
    }
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setErrorKind(null);
    setPlaybackFailed(false);
    setPhase("loading");
    api
      .instagramMedia(url, account.id, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setMedia(next);
        setPhase("ready");
        // Single-video reels keep playing inline as before; photo posts and
        // carousels open the dedicated post viewer (which swipes only through
        // this post's own media list).
        if (!(videoModule && instagramMediaIsSingleVideo(next))) {
          setViewerOpen(true);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setErrorKind(instagramReelErrorKind(error));
        setPhase("error");
      });
  }, [account, phase, url]);

  const handlePlaybackFailed = useCallback(() => {
    setPlaybackFailed(true);
  }, []);

  const posterSource: PosterSource = useMemo(() => {
    if (!autoDownload) return null;
    if (media?.thumbnailUrl) return { uri: media.thumbnailUrl };
    if (!imageFailed && preview?.image_url) {
      return linkPreviewImageSource(preview.image_url);
    }
    return null;
  }, [autoDownload, imageFailed, media, preview]);

  const faviconSource = useMemo(
    () =>
      faviconFailed || !autoDownload || !preview?.favicon_url
        ? null
        : linkPreviewImageSource(preview.favicon_url),
    [autoDownload, faviconFailed, preview],
  );

  const width = Math.max(80, Math.min(CARD_WIDTH, maxWidth));
  let basicHost = url;
  try {
    basicHost = new URL(url).hostname.replace(/^www\./i, "") || url;
  } catch {
    basicHost = url;
  }
  const siteName = media
    ? `@${media.author}`
    : (preview?.site_name ?? basicHost);
  const title =
    preview?.title ??
    (media?.caption.trim()
      ? media.caption.trim()
      : preview
        ? siteName
        : url);
  const mediaCaption = media?.caption.trim() ?? "";
  const description =
    mediaCaption && mediaCaption !== title
      ? mediaCaption
      : preview?.description && preview.description !== title
        ? preview.description
        : null;
  const open = preview?.final_url || preview?.url || url;
  const openLink = () => {
    void Linking.openURL(open).catch(() => undefined);
  };

  const shareLink = async () => {
    const payload = buildLinkSharePayload({
      url: open,
      title: title === open ? "" : title,
      description,
    });
    if (!payload) return;
    try {
      await shareText(payload);
      setShareNote(null);
    } catch {
      try {
        await Clipboard.setStringAsync(open);
        setShareNote(t("share.copied"));
      } catch {
        setShareNote(t("share.failed"));
      }
    }
  };

  const isSingleVideo = instagramMediaIsSingleVideo(media);
  const canInlinePlay = videoModule !== null && !playbackFailed;
  const errorText = errorKind ? t(errorCopyKey(errorKind)) : null;
  const showPlayer =
    phase === "ready" &&
    media !== null &&
    canInlinePlay &&
    videoModule !== null &&
    isSingleVideo;
  const hasVideoSlide =
    media?.media.some((entry) => entry.type === "video") ?? true;

  let overlayCopy: string | null = null;
  if (phase === "loading") overlayCopy = t("reels.loading");
  else if (phase === "error" && errorText) overlayCopy = errorText;
  else if (playbackFailed) overlayCopy = t("reels.playbackFailed");
  else if (!videoModule) overlayCopy = t("reels.openLink");

  let posterLabel = t("reels.play");
  if (phase === "loading") posterLabel = t("reels.loading");
  else if (phase === "error" && errorText) posterLabel = errorText;
  else if (!canInlinePlay) posterLabel = t("reels.openLink");

  const onPosterPress = () => {
    if (phase === "loading") return;
    if (phase === "idle" || phase === "error") setManualPreview(true);
    if (phase === "error") {
      start();
      return;
    }
    if (phase === "ready") {
      if (showPlayer) return;
      setViewerOpen(true);
      return;
    }
    start();
  };

  return (
    <>
    <View style={[styles.card, { width }]}>
      <View style={styles.imageFrame}>
        {showPlayer && media && videoModule ? (
          <InlineReelPlayer
            video={videoModule}
            media={media}
            playbackId={`inline-instagram-reel:${messageId}`}
            inViewport={inViewport}
            screenFocused={screenFocused}
            posterSource={posterSource}
            label={title}
            onFailed={handlePlaybackFailed}
            onLongPress={onLongPress}
          />
        ) : (
          <Pressable
            onPress={onPosterPress}
            onLongPress={onLongPress}
            delayLongPress={350}
            accessibilityRole="button"
            accessibilityLabel={posterLabel}
            style={StyleSheet.absoluteFill}
          >
            {posterSource ? (
              <Image
                source={posterSource}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                transition={reduced ? 0 : 180}
                recyclingKey={url}
                onError={() => setImageFailed(true)}
                accessible={false}
              />
            ) : (
              <View style={styles.posterFallback}>
                <Icon name="video" size={22} color={colors.muted} />
              </View>
            )}

            {phase === "loading" ? (
              <View style={styles.statusOverlay} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.paper} />
                <AppText
                  variant="micro"
                  color={colors.paper}
                  style={styles.statusText}
                >
                  {overlayCopy}
                </AppText>
              </View>
            ) : overlayCopy ? (
              <View style={styles.statusOverlay} pointerEvents="none">
                <AppText
                  variant="micro"
                  color={colors.paper}
                  numberOfLines={3}
                  style={styles.statusText}
                >
                  {overlayCopy}
                </AppText>
                {phase === "error" ? (
                  <AppText
                    variant="micro"
                    color={colors.paper}
                    style={styles.statusText}
                  >
                    {t("reels.retry")}
                  </AppText>
                ) : null}
              </View>
            ) : (
              <View style={styles.centerOverlay} pointerEvents="none">
                <View style={styles.playBadge}>
                  <Icon
                    name={hasVideoSlide ? "play" : "image"}
                    size={22}
                    color={colors.paper}
                  />
                </View>
              </View>
            )}
          </Pressable>
        )}

        <Pressable
          onPress={(event) => {
            event.stopPropagation();
            void shareLink();
          }}
          onLongPress={onLongPress}
          delayLongPress={350}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("common.share")}
          style={styles.shareButton}
        >
          <Icon name="share" size={15} color={colors.paper} />
        </Pressable>
        <Pressable
          onPress={(event) => {
            event.stopPropagation();
            openLink();
          }}
          onLongPress={onLongPress}
          delayLongPress={350}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("reels.openLink")}
          style={styles.openButton}
        >
          <Icon name="link" size={15} color={colors.paper} />
        </Pressable>
      </View>

      <Pressable
        onPress={() => {
          if (phase === "loading") return;
          if (phase === "idle" || phase === "error") {
            setManualPreview(true);
            start();
            return;
          }
          if (media) setViewerOpen(true);
        }}
        onLongPress={onLongPress}
        delayLongPress={350}
        accessibilityRole="link"
        accessibilityLabel={t("a11y.linkPreviewOpen", { title })}
        accessibilityHint={t("a11y.linkPreviewHint")}
        style={({ pressed }) => [
          styles.body,
          pressed ? styles.pressed : null,
        ]}
      >
        <View style={styles.siteRow}>
          {faviconSource ? (
            <Image
              source={faviconSource}
              style={styles.favicon}
              contentFit="cover"
              transition={0}
              recyclingKey={faviconSource.uri}
              onError={() => setFaviconFailed(true)}
              accessible={false}
            />
          ) : (
            <View style={styles.faviconFallback}>
              <AppText
                variant="micro"
                color={colors.text}
                style={styles.faviconLetter}
              >
                {(media ? media.author : siteName.trim())
                  .slice(0, 1)
                  .toUpperCase() || "•"}
              </AppText>
            </View>
          )}
          <AppText
            variant="micro"
            color={colors.muted}
            numberOfLines={1}
            style={styles.siteName}
          >
            {siteName}
          </AppText>
        </View>
        <AppText
          variant="body"
          color={colors.text}
          numberOfLines={2}
          style={styles.title}
        >
          {title}
        </AppText>
        {description ? (
          <AppText
            variant="micro"
            color={colors.muted}
            numberOfLines={2}
            style={styles.description}
          >
            {description}
          </AppText>
        ) : null}
        {shareNote ? (
          <AppText variant="micro" color={colors.muted}>
            {shareNote}
          </AppText>
        ) : null}
      </Pressable>
    </View>
    {viewerOpen ? (
      <InstagramPostViewer
        visible
        url={url}
        initialMedia={media}
        refreshInitialMedia={isSingleVideo}
        onClose={() => {
          setViewerOpen(false);
          setMedia(null);
          setPhase("idle");
          setErrorKind(null);
        }}
      />
    ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 4,
    borderRadius: radius.card,
    overflow: "hidden",
    backgroundColor: colors.raised,
    borderWidth: rules.line,
    borderColor: colors.edge,
  },
  pressed: { opacity: 0.88 },
  imageFrame: {
    width: "100%",
    aspectRatio: IMAGE_ASPECT_RATIO,
    backgroundColor: colors.surface,
  },
  posterFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  centerOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  statusOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  statusText: { textAlign: "center", lineHeight: 15 },
  playBadge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  muteButton: {
    position: "absolute",
    left: 8,
    bottom: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  openButton: {
    position: "absolute",
    right: 8,
    top: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
    zIndex: 2,
  },
  shareButton: {
    position: "absolute",
    right: 44,
    top: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
    zIndex: 2,
  },
  body: {
    paddingHorizontal: space.sm + 2,
    paddingVertical: 8,
    gap: 3,
  },
  siteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  favicon: {
    width: 14,
    height: 14,
    borderRadius: 4,
    backgroundColor: colors.surface,
  },
  faviconFallback: {
    width: 14,
    height: 14,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.skeleton,
  },
  faviconLetter: {
    fontSize: 9,
    lineHeight: 11,
    fontFamily: fonts.uiSemibold,
  },
  siteName: {
    flex: 1,
    letterSpacing: 0.1,
  },
  title: {
    fontFamily: fonts.uiSemibold,
    fontSize: 13.5,
    lineHeight: 18,
  },
  description: {
    lineHeight: 15,
  },
});
