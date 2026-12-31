/**
 * Experimental mixed feed view: Instagram and curated TikTok links share one
 * FlashList, one cache path and one mixing algorithm.
 *
 * Actions: like/unlike with optimistic updates and local overrides (Instagram
 * only; TikTok has no like API), send the post link to a chat, save media to
 * the phone (Instagram only; TikTok oEmbed is poster-only), open in the
 * platform and hide a post. Gestures: swipe right likes on Instagram, swipe
 * left advances to the next card, double-tap media likes on Instagram,
 * long-press opens the post action sheet.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Image } from "expo-image";
import {
  FlashList,
  useRecyclingState,
  type FlashListRef,
} from "@shopify/flash-list";
import { useIsFocused, useRouter } from "expo-router";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ExperimentalReels, ExperimentalReelsTopOverlay } from "@/components/experimental/experimental-reels";
import { ExperimentalStoriesTray } from "@/components/experimental/experimental-stories-tray";
import { ExperimentalStoriesViewer } from "@/components/experimental/experimental-stories-viewer";
import { PostActionsSheet, type PostActionItem } from "@/components/feed/post-actions-sheet";
import { SendToChatSheet } from "@/components/feed/send-to-chat-sheet";
import { FullscreenVideo } from "@/components/video-player";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Segmented } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Sheet } from "@/components/ui/sheet";
import { api, getApiBaseUrl, getApiToken } from "@/lib/api";
import type { FeedDownloadPolicy } from "@/lib/device-prefs";
import {
  applyLikeIntent,
  beginLikeRequest,
  classifyFeedActionError,
  createLikeRequestState,
  effectiveLikeState,
  likeAccessibilityLabel,
  feedActionErrorKey,
  feedLikeMediaId,
  feedOpenActionLabelKey,
  feedOpenFailedKey,
  feedPermalink,
  feedPlatformActionCapabilities,
  feedSendText,
  isRetryableFeedActionError,
  putFeedLikeOverride,
  settleLikeRequest,
  type FeedLikeMap,
  type FeedLikeOverride,
  type LikeRequestOutcome,
  type LikeRequestState,
} from "@/lib/feed-actions";
import { buildFeedSharePayload, shareText } from "@/lib/share";
import {
  feedMediaAspect,
  feedPlatformLabelKey,
  feedPostKey,
  mergeFeedPosts,
  withFreshAuthorAvatars,
  withFreshFeedMedia,
  type FeedPost,
  type FeedPostMedia,
  type FeedPlatform,
} from "@/lib/experimental-feed";
import {
  mediaPlaybackUrlCandidates,
  resolveMediaPlaybackSource,
} from "@/lib/media-playback";
import {
  canonicalSeenKey,
  feedSeenKey,
  keepWatchedReels,
  touchSeenKey,
  UNSEEN_PAGE_BUDGET,
  unseenReels,
} from "@/lib/feed-seen";
import { createReelSeenReporter } from "@/lib/reel-seen-report";
import {
  CommentsSheet,
  type CommentsTarget,
} from "@/components/feed/comments-sheet";
import { useImageRetry } from "@/lib/use-image-retry";
import {
  createFeedSourceForPlatform,
  loadFeedPageWithCache,
  type FeedSource,
  type InstagramFeedKind,
} from "@/lib/experimental-feed-source";
import {
  knownCountLabel,
  INSTAGRAM_SESSION_EXPIRED,
  instagramFeedError,
  instagramRelativeTime,
} from "@/lib/experimental-instagram";
import {
  getFeedCacheGeneration,
  feedCacheKey,
  feedHiddenStorageKey,
  FEED_HIDDEN_LIMIT,
  mergeFeedKeys,
  readFeedCacheEntry,
  readFeedFeedbackState,
  readFeedHidden,
  readFeedLikes,
  readFeedStoriesCache,
  readStoriesSeen,
  subscribeFeedCacheCleared,
  writeFeedCacheEntry,
  writeFeedFeedbackState,
  writeFeedHidden,
  writeFeedLikes,
  writeFeedStoriesCache,
  writeStoriesSeen,
} from "@/lib/feed-cache";
import {
  firstUnseenStoryUserIndex,
  isStoryUserSeen,
  markStoriesSeen,
  storyStartPosition,
  type StoriesSeenMap,
  type StoryPosition,
} from "@/lib/instagram-stories";
import type { InstagramStoriesTrayItem } from "@/lib/types";
import {
  FEED_DOUBLE_TAP_WINDOW_MS,
  FEED_SWIPE_ACTIVE_X,
  FEED_SWIPE_FAIL_Y,
  FEED_SWIPE_LIKE_DISTANCE,
  FEED_SWIPE_SKIP_DISTANCE,
  FEED_TAP_OPEN_DELAY_MS,
  feedSwipeStrength,
  resolveFeedSwipe,
} from "@/lib/feed-gestures";
import {
  getCachedFeedMedia,
  pinFeedMedia,
  prefetchFeedPostMedia,
  saveFeedPostMedia,
  setFeedMediaDownloadContext,
  useFeedMediaUri,
} from "@/lib/feed-media-store";
import { feedDownloadAllowed } from "@/lib/feed-media-cache";
import { resetGalleryPermission } from "@/lib/auto-save";
import { tiktokUrlSetKey } from "@/lib/tiktok-feed";
import {
  createFeedSessionSeed,
  mergeRefreshedMix,
  mixFeedPosts,
  type FeedMode,
} from "@/lib/feed-mix";
import { createDoubleTapDetector } from "@/lib/double-tap";
import {
  centerOfFlyingLikeRect,
  fireFlyingLike,
  flyingLikeDistance,
  FLYING_LIKE_MIN_DISTANCE,
  isValidFlyingLikePoint,
  type FlyingLikePoint,
} from "@/lib/flying-like";
import { measureViewInWindow, type Measurable } from "@/lib/measure-view";
import { formatDuration, initials } from "@/lib/format";
import { tapLight, tapMedium, success, warn } from "@/lib/haptics";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import { useI18n } from "@/lib/i18n";
import { translateCurrent } from "@/lib/i18n/locales";
import { motion } from "@/lib/motion";
import {
  colors,
  fonts,
  radius,
  rules,
  space,
  type as scale,
} from "@/lib/theme";
import type { UpdateNetwork } from "@/lib/update-network";
import { useNetworkSnapshot } from "@/lib/use-auto-download";

interface FeedViewerSelection {
  post: FeedPost;
  media: FeedPostMedia;
}

interface FeedViewToken {
  isViewable?: boolean;
  item?: FeedPost | null;
}

const IMPRESSION_VIEW_MS = 2000;

/** One reporter for the app run, so reopening the feed never reports twice. */
const reelSeenReporter = createReelSeenReporter((accountId, mediaIds) =>
  api.instagramMediaSeen(accountId, mediaIds),
);
const FEED_VIEWABILITY = { itemVisiblePercentThreshold: 50 };
const ACTION_TOAST_MS = 3500;
const ACTION_ERROR_TOAST_MS = 6500;

interface FeedToast {
  message: string;
  tone: "ok" | "error" | "plain";
  actionLabel?: string;
  onAction?: () => void;
}

function pointFromFeedEvent(
  event?: GestureResponderEvent,
): FlyingLikePoint | null {
  const native = event?.nativeEvent;
  if (!native) return null;
  const point = { x: native.pageX, y: native.pageY };
  return isValidFlyingLikePoint(point) ? point : null;
}

function useFeedMediaPress({
  onOpen,
  onLike,
  onLongPress,
}: {
  onOpen: () => void;
  onLike?: (point: FlyingLikePoint | null) => void;
  onLongPress: () => void;
}): {
  onPress: (event?: GestureResponderEvent) => void;
  onPressIn: () => void;
  onLongPress: () => void;
} {
  const detectorRef = useRef(createDoubleTapDetector(FEED_DOUBLE_TAP_WINDOW_MS));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const consumedRef = useRef(false);
  const callbacksRef = useRef({ onOpen, onLike, onLongPress });
  callbacksRef.current = { onOpen, onLike, onLongPress };

  const cancelPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelPending(), [cancelPending]);

  const onPressIn = useCallback(() => {
    consumedRef.current = false;
  }, []);

  const onPress = useCallback(
    (event?: GestureResponderEvent) => {
      if (consumedRef.current) {
        consumedRef.current = false;
        detectorRef.current.reset();
        return;
      }
      const onLike = callbacksRef.current.onLike;
      if (onLike && detectorRef.current.register(Date.now())) {
        cancelPending();
        onLike(pointFromFeedEvent(event));
        return;
      }
      cancelPending();
      if (!onLike) {
        // Double-tap likes are not available (TikTok): open immediately.
        callbacksRef.current.onOpen();
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        callbacksRef.current.onOpen();
      }, FEED_TAP_OPEN_DELAY_MS);
    },
    [cancelPending],
  );

  const handleLongPress = useCallback(() => {
    consumedRef.current = true;
    cancelPending();
    detectorRef.current.reset();
    callbacksRef.current.onLongPress();
  }, [cancelPending]);

  return { onPress, onPressIn, onLongPress: handleLongPress };
}

function mediaAccessibilityLabel(
  post: FeedPost,
  media: FeedPostMedia,
  index: number,
  total: number,
): string {
  const kind =
    media.kind === "video"
      ? translateCurrent("media.kind.video")
      : translateCurrent("media.kind.photo");
  const position =
    total > 1
      ? translateCurrent("experimental.mediaPosition", {
          index: index + 1,
          total,
        })
      : "";
  const duration =
    media.kind === "video" ? formatDuration(media.durationMs ?? null) : "";
  return translateCurrent("experimental.mediaLabel", {
    kind,
    position,
    username: post.author.username,
    duration: duration ? `, ${duration}` : "",
  });
}

function MediaArtwork({
  media,
  downloadPolicy,
  network,
  visible,
}: {
  media: FeedPostMedia;
  downloadPolicy: FeedDownloadPolicy;
  network: UpdateNetwork;
  visible: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const isVideo = media.kind === "video";
  const policyAllowsLoad = feedDownloadAllowed(downloadPolicy, network);
  const photoProxy =
    !isVideo && media.streamUrl
      ? resolveMediaPlaybackSource(media, {
          baseUrl: getApiBaseUrl(),
          token: getApiToken(),
          kind: "photo",
        })?.uri ?? null
      : null;
  const remotePosterUri = photoProxy ?? media.url;
  const autoCache =
    visible && policyAllowsLoad && Boolean(remotePosterUri);
  const localUri = useFeedMediaUri(remotePosterUri, "photo", { autoCache });
  const [manualLoad, setManualLoad] = useState(false);
  useEffect(() => {
    setManualLoad(false);
  }, [media.id, remotePosterUri]);
  const canLoadRemote = Boolean(remotePosterUri);
  const posterUri =
    localUri ??
    (canLoadRemote && (policyAllowsLoad || manualLoad) ? remotePosterUri : null);
  const duration = isVideo ? formatDuration(media.durationMs) : "";

  if (!posterUri) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.mediaFallback]}>
        <Icon
          name={isVideo ? "video" : "image"}
          size={30}
          color={colors.muted}
        />
        {duration ? (
          <View style={styles.durationPill}>
            <AppText variant="micro" color={colors.text}>
              {duration}
            </AppText>
          </View>
        ) : null}
        {canLoadRemote && !policyAllowsLoad && !manualLoad ? (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={(event) => {
              event.stopPropagation?.();
              setManualLoad(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={translateCurrent("media.open")}
          >
            <View style={styles.mediaManualLoad}>
              <Icon name="download" size={18} color={colors.ink} />
            </View>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <>
      <Image
        source={{ uri: posterUri }}
        style={[StyleSheet.absoluteFill, styles.mediaImage]}
        contentFit="cover"
        transition={reducedMotion ? 0 : motion.duration.quick}
        accessibilityIgnoresInvertColors
      />
      {isVideo ? (
        <>
          <View style={styles.playOverlay} pointerEvents="none">
            <View style={styles.playBadge}>
              <Icon name="play" size={24} color={colors.ground} />
            </View>
          </View>
          {duration ? (
            <View style={styles.durationPill} pointerEvents="none">
              <AppText variant="micro" color={colors.text}>
                {duration}
              </AppText>
            </View>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function SingleMedia({
  post,
  media,
  cardWidth,
  visible,
  downloadPolicy,
  network,
  likeEnabled,
  onOpenMedia,
  onOpenActions,
  onLike,
}: {
  post: FeedPost;
  media: FeedPostMedia;
  cardWidth: number;
  visible: boolean;
  downloadPolicy: FeedDownloadPolicy;
  network: UpdateNetwork;
  likeEnabled: boolean;
  onOpenMedia: (post: FeedPost, media: FeedPostMedia) => void;
  onOpenActions: (post: FeedPost) => void;
  onLike: (
    post: FeedPost,
    desired: boolean,
    from?: FlyingLikePoint | null,
  ) => boolean;
}) {
  const aspect = feedMediaAspect(media);
  const press = useFeedMediaPress({
    onOpen: () => onOpenMedia(post, media),
    onLike: likeEnabled
      ? (point) => {
          if (onLike(post, true, point)) tapMedium();
        }
      : undefined,
    onLongPress: () => {
      tapMedium();
      onOpenActions(post);
    },
  });
  return (
    <Pressable
      onPress={press.onPress}
      onPressIn={press.onPressIn}
      onLongPress={press.onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={mediaAccessibilityLabel(post, media, 0, 1)}
      accessibilityHint={translateCurrent("a11y.opensFullScreen")}
      style={({ pressed }) => [
        styles.mediaFrame,
        { width: cardWidth, aspectRatio: aspect },
        pressed ? styles.mediaPressed : null,
      ]}
    >
      <MediaArtwork
        media={media}
        downloadPolicy={downloadPolicy}
        network={network}
        visible={visible}
      />
    </Pressable>
  );
}

function MediaCarousel({
  post,
  media,
  cardWidth,
  visible,
  downloadPolicy,
  network,
  likeEnabled,
  onOpenMedia,
  onOpenActions,
  onLike,
}: {
  post: FeedPost;
  media: readonly FeedPostMedia[];
  cardWidth: number;
  visible: boolean;
  downloadPolicy: FeedDownloadPolicy;
  network: UpdateNetwork;
  likeEnabled: boolean;
  onOpenMedia: (post: FeedPost, media: FeedPostMedia) => void;
  onOpenActions: (post: FeedPost) => void;
  onLike: (
    post: FeedPost,
    desired: boolean,
    from?: FlyingLikePoint | null,
  ) => boolean;
}) {
  const key = feedPostKey(post);
  const [page, setPage] = useRecyclingState(0, [key]);
  const first = media[0];
  const activeMediaRef = useRef<FeedPostMedia | null>(first ?? null);
  activeMediaRef.current = first ?? null;
  const press = useFeedMediaPress({
    onOpen: () => {
      const current = activeMediaRef.current;
      if (current) onOpenMedia(post, current);
    },
    onLike: likeEnabled
      ? (point) => {
          if (onLike(post, true, point)) tapMedium();
        }
      : undefined,
    onLongPress: () => {
      tapMedium();
      onOpenActions(post);
    },
  });
  if (!first) return null;

  const count = media.length;
  const frameHeight = Math.max(
    1,
    Math.round(cardWidth / feedMediaAspect(first)),
  );
  const handleScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ): void => {
    const offset = event.nativeEvent.contentOffset.x;
    const next = Math.max(
      0,
      Math.min(count - 1, Math.round(offset / Math.max(1, cardWidth))),
    );
    setPage((current) => (current === next ? current : next));
  };
  const safePage = Math.min(page, count - 1);
  activeMediaRef.current = media[safePage] ?? first;

  return (
    <View
      style={[
        styles.carouselFrame,
        { width: cardWidth, height: frameHeight },
      ]}
    >
      <ScrollView
        key={key}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={handleScroll}
        onMomentumScrollEnd={handleScroll}
        scrollEventThrottle={16}
        style={StyleSheet.absoluteFill}
      >
        {media.map((entry, index) => {
          // Only mount the active slide and its immediate neighbors so a
          // carousel never eagerly loads every remote poster/video poster.
          const mounted = Math.abs(index - safePage) <= 1;
          return (
            <Pressable
              key={entry.id}
              onPress={press.onPress}
              onPressIn={press.onPressIn}
              onLongPress={press.onLongPress}
              delayLongPress={350}
              accessibilityRole="button"
              accessibilityLabel={mediaAccessibilityLabel(
                post,
                entry,
                index,
                count,
              )}
              accessibilityHint={translateCurrent("a11y.opensFullScreen")}
              style={({ pressed }) => [
                styles.mediaFrame,
                { width: cardWidth, height: frameHeight },
                pressed ? styles.mediaPressed : null,
              ]}
            >
              {mounted ? (
                <MediaArtwork
                  media={entry}
                  downloadPolicy={downloadPolicy}
                  network={network}
                  visible={visible && index === safePage}
                />
              ) : (
                <View style={[StyleSheet.absoluteFill, styles.mediaFallback]} />
              )}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.carouselCount} pointerEvents="none">
        <AppText variant="micro" color={colors.text}>
          {`${safePage + 1}/${count}`}
        </AppText>
      </View>

      <View style={styles.carouselDotsWrap} pointerEvents="none">
        <View style={styles.carouselDots}>
          {media.map((entry, index) => (
            <View
              key={entry.id}
              style={[
                styles.carouselDot,
                {
                  backgroundColor:
                    index === safePage ? colors.accent : colors.rule,
                },
              ]}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

interface FeedCardTargets {
  likeButton: Measurable;
  media: Measurable;
  pulse: () => void;
}

function FeedPostCard({
  post,
  cardWidth,
  visible,
  downloadPolicy,
  network,
  likeOverride,
  likeSupported,
  commentsSupported,
  onOpenComments,
  saving,
  onOpenMedia,
  onLike,
  onOpenActions,
  onSend,
  onShare,
  onSave,
  onSkip,
  registerTargets,
}: {
  post: FeedPost;
  cardWidth: number;
  visible: boolean;
  downloadPolicy: FeedDownloadPolicy;
  network: UpdateNetwork;
  likeOverride?: FeedLikeOverride;
  likeSupported: boolean;
  /** The post's source offers comments and its media id is known. */
  commentsSupported: boolean;
  onOpenComments: (post: FeedPost) => void;
  saving: boolean;
  onOpenMedia: (post: FeedPost, media: FeedPostMedia) => void;
  onLike: (post: FeedPost, desired: boolean) => boolean;
  onOpenActions: (post: FeedPost) => void;
  onSend: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onSave: (post: FeedPost) => void;
  onSkip: (post: FeedPost) => void;
  registerTargets?: (
    key: string,
    targets: FeedCardTargets | null,
  ) => void;
}) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const avatarUri = post.author.avatarUrl;
  const avatar = useImageRetry(avatarUri);
  const timestamp = useMemo(
    () => instagramRelativeTime(post.takenAt),
    [post.takenAt],
  );
  const caption = post.caption.trim();
  const authorName = post.author.displayName || post.author.username;
  const firstMedia = post.media[0];
  const hasMedia = Boolean(firstMedia);
  const capabilities = feedPlatformActionCapabilities(post.platform);
  const canLike = likeSupported && capabilities.like;
  const canSave = capabilities.save;
  const likeView = effectiveLikeState(post.likeCount, likeOverride);
  const liked = likeView.liked;
  // Without a reported count a local like must not turn into "1".
  const likes =
    post.likeCount === undefined ? null : knownCountLabel(likeView.likeCount);
  const comments = knownCountLabel(post.commentCount);
  const commentWord =
    post.commentCount === 1
      ? t("experimental.feed.commentOne")
      : t("experimental.feed.commentMany");

  useEffect(() => {
    if (!visible) return;
    prefetchFeedPostMedia(post, {
      policy: downloadPolicy,
      network,
      visible: true,
      baseUrl: getApiBaseUrl(),
      token: getApiToken(),
    });
    const releases: Array<() => void> = [];
    for (const media of post.media) {
      if (media.url) releases.push(pinFeedMedia(media.url, "photo"));
      if (media.videoUrl) releases.push(pinFeedMedia(media.videoUrl, "video"));
      if (media.streamUrl) {
        releases.push(
          pinFeedMedia(
            media.streamUrl,
            media.kind === "video" ? "video" : "photo",
          ),
        );
      }
    }
    return () => {
      for (const release of releases) release();
    };
  }, [downloadPolicy, network, post, visible]);

  const heartScale = useSharedValue(1);
  const cardKey = feedPostKey(post);
  const activeKeyRef = useRef(cardKey);
  activeKeyRef.current = cardKey;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const likeButtonRef = useRef<ComponentRef<typeof View>>(null);
  const mediaRef = useRef<ComponentRef<typeof View>>(null);
  const pulseHeartNow = useCallback(() => {
    // Reduced motion still keeps the short landing pulse: it replaces the
    // flight, so the like tap never goes unacknowledged.
    cancelAnimation(heartScale);
    heartScale.value = withSequence(
      withTiming(1.26, { duration: motion.duration.press }),
      withSpring(1, motion.spring.press),
    );
  }, [heartScale]);
  const pulseForPost = useCallback(
    (targetKey: string) => {
      if (!mountedRef.current || activeKeyRef.current !== targetKey) return;
      pulseHeartNow();
    },
    [pulseHeartNow],
  );
  useEffect(() => {
    cancelAnimation(heartScale);
    heartScale.value = 1;
  }, [cardKey, heartScale]);
  useEffect(
    () => () => {
      cancelAnimation(heartScale);
    },
    [heartScale],
  );
  const heartStyle = useAnimatedStyle(() => ({
    transform: [{ scale: heartScale.value }],
  }));
  useEffect(() => {
    if (!registerTargets) return;
    registerTargets(cardKey, {
      likeButton: likeButtonRef.current,
      media: mediaRef.current,
      pulse: () => pulseForPost(cardKey),
    });
    return () => registerTargets(cardKey, null);
  }, [canLike, cardKey, hasMedia, pulseForPost, registerTargets]);

  const triggerLike = useCallback(
    (
      targetPost: FeedPost,
      desired: boolean,
      from?: FlyingLikePoint | null,
      fallback: "media" | "button" = "media",
    ): boolean => {
      const applied = onLike(targetPost, desired);
      if (!applied || !desired) return applied;
      const targetKey = feedPostKey(targetPost);
      if (reducedMotion) {
        pulseForPost(targetKey);
        return applied;
      }
      measureViewInWindow(likeButtonRef.current, (buttonRect) => {
        if (!mountedRef.current || activeKeyRef.current !== targetKey) return;
        if (!buttonRect) {
          pulseForPost(targetKey);
          return;
        }
        const to = centerOfFlyingLikeRect(buttonRect);
        const launch = (origin: FlyingLikePoint | null) => {
          if (!mountedRef.current || activeKeyRef.current !== targetKey) return;
          if (
            !origin ||
            flyingLikeDistance(origin, to) < FLYING_LIKE_MIN_DISTANCE
          ) {
            pulseForPost(targetKey);
            return;
          }
          const reached = fireFlyingLike({
            from: origin,
            to,
            emoji: "❤️",
            onArrive: () => pulseForPost(targetKey),
          });
          if (!reached) pulseForPost(targetKey);
        };
        if (from) {
          launch(from);
          return;
        }
        if (fallback === "button") {
          // A button tap without coordinates starts and ends on the button:
          // a pulse, not a contrived zero-length flight.
          launch(to);
          return;
        }
        measureViewInWindow(mediaRef.current, (mediaRect) => {
          launch(mediaRect ? centerOfFlyingLikeRect(mediaRect) : null);
        });
      });
      return applied;
    },
    [onLike, pulseForPost, reducedMotion],
  );
  const swipedAtRef = useRef(0);
  const callbacksRef = useRef({ post, onLike: triggerLike, onSkip, canLike });
  callbacksRef.current = { post, onLike: triggerLike, onSkip, canLike };
  const translateX = useSharedValue(0);
  const likeIndicator = useSharedValue(0);
  const skipIndicator = useSharedValue(0);
  const swipeEnabled = post.media.length <= 1;
  const handleSwipeLike = useCallback(
    (absoluteX?: number, absoluteY?: number) => {
      swipedAtRef.current = Date.now();
      const current = callbacksRef.current;
      if (!current.canLike) return;
      const from =
        Number.isFinite(absoluteX) && Number.isFinite(absoluteY)
          ? { x: absoluteX as number, y: absoluteY as number }
          : undefined;
      if (current.onLike(current.post, true, from)) tapMedium();
    },
    [],
  );
  const handleSwipeSkip = useCallback(() => {
    swipedAtRef.current = Date.now();
    tapLight();
    const current = callbacksRef.current;
    current.onSkip(current.post);
  }, []);
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(swipeEnabled)
        .activeOffsetX([-FEED_SWIPE_ACTIVE_X, FEED_SWIPE_ACTIVE_X])
        .failOffsetY([-FEED_SWIPE_FAIL_Y, FEED_SWIPE_FAIL_Y])
        .onUpdate((event) => {
          "worklet";
          const motionEnabled = !reducedMotion;
          translateX.value =
            !motionEnabled || (!canLike && event.translationX > 0)
              ? 0
              : event.translationX;
          likeIndicator.value =
            motionEnabled && canLike && event.translationX > 0
              ? feedSwipeStrength(event.translationX, FEED_SWIPE_LIKE_DISTANCE)
              : 0;
          skipIndicator.value =
            motionEnabled && event.translationX < 0
              ? feedSwipeStrength(event.translationX, FEED_SWIPE_SKIP_DISTANCE)
              : 0;
        })
        .onEnd((event) => {
          "worklet";
          const intent = resolveFeedSwipe({
            translationX: event.translationX,
            translationY: event.translationY,
            velocityX: event.velocityX,
            velocityY: event.velocityY,
          });
          if (reducedMotion) {
            translateX.value = 0;
            likeIndicator.value = 0;
            skipIndicator.value = 0;
          } else {
            translateX.value = withSpring(0, motion.spring.snap);
            likeIndicator.value = withTiming(0, {
              duration: motion.duration.quick,
            });
            skipIndicator.value = withTiming(0, {
              duration: motion.duration.quick,
            });
          }
          if (intent === "like") {
            if (canLike) {
              runOnJS(handleSwipeLike)(event.absoluteX, event.absoluteY);
            }
          } else if (intent === "skip") {
            runOnJS(handleSwipeSkip)();
          }
        })
        .onFinalize((_event, accepted) => {
          "worklet";
          if (!accepted) {
            if (reducedMotion) {
              translateX.value = 0;
              likeIndicator.value = 0;
              skipIndicator.value = 0;
            } else {
              translateX.value = withSpring(0, motion.spring.snap);
              likeIndicator.value = withTiming(0, {
                duration: motion.duration.quick,
              });
              skipIndicator.value = withTiming(0, {
                duration: motion.duration.quick,
              });
            }
          }
        }),
    [
      canLike,
      handleSwipeLike,
      handleSwipeSkip,
      likeIndicator,
      reducedMotion,
      skipIndicator,
      swipeEnabled,
      translateX,
    ],
  );
  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  const likeBadgeStyle = useAnimatedStyle(() => ({
    opacity: likeIndicator.value,
    transform: [{ scale: 0.82 + likeIndicator.value * 0.18 }],
  }));
  const skipBadgeStyle = useAnimatedStyle(() => ({
    opacity: skipIndicator.value,
    transform: [{ scale: 0.82 + skipIndicator.value * 0.18 }],
  }));

  const safeOpenMedia = useCallback(
    (targetPost: FeedPost, media: FeedPostMedia) => {
      if (Date.now() - swipedAtRef.current < 400) return;
      onOpenMedia(targetPost, media);
    },
    [onOpenMedia],
  );
  const handleLongPress = useCallback(() => {
    tapMedium();
    onOpenActions(post);
  }, [onOpenActions, post]);
  const handleLikePress = useCallback(
    (event: GestureResponderEvent) => {
      if (!likeSupported) return;
      if (
        triggerLike(
          post,
          !liked,
          pointFromFeedEvent(event),
          "button",
        )
      ) {
        tapLight();
      }
    },
    [likeSupported, liked, post, triggerLike],
  );
  const handleCommentsPress = useCallback(() => {
    tapLight();
    onOpenComments(post);
  }, [onOpenComments, post]);
  const handleSendPress = useCallback(() => {
    tapLight();
    onSend(post);
  }, [onSend, post]);
  const handleSharePress = useCallback(() => {
    tapLight();
    onShare(post);
  }, [onShare, post]);
  const handleSavePress = useCallback(() => {
    if (saving) return;
    tapLight();
    onSave(post);
  }, [onSave, post, saving]);
  const handleMorePress = useCallback(() => {
    tapLight();
    onOpenActions(post);
  }, [onOpenActions, post]);

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={[styles.card, cardStyle]}>
        <Animated.View
          pointerEvents="none"
          style={[styles.swipeBadge, styles.swipeLikeBadge, likeBadgeStyle]}
        >
          <Icon name="heart" size={24} color={colors.danger} filled />
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[styles.swipeBadge, styles.swipeSkipBadge, skipBadgeStyle]}
        >
          <Icon name="chevronRight" size={24} color={colors.ink} />
        </Animated.View>

        <Pressable
          onLongPress={handleLongPress}
          delayLongPress={350}
          style={styles.cardHeader}
        >
          {avatar.visible && avatarUri ? (
            <Image
              key={avatar.attemptKey}
              source={{ uri: avatarUri }}
              style={styles.avatar}
              contentFit="cover"
              transition={reducedMotion ? 0 : motion.duration.quick}
              onError={avatar.onError}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <AppText
                variant="micro"
                color={colors.muted}
                style={styles.avatarInitials}
              >
                {initials(authorName)}
              </AppText>
            </View>
          )}

          <View style={styles.authorCopy}>
            <AppText
              variant="label"
              style={styles.authorName}
              numberOfLines={1}
            >
              {post.author.username}
            </AppText>
            {post.author.displayName &&
            post.author.displayName !== post.author.username ? (
              <AppText variant="micro" color={colors.muted} numberOfLines={1}>
                {post.author.displayName}
              </AppText>
            ) : null}
          </View>

          <View style={styles.platformPill}>
            <AppText variant="micro" color={colors.moss} numberOfLines={1}>
              {t(feedPlatformLabelKey(post.platform))}
            </AppText>
          </View>

          {timestamp ? (
            <AppText
              variant="micro"
              color={colors.muted}
              style={styles.timestamp}
              numberOfLines={1}
            >
              {timestamp}
            </AppText>
          ) : null}
        </Pressable>

        {firstMedia ? (
          <View ref={mediaRef} collapsable={false}>
            {post.media.length > 1 ? (
              <MediaCarousel
                post={post}
                media={post.media}
                cardWidth={cardWidth}
                visible={visible}
                downloadPolicy={downloadPolicy}
                network={network}
                likeEnabled={canLike}
                onOpenMedia={safeOpenMedia}
                onOpenActions={onOpenActions}
                onLike={triggerLike}
              />
            ) : (
              <SingleMedia
                post={post}
                media={firstMedia}
                cardWidth={cardWidth}
                visible={visible}
                downloadPolicy={downloadPolicy}
                network={network}
                likeEnabled={canLike}
                onOpenMedia={safeOpenMedia}
                onOpenActions={onOpenActions}
                onLike={triggerLike}
              />
            )}
          </View>
        ) : null}

        <View style={styles.cardBody}>
          {caption ? (
            <Pressable onLongPress={handleLongPress} delayLongPress={350}>
              <AppText
                variant="reading"
                color={colors.ink}
                style={styles.caption}
              >
                {post.caption}
              </AppText>
            </Pressable>
          ) : null}

          {comments !== null && !commentsSupported ? (
            <View style={styles.metaRow}>
              <View style={styles.metaItem}>
                <Icon name="chat" size={14} color={colors.muted} />
                <AppText variant="meta" color={colors.muted}>
                  {`${comments} ${commentWord}`}
                </AppText>
              </View>
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            {canLike ? (
              <Pressable
                ref={likeButtonRef}
                collapsable={false}
                accessibilityRole="button"
                accessibilityLabel={likeAccessibilityLabel(liked, likes)}
                accessibilityState={{ selected: liked }}
                onPress={handleLikePress}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed ? styles.actionPressed : null,
                ]}
              >
                <Animated.View style={heartStyle}>
                  <Icon
                    name="heart"
                    size={20}
                    color={liked ? colors.danger : colors.ink}
                    filled={liked}
                  />
                </Animated.View>
                {likes !== null ? (
                  <AppText
                    variant="meta"
                    color={liked ? colors.danger : colors.ink}
                  >
                    {likes}
                  </AppText>
                ) : null}
              </Pressable>
            ) : post.platform === "instagram" && likes !== null ? (
              <View style={styles.actionButton}>
                <Icon name="heart" size={20} color={colors.muted} />
                <AppText variant="meta" color={colors.muted}>
                  {likes}
                </AppText>
              </View>
            ) : null}

            {commentsSupported ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  comments !== null
                    ? t("experimental.comments.openCount", { count: comments })
                    : t("experimental.comments.open")
                }
                onPress={handleCommentsPress}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed ? styles.actionPressed : null,
                ]}
              >
                <Icon name="comment" size={19} color={colors.ink} />
                {comments !== null ? (
                  <AppText variant="meta" color={colors.ink}>
                    {comments}
                  </AppText>
                ) : null}
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("experimental.actions.send")}
              onPress={handleSendPress}
              style={({ pressed }) => [
                styles.actionButton,
                pressed ? styles.actionPressed : null,
              ]}
            >
              <Icon name="send" size={18} color={colors.muted} />
              <AppText variant="meta" color={colors.muted}>
                {t("experimental.actions.send")}
              </AppText>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("experimental.actions.share")}
              onPress={handleSharePress}
              style={({ pressed }) => [
                styles.actionButton,
                pressed ? styles.actionPressed : null,
              ]}
            >
              <Icon name="share" size={18} color={colors.muted} />
              <AppText variant="meta" color={colors.muted}>
                {t("common.share")}
              </AppText>
            </Pressable>

            {canSave ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("experimental.actions.save")}
                accessibilityState={{ disabled: saving, busy: saving }}
                disabled={saving}
                onPress={handleSavePress}
                style={({ pressed }) => [
                  styles.actionButton,
                  pressed ? styles.actionPressed : null,
                  saving ? styles.actionBusy : null,
                ]}
              >
                {saving ? (
                  <ActivityIndicator size="small" color={colors.muted} />
                ) : (
                  <Icon name="download" size={18} color={colors.muted} />
                )}
                <AppText variant="meta" color={colors.muted}>
                  {saving
                    ? t("experimental.actions.saving")
                    : t("experimental.actions.save")}
                </AppText>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("experimental.actions.more")}
              onPress={handleMorePress}
              style={({ pressed }) => [
                styles.actionButton,
                pressed ? styles.actionPressed : null,
              ]}
            >
              <Icon name="more" size={18} color={colors.muted} />
              <AppText variant="meta" color={colors.muted}>
                {t("experimental.actions.more")}
              </AppText>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

function FeedViewer({
  viewer,
  reducedMotion,
  chromeVisible,
  onToggleChrome,
  onClose,
  onRefreshMedia,
  onShare,
}: {
  viewer: FeedViewerSelection | null;
  reducedMotion: boolean;
  chromeVisible: boolean;
  onToggleChrome: () => void;
  onClose: () => void;
  onShare: (post: FeedPost) => void;
  onRefreshMedia?: (
    post: FeedPost,
    media: FeedPostMedia,
  ) => Promise<{ post: FeedPost; media: FeedPostMedia } | null>;
}) {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const animationType = reducedMotion ? ("none" as const) : ("fade" as const);
  const post = viewer?.post ?? null;
  const media = viewer?.media ?? null;
  const viewerKey =
    post && media ? `${feedPostKey(post)}:${media.id}` : "";
  const baseUrl = getApiBaseUrl();
  const token = getApiToken();
  const mediaUrl =
    media && media.kind !== "video" && media.streamUrl
      ? resolveMediaPlaybackSource(media, { baseUrl, token, kind: "photo" })
          ?.uri ?? media.url
      : media?.url ?? null;
  const videoSource =
    media && media.kind === "video"
      ? resolveMediaPlaybackSource(media, { baseUrl, token, kind: "video" })
      : null;
  const rawVideoUri = videoSource?.uri ?? null;
  const videoCandidates =
    media && media.kind === "video"
      ? mediaPlaybackUrlCandidates(media, { baseUrl, kind: "video" })
      : [];
  const videoCandidatesKey = videoCandidates.join("|");
  const [resolved, setResolved] = useState<{
    key: string;
    poster: string | null;
    video: string | null;
  } | null>(null);

  // Resolve cached copies before mounting the video/photo so an offline open
  // starts on the local file and never swaps the URI mid-playback.
  useEffect(() => {
    if (!viewerKey) {
      setResolved(null);
      return;
    }
    let cancelled = false;
    setResolved(null);
    const posterPromise = mediaUrl
      ? getCachedFeedMedia(mediaUrl, "photo").catch(() => null)
      : Promise.resolve(null);
    const videoPromise = (async () => {
      for (const candidate of videoCandidates) {
        const hit = await getCachedFeedMedia(candidate, "video").catch(
          () => null,
        );
        if (hit) return hit;
      }
      return null;
    })();
    void Promise.all([posterPromise, videoPromise])
      .then(([poster, video]) => {
        if (!cancelled) setResolved({ key: viewerKey, poster, video });
      })
      .catch(() => {
        if (!cancelled) {
          setResolved({ key: viewerKey, poster: null, video: null });
        }
      });
    return () => {
      cancelled = true;
    };
    // videoCandidates is represented by the joined key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaUrl, rawVideoUri, videoCandidatesKey, viewerKey]);

  useEffect(() => {
    if (!viewerKey) return;
    const releases: Array<() => void> = [];
    if (mediaUrl) releases.push(pinFeedMedia(mediaUrl, "photo"));
    if (rawVideoUri) releases.push(pinFeedMedia(rawVideoUri, "video"));
    if (media?.streamUrl) {
      releases.push(
        pinFeedMedia(
          media.streamUrl,
          media.kind === "video" ? "video" : "photo",
        ),
      );
    }
    return () => {
      for (const release of releases) release();
    };
  }, [media?.kind, media?.streamUrl, mediaUrl, rawVideoUri, viewerKey]);

  const resolvedReady =
    resolved && resolved.key === viewerKey ? resolved : null;
  const posterUri = resolvedReady ? (resolvedReady.poster ?? mediaUrl) : null;
  const poster = posterUri ? { uri: posterUri } : null;
  const videoUri = resolvedReady ? (resolvedReady.video ?? rawVideoUri) : null;
  const videoHeaders =
    videoUri && !resolvedReady?.video && !videoUri.startsWith("file:")
      ? videoSource?.headers
      : undefined;
  const label =
    post && media
      ? mediaAccessibilityLabel(post, media, 0, 1)
      : translateCurrent("experimental.instagramMedia");

  return (
    <Modal
      visible={viewer !== null}
      transparent
      animationType={animationType}
      onRequestClose={onClose}
      statusBarTranslucent
      presentationStyle="overFullScreen"
    >
      <GestureHandlerRootView style={styles.viewerRoot}>
        {post && media ? (
          !resolvedReady ? (
            <>
              <View style={styles.viewerUnavailable}>
                <ActivityIndicator size="small" color={colors.text} />
                <AppText variant="meta" color={colors.text}>
                  {t("media.loading")}
                </AppText>
              </View>
              <IconButton
                icon="share"
                label={t("experimental.actions.share")}
                color={colors.text}
                onPress={() => post && onShare(post)}
                style={[
                  styles.viewerShare,
                  { top: insets.top + space.xs },
                ]}
              />
              <IconButton
                icon="close"
                label={t("common.close")}
                color={colors.text}
                onPress={onClose}
                style={[styles.viewerClose, { top: insets.top + space.xs }]}
              />
            </>
          ) : videoUri ? (
            <>
              <FullscreenVideo
                id={`${feedPostKey(post)}:${media.id}`}
                uri={videoUri}
                headers={videoHeaders}
                poster={poster}
                label={label}
                active
                chromeVisible={chromeVisible}
                onToggleChrome={onToggleChrome}
                onDismiss={onClose}
                controlsBottom={insets.bottom + space.xl}
                onRetry={
                  onRefreshMedia
                    ? async () => {
                        await onRefreshMedia(post, media);
                      }
                    : undefined
                }
              />
              {chromeVisible ? (
                <View
                  style={[
                    styles.viewerBar,
                    { paddingTop: insets.top + space.xs },
                  ]}
                >
                  <View style={styles.viewerBarCopy} pointerEvents="none">
                    <AppText
                      variant="body"
                      color={colors.text}
                      numberOfLines={1}
                    >
                      {post.author.username}
                    </AppText>
                    <AppText
                      variant="micro"
                      color={colors.text}
                      numberOfLines={1}
                    >
                      {t("experimental.feed.video")}
                    </AppText>
                  </View>
                  <IconButton
                    icon="share"
                    label={t("experimental.actions.share")}
                    color={colors.text}
                    onPress={() => post && onShare(post)}
                  />
                  <IconButton
                    icon="close"
                    label={t("common.close")}
                    color={colors.text}
                    onPress={onClose}
                  />
                </View>
              ) : null}
            </>
          ) : (
            <>
              {poster ? (
                <Image
                  source={poster}
                  style={StyleSheet.absoluteFill}
                  contentFit="contain"
                  transition={reducedMotion ? 0 : motion.duration.quick}
                  accessibilityIgnoresInvertColors
                  accessibilityLabel={label}
                />
              ) : (
                <View style={styles.viewerUnavailable}>
                  <Icon
                    name={media.kind === "video" ? "video" : "image"}
                    size={32}
                    color={colors.text}
                  />
                  <AppText variant="body" color={colors.text}>
                    {t("experimental.feed.noPreview")}
                  </AppText>
                </View>
              )}
              <IconButton
                icon="close"
                label={t("common.close")}
                color={colors.text}
                onPress={onClose}
                style={[styles.viewerClose, { top: insets.top + space.xs }]}
              />
            </>
          )
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

export function ExperimentalFeedView({
  accountId,
  platforms,
  accountCanLike,
  instagramKind,
  onInstagramKindChange,
  onBack,
  onOpenTikTokChats,
  storiesSelfPk,
}: {
  accountId: string | null;
  platforms: FeedPlatform[];
  /** Account capabilities/source allow likes (personal IG user session). */
  accountCanLike?: boolean;
  /** Lifted so the feed screen can hide its header for full-bleed Reels. */
  instagramKind: InstagramFeedKind;
  onInstagramKindChange: (kind: InstagramFeedKind) => void;
  onBack?: () => void;
  onOpenTikTokChats?: () => void;
  /** Linked Instagram account pk, for the "Your story" label. */
  storiesSelfPk?: string | null;
}) {
  const router = useRouter();
  const isFocused = useIsFocused();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const cardWidth = Math.max(1, windowWidth);
  const reducedMotion = useReducedMotion();
  const platformKey = platforms.join(",");
  const hasInstagramPlatform = platforms.includes("instagram");
  const hasTikTokPlatform = platforms.includes("tiktok");
  const likesAccountSupported = accountCanLike ?? Boolean(accountId);

  const devicePrefs = useDevicePrefs();
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );
  const isReels = instagramKind === "reels";
  const [mode, setMode] = useState<FeedMode>(
    () => devicePrefs.experimentalFeedMode,
  );
  const modeRef = useRef<FeedMode>(mode);
  modeRef.current = mode;
  const [items, setItems] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  /** Reels: everything the sources offered was already seen. */
  const [caughtUp, setCaughtUp] = useState(false);
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(
    null,
  );
  const [viewer, setViewer] = useState<FeedViewerSelection | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [likes, setLikes] = useState<FeedLikeMap>({});
  const [likeUnsupported, setLikeUnsupported] = useState(false);
  const [savingKeys, setSavingKeys] = useState<Set<string>>(() => new Set());
  const [visibleKeys, setVisibleKeys] = useState<Set<string>>(() => new Set());
  const [sendTarget, setSendTarget] = useState<FeedPost | null>(null);
  const [actionsPost, setActionsPost] = useState<FeedPost | null>(null);
  const [commentsTarget, setCommentsTarget] = useState<CommentsTarget | null>(
    null,
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [toast, setToast] = useState<FeedToast | null>(null);
  const [storiesTray, setStoriesTray] = useState<InstagramStoriesTrayItem[]>(
    [],
  );
  const [storiesSeen, setStoriesSeen] = useState<StoriesSeenMap>({});
  const [storiesLoading, setStoriesLoading] = useState(false);
  const [storiesViewer, setStoriesViewer] = useState<{
    position: StoryPosition;
    openKey: number;
  } | null>(null);
  const downloadPolicy = devicePrefs.experimentalFeedDownloadPolicy;
  const tiktokUrls = devicePrefs.experimentalTikTokUrls;
  const tiktokUrlsKey = tiktokUrlSetKey(tiktokUrls);
  const tiktokEmpty = hasTikTokPlatform && tiktokUrls.length === 0;
  const network = useNetworkSnapshot();

  useEffect(() => {
    setFeedMediaDownloadContext(downloadPolicy, network);
  }, [downloadPolicy, network]);

  const seedRef = useRef(createFeedSessionSeed());
  const sourcesRef = useRef<FeedSource[]>([]);
  const poolByPlatformRef = useRef(new Map<FeedPlatform, FeedPost[]>());
  const cursorsRef = useRef(new Map<FeedPlatform, string | null>());
  const displayRef = useRef<FeedPost[]>([]);
  const listRef = useRef<FlashListRef<FeedPost>>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const impressionsRef = useRef<Set<string>>(new Set());
  /** Watched for two seconds since this screen opened. */
  const reportedRef = useRef<Set<string>>(new Set());
  const hiddenKeysRef = useRef<Set<string>>(new Set());
  const hiddenStoreRef = useRef<string[]>([]);
  const hiddenLoadedRef = useRef(false);
  const feedbackLoadedRef = useRef(false);
  const feedbackDirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewableRef = useRef<Map<string, FeedPost>>(new Map());
  /** Seen before this list was loaded; Reels leaves these out. */
  const excludedRef = useRef<ReadonlySet<string>>(new Set());
  const isReelsRef = useRef(false);
  isReelsRef.current = isReels;
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const firstViewableKeyRef = useRef<string | null>(null);
  const impressionTimersRef = useRef<
    Map<string, ReturnType<typeof setTimeout>>
  >(new Map());
  const likesRef = useRef<FeedLikeMap>({});
  const likeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const likesDirtyRef = useRef(false);
  const likeRequestsRef = useRef(new Map<string, LikeRequestState>());
  const likeUnsupportedRef = useRef(false);
  const likeGenerationRef = useRef(0);
  const savingRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSendRef = useRef<FeedPost | null>(null);
  const pendingShareRef = useRef<FeedPost | null>(null);
  const pendingLikeRef = useRef<FeedPost | null>(null);
  const cardTargetsRef = useRef(new Map<string, FeedCardTargets>());
  const storiesTrayRef = useRef<InstagramStoriesTrayItem[]>([]);
  const storiesSeenRef = useRef<StoriesSeenMap>({});
  const storiesSeenLoadedRef = useRef(false);
  const storiesAbortRef = useRef<AbortController | null>(null);
  const storiesRequestRef = useRef(0);
  const storiesOpenKeyRef = useRef(0);
  const registerCardTargets = useCallback(
    (key: string, targets: FeedCardTargets | null) => {
      if (targets) cardTargetsRef.current.set(key, targets);
      else cardTargetsRef.current.delete(key);
    },
    [],
  );
  const applyLikeRef = useRef<(post: FeedPost, desired: boolean) => boolean>(
    () => false,
  );
  const sendLikeRef = useRef<
    (
      key: string,
      post: FeedPost,
      mediaId: string,
      target: boolean,
      generation: number,
    ) => void
  >(() => {});
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);
  // An open sheet or the stories viewer covers the posts: nothing is watched.
  const covered =
    filtersOpen ||
    actionsPost !== null ||
    sendTarget !== null ||
    commentsTarget !== null ||
    storiesViewer !== null;
  const trackingActive = isFocused && appActive && !covered;
  const trackingActiveRef = useRef(trackingActive);
  trackingActiveRef.current = trackingActive;

  const sources = useMemo(
    () =>
      platforms.map((platform) =>
        createFeedSourceForPlatform(platform, {
          accountId,
          kind: instagramKind,
          tiktokUrls,
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [platformKey, accountId, instagramKind, tiktokUrlsKey],
  );
  sourcesRef.current = sources;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  const beginRequest = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return controller;
  }, []);

  const scheduleFeedbackSave = useCallback(() => {
    feedbackDirtyRef.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const generation = getFeedCacheGeneration();
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (!feedbackDirtyRef.current) return;
      if (getFeedCacheGeneration() !== generation) return;
      feedbackDirtyRef.current = false;
      void writeFeedFeedbackState(
        {
          seen: [...seenRef.current],
          impressions: [...impressionsRef.current],
        },
        undefined,
        { generation },
      );
    }, 400);
  }, []);

  const flushFeedback = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!feedbackDirtyRef.current) return;
    const generation = getFeedCacheGeneration();
    feedbackDirtyRef.current = false;
    void writeFeedFeedbackState(
      {
        seen: [...seenRef.current],
        impressions: [...impressionsRef.current],
      },
      undefined,
      { generation },
    );
  }, []);

  const loadFeedbackOnce = useCallback(async () => {
    if (feedbackLoadedRef.current) return;
    const generation = getFeedCacheGeneration();
    try {
      const state = await readFeedFeedbackState();
      if (getFeedCacheGeneration() !== generation) return;
      seenRef.current = new Set(state.seen.map(canonicalSeenKey));
      impressionsRef.current = new Set(
        state.impressions.map(canonicalSeenKey),
      );
    } catch {
      // Missing/corrupt history just starts empty.
    }
    if (getFeedCacheGeneration() === generation) {
      feedbackLoadedRef.current = true;
    }
  }, []);

  const loadHiddenOnce = useCallback(async () => {
    const generation = getFeedCacheGeneration();
    if (!hiddenLoadedRef.current) {
      try {
        const loaded = await readFeedHidden();
        if (getFeedCacheGeneration() !== generation) return;
        hiddenStoreRef.current = loaded;
      } catch {
        // Missing/corrupt hidden history just starts empty.
      }
      if (getFeedCacheGeneration() === generation) {
        hiddenLoadedRef.current = true;
      }
    }
    const prefix = `${accountId ?? "none"}:`;
    const scoped = new Set<string>();
    for (const stored of hiddenStoreRef.current) {
      if (stored.startsWith(prefix)) scoped.add(stored.slice(prefix.length));
    }
    hiddenKeysRef.current = scoped;
  }, [accountId]);

  useEffect(() => {
    let cancelled = false;
    const generation = getFeedCacheGeneration();
    void readStoriesSeen()
      .then((loaded) => {
        if (cancelled || getFeedCacheGeneration() !== generation) return;
        // Preserve any stories seen while the async read was in flight.
        const pending = storiesSeenRef.current;
        const hadPending = Object.keys(pending).length > 0;
        const merged = hadPending ? { ...loaded, ...pending } : loaded;
        storiesSeenRef.current = merged;
        storiesSeenLoadedRef.current = true;
        setStoriesSeen(merged);
        if (hadPending) {
          void writeStoriesSeen(merged, undefined, { generation }).catch(
            () => {},
          );
        }
      })
      .catch(() => {
        if (!cancelled) storiesSeenLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadStories = useCallback(
    async (refresh: boolean) => {
      if (!hasInstagramPlatform || !accountId) return;
      const request = storiesRequestRef.current + 1;
      storiesRequestRef.current = request;
      storiesAbortRef.current?.abort();
      const controller = new AbortController();
      storiesAbortRef.current = controller;
      const generation = getFeedCacheGeneration();

      if (!refresh) {
        if (storiesTrayRef.current.length === 0) setStoriesLoading(true);
        try {
          const cached = await readFeedStoriesCache(accountId, Date.now());
          if (
            storiesRequestRef.current !== request ||
            controller.signal.aborted
          ) {
            return;
          }
          if (cached.entry && cached.entry.tray.length > 0) {
            storiesTrayRef.current = cached.entry.tray;
            setStoriesTray(cached.entry.tray);
            setStoriesLoading(false);
            if (cached.status === "fresh") return;
          }
        } catch {
          // Cache read failures fall through to the network.
        }
      } else if (storiesTrayRef.current.length === 0) {
        setStoriesLoading(true);
      }

      try {
        const page = await api.instagramStories(accountId, controller.signal);
        if (
          storiesRequestRef.current !== request ||
          controller.signal.aborted
        ) {
          return;
        }
        if (getFeedCacheGeneration() !== generation) {
          setStoriesLoading(false);
          return;
        }
        if (page.tray.length > 0) {
          storiesTrayRef.current = page.tray;
          setStoriesTray(page.tray);
        }
        setStoriesLoading(false);
        // Keep an existing tray in persisted cache when a refresh comes back
        // empty, matching the in-memory tray above.
        if (page.tray.length > 0 || storiesTrayRef.current.length === 0) {
          void writeFeedStoriesCache(accountId, page.tray, undefined, {
            generation,
            nowMs: Date.now(),
          }).catch(() => {});
        }
      } catch {
        if (
          storiesRequestRef.current !== request ||
          controller.signal.aborted
        ) {
          return;
        }
        // Stories are additive: keep any cached tray and hide the row when
        // there is nothing to show. Pull-to-refresh retries quietly.
        setStoriesLoading(false);
      }
    },
    [accountId, hasInstagramPlatform],
  );

  useEffect(() => {
    storiesRequestRef.current += 1;
    storiesAbortRef.current?.abort();
    storiesAbortRef.current = null;
    storiesTrayRef.current = [];
    setStoriesTray([]);
    setStoriesLoading(false);
    setStoriesViewer(null);
    if (!hasInstagramPlatform || !accountId) return;
    void loadStories(false);
    return () => {
      storiesRequestRef.current += 1;
      storiesAbortRef.current?.abort();
    };
  }, [accountId, hasInstagramPlatform, loadStories]);

  useEffect(
    () =>
      subscribeFeedCacheCleared(() => {
        storiesSeenRef.current = {};
        storiesSeenLoadedRef.current = true;
        setStoriesSeen({});
        storiesTrayRef.current = [];
        setStoriesTray([]);
        setStoriesViewer(null);
        if (hasInstagramPlatform && accountId) void loadStories(true);
      }),
    [accountId, hasInstagramPlatform, loadStories],
  );

  const handleStoriesSeen = useCallback(
    (itemIds: string[]) => {
      if (!accountId || itemIds.length === 0) return;
      const generation = getFeedCacheGeneration();
      const next = markStoriesSeen(
        storiesSeenRef.current,
        accountId,
        itemIds,
        Date.now(),
      );
      storiesSeenRef.current = next;
      setStoriesSeen(next);
      if (storiesSeenLoadedRef.current) {
        void writeStoriesSeen(next, undefined, { generation }).catch(() => {});
      }
    },
    [accountId],
  );

  const openStoriesAt = useCallback(
    (userIndex: number) => {
      const trayNow = storiesTrayRef.current;
      if (!accountId || trayNow.length === 0) return;
      const position = storyStartPosition(
        trayNow,
        accountId,
        userIndex,
        storiesSeenRef.current,
        Date.now(),
      );
      storiesOpenKeyRef.current += 1;
      setStoriesViewer({
        position,
        openKey: storiesOpenKeyRef.current,
      });
    },
    [accountId],
  );

  const openStories = useCallback(() => {
    const trayNow = storiesTrayRef.current;
    if (!accountId || trayNow.length === 0) return;
    const index = firstUnseenStoryUserIndex(
      trayNow,
      accountId,
      storiesSeenRef.current,
      Date.now(),
    );
    openStoriesAt(index >= 0 ? index : 0);
  }, [accountId, openStoriesAt]);

  const closeStories = useCallback(() => setStoriesViewer(null), []);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (next: FeedToast, durationMs: number = ACTION_TOAST_MS) => {
      clearToastTimer();
      setToast(next);
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, durationMs);
    },
    [clearToastTimer],
  );

  useEffect(
    () => () => {
      clearToastTimer();
    },
    [clearToastTimer],
  );

  const likeStorageKey = useCallback(
    (post: FeedPost): string => `${accountId ?? "none"}:${feedPostKey(post)}`,
    [accountId],
  );

  const scheduleLikesSave = useCallback(() => {
    likesDirtyRef.current = true;
    if (likeSaveTimerRef.current) return;
    const generation = getFeedCacheGeneration();
    likeSaveTimerRef.current = setTimeout(() => {
      likeSaveTimerRef.current = null;
      if (!likesDirtyRef.current) return;
      if (getFeedCacheGeneration() !== generation) return;
      likesDirtyRef.current = false;
      void writeFeedLikes(likesRef.current, undefined, { generation });
    }, 400);
  }, []);

  const flushLikes = useCallback(() => {
    if (likeSaveTimerRef.current) {
      clearTimeout(likeSaveTimerRef.current);
      likeSaveTimerRef.current = null;
    }
    if (!likesDirtyRef.current) return;
    const generation = getFeedCacheGeneration();
    likesDirtyRef.current = false;
    void writeFeedLikes(likesRef.current, undefined, { generation });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const generation = getFeedCacheGeneration();
    void readFeedLikes()
      .then((map) => {
        if (cancelled || getFeedCacheGeneration() !== generation) return;
        // A like tapped before hydration finished wins over the stored copy.
        const merged = { ...map, ...likesRef.current };
        likesRef.current = merged;
        setLikes(merged);
      })
      .catch(() => {
        // Missing/corrupt likes start clean; never block the feed.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      flushLikes();
    },
    [flushLikes],
  );

  const setLikeOverride = useCallback(
    (key: string, override: FeedLikeOverride | null) => {
      let next: FeedLikeMap;
      if (override) {
        next = putFeedLikeOverride(likesRef.current, key, override);
      } else {
        next = { ...likesRef.current };
        delete next[key];
      }
      likesRef.current = next;
      setLikes(next);
      scheduleLikesSave();
    },
    [scheduleLikesSave],
  );

  const finishLike = useCallback(
    (
      key: string,
      post: FeedPost,
      mediaId: string,
      outcome: LikeRequestOutcome,
      generation: number,
    ) => {
      const latest = likeRequestsRef.current.get(key);
      if (!latest) return null;
      const settled = settleLikeRequest(latest, outcome);
      const current = effectiveLikeState(post.likeCount, likesRef.current[key]);
      if (settled.state.liked !== settled.previousLiked) {
        const intent = applyLikeIntent(
          current.likeCount,
          settled.previousLiked,
          settled.state.liked,
          Date.now(),
        );
        setLikeOverride(key, intent.override);
      }
      if (settled.state.pending === null) {
        likeRequestsRef.current.delete(key);
      } else {
        likeRequestsRef.current.set(key, settled.state);
      }
      if (settled.next !== null) {
        sendLikeRef.current(key, post, mediaId, settled.next, generation);
      }
      return settled;
    },
    [setLikeOverride],
  );

  const sendLike = useCallback(
    (
      key: string,
      post: FeedPost,
      mediaId: string,
      target: boolean,
      generation: number,
    ) => {
      if (!accountId) return;
      void api
        .instagramMediaLike(accountId, mediaId, target)
        .then((result) => {
          if (generation !== likeGenerationRef.current) return;
          finishLike(
            key,
            post,
            mediaId,
            { ok: true, confirmedLiked: result.liked },
            generation,
          );
        })
        .catch((cause) => {
          if (generation !== likeGenerationRef.current) return;
          const latestBefore = likeRequestsRef.current.get(key);
          const hadQueued =
            latestBefore !== undefined && latestBefore.queued !== null;
          const settled = finishLike(
            key,
            post,
            mediaId,
            { ok: false },
            generation,
          );
          const superseded =
            hadQueued || (settled !== null && settled.next !== null);
          const kind = classifyFeedActionError(cause);
          if (kind === "unsupported") {
            likeUnsupportedRef.current = true;
            setLikeUnsupported(true);
          }
          warn();
          const message = t(feedActionErrorKey(kind));
          if (kind === "session-expired" || kind === "session-required") {
            showToast(
              {
                message,
                tone: "error",
                actionLabel: t("settings.experimental.reconnect"),
                onAction: () => router.push("/(app)/accounts"),
              },
              ACTION_ERROR_TOAST_MS,
            );
          } else if (isRetryableFeedActionError(kind) && !superseded) {
            showToast(
              {
                message,
                tone: "error",
                actionLabel: t("common.retry"),
                onAction: () => applyLikeRef.current(post, target),
              },
              ACTION_ERROR_TOAST_MS,
            );
          } else {
            showToast({ message, tone: "error" }, ACTION_ERROR_TOAST_MS);
          }
        });
    },
    [accountId, finishLike, router, showToast, t],
  );

  const applyLike = useCallback(
    (post: FeedPost, desired: boolean): boolean => {
      if (
        !accountId ||
        post.platform !== "instagram" ||
        !likesAccountSupported ||
        likeUnsupportedRef.current
      ) {
        return false;
      }
      const mediaId = feedLikeMediaId(post);
      if (!mediaId) return false;
      const key = likeStorageKey(post);
      const current = effectiveLikeState(post.likeCount, likesRef.current[key]);
      let state = likeRequestsRef.current.get(key);
      if (!state) {
        state = createLikeRequestState(current.liked);
        likeRequestsRef.current.set(key, state);
      } else if (state.pending === null && state.confirmed !== current.liked) {
        state = { ...state, confirmed: current.liked, liked: current.liked };
        likeRequestsRef.current.set(key, state);
      }
      const step = beginLikeRequest(state, desired);
      if (!step.changed) return false;
      likeRequestsRef.current.set(key, step.state);
      if (step.state.liked !== current.liked) {
        const intent = applyLikeIntent(
          current.likeCount,
          current.liked,
          step.state.liked,
          Date.now(),
        );
        setLikeOverride(key, intent.override);
      }
      if (step.send) {
        sendLikeRef.current(
          key,
          post,
          mediaId,
          step.state.liked,
          likeGenerationRef.current,
        );
      }
      return true;
    },
    [accountId, likeStorageKey, likesAccountSupported, setLikeOverride],
  );
  sendLikeRef.current = sendLike;
  applyLikeRef.current = applyLike;

  const allPoolPosts = useCallback((): FeedPost[] => {
    const posts: FeedPost[] = [];
    for (const source of sourcesRef.current) {
      const list = poolByPlatformRef.current.get(source.platform);
      if (list) posts.push(...list);
    }
    return posts;
  }, []);

  const hasAnyMore = useCallback(
    () =>
      sourcesRef.current.some(
        (source) =>
          source.available && (cursorsRef.current.get(source.platform) ?? null) !== null,
      ),
    [],
  );

  const mixNow = useCallback((nextMode: FeedMode): FeedPost[] => {
    const pool = isReelsRef.current
      ? unseenReels(allPoolPosts(), excludedRef.current)
      : allPoolPosts();
    const keysIn = (history: ReadonlySet<string>) =>
      pool
        .filter((post) => history.has(feedSeenKey(post)))
        .map((post) => feedPostKey(post));
    const mixed = mixFeedPosts(pool, {
      seed: seedRef.current,
      nowMs: Date.now(),
      mode: nextMode,
      seenKeys: keysIn(seenRef.current),
      impressionKeys: keysIn(impressionsRef.current),
    });
    if (hiddenKeysRef.current.size === 0) return mixed;
    return mixed.filter(
      (post) => !hiddenKeysRef.current.has(feedPostKey(post)),
    );
  }, [allPoolPosts]);

  const publish = useCallback(
    (nextMode: FeedMode, append: boolean): number => {
      const mixed = mixNow(nextMode);
      if (!append) {
        displayRef.current = mixed;
        setItems(mixed);
        setHasMore(hasAnyMore());
        return mixed.length;
      }
      const existingKeys = new Set(displayRef.current.map(feedSeenKey));
      const fresh = mixed.filter((post) => !existingKeys.has(feedSeenKey(post)));
      const next = [
        ...withFreshAuthorAvatars(displayRef.current, mixed),
        ...fresh,
      ];
      displayRef.current = next;
      setItems(next);
      setHasMore(hasAnyMore());
      return fresh.length;
    },
    [hasAnyMore, mixNow],
  );

  const publishRefreshed = useCallback(
    (nextMode: FeedMode) => {
      const mixed = mixNow(nextMode);
      const next = (isReelsRef.current ? keepWatchedReels : mergeRefreshedMix)(
        displayRef.current,
        mixed,
        firstViewableKeyRef.current,
      );
      displayRef.current = next;
      setItems(next);
      setHasMore(hasAnyMore());
    },
    [hasAnyMore, mixNow],
  );

  /**
   * Fetch the next page of every source into the pool. Returns the first error
   * message or null, and "superseded" when a newer request took over.
   */
  const fetchNextPages = useCallback(
    async (
      request: number,
      controller: AbortController,
    ): Promise<{ error: string | null } | "superseded"> => {
      const pages = await Promise.all(
        sourcesRef.current.map(async (source) => {
          const cursor = cursorsRef.current.get(source.platform) ?? null;
          if (!source.available || cursor === null) return null;
          try {
            const page = await source.fetchPage(cursor, controller.signal);
            return { source, cursor, page, error: null };
          } catch (cause) {
            return {
              source,
              cursor,
              page: null,
              error: instagramFeedError(
                cause,
                source.kind === "reels" ? "reels" : "feed",
              ),
            };
          }
        }),
      );
      if (requestRef.current !== request || controller.signal.aborted) {
        return "superseded";
      }
      let error: string | null = null;
      for (const done of pages) {
        if (!done) continue;
        if (done.error) error = error ?? done.error;
        if (!done.page) continue;
        const current =
          poolByPlatformRef.current.get(done.source.platform) ?? [];
        poolByPlatformRef.current.set(
          done.source.platform,
          withFreshFeedMedia(
            mergeFeedPosts(
              withFreshAuthorAvatars(current, done.page.items),
              done.page.items,
            ),
            done.page.items,
          ),
        );
        cursorsRef.current.set(
          done.source.platform,
          // A page pointing at itself would loop forever.
          done.page.nextCursor === done.cursor ? null : done.page.nextCursor,
        );
      }
      return { error };
    },
    [],
  );

  const loadFirst = useCallback(
    async (refresh: boolean) => {
      const request = requestRef.current + 1;
      requestRef.current = request;
      loadingMoreRef.current = false;
      const controller = beginRequest();
      if (refresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setLoadMoreError(null);
      setLoadingMore(false);
      setUnavailableMessage(null);
      setCaughtUp(false);

      const activeSources = sourcesRef.current;
      const feedbackPromise = Promise.all([
        loadFeedbackOnce(),
        loadHiddenOnce(),
      ]);
      const results = await Promise.all(
        activeSources.map(async (source) => {
          if (!source.available) {
            return {
              source,
              unavailable: source.unavailableMessageKey
                ? translateCurrent(source.unavailableMessageKey)
                : source.unavailableMessage ?? "",
            };
          }
          try {
            const result = await loadFeedPageWithCache({
              source,
              accountId,
              forceRefresh: refresh,
              signal: controller.signal,
            });
            return { source, result };
          } catch (cause) {
            return {
              source,
              error: instagramFeedError(
                cause,
                source.kind === "reels" ? "reels" : "feed",
              ),
            };
          }
        }),
      );
      await feedbackPromise;
      if (requestRef.current !== request || controller.signal.aborted) {
        return;
      }

      const messages: string[] = [];
      const staleRevalidations: Array<{
        source: FeedSource;
        promise: Promise<{ items: FeedPost[]; nextCursor: string | null } | null>;
      }> = [];
      let firstFailure: string | null = null;
      let partialErrors = 0;

      for (const done of results) {
        if ("unavailable" in done) {
          if (done.unavailable) messages.push(done.unavailable);
          continue;
        }
        if ("error" in done && done.error) {
          firstFailure = firstFailure ?? done.error;
          continue;
        }
        const result = done.result;
        if (!result) continue;
        const current = poolByPlatformRef.current.get(done.source.platform);
        if (result.page.errors && result.page.errors > 0) {
          partialErrors += result.page.errors;
        }
        const pagePosts = result.page.items;
        // On a pull-to-refresh, replace the first page but keep older
        // scrollback posts; initial load resets from the cached/network page.
        poolByPlatformRef.current.set(
          done.source.platform,
          refresh && current
            ? mergeFeedPosts(
                pagePosts,
                withFreshAuthorAvatars(
                  withFreshFeedMedia(current, pagePosts),
                  pagePosts,
                ),
              )
            : pagePosts,
        );
        cursorsRef.current.set(done.source.platform, result.page.nextCursor);
        if (result.revalidate) {
          staleRevalidations.push({
            source: done.source,
            promise: result.revalidate,
          });
        }
      }

      if (partialErrors > 0) {
        messages.push(
          translateCurrent("experimental.mixed.tiktokPartialErrors", {
            count: partialErrors,
          }),
        );
      }
      let nothingUnseen = false;
      if (isReelsRef.current) {
        excludedRef.current = new Set(seenRef.current);
        const allSeen = () =>
          allPoolPosts().length > 0 && mixNow(modeRef.current).length === 0;
        if (allSeen()) {
          // A cached page that was watched completely says nothing about what
          // Instagram has now, so ask for the current first page before paging.
          for (const done of results) {
            if (!("result" in done) || !done.result) continue;
            if (done.result.origin === "network") continue;
            const { source } = done;
            if (source.platform !== "instagram") continue;
            let page = (await done.result.revalidate) ?? null;
            if (!page) {
              try {
                page = await source.fetchPage(null, controller.signal);
              } catch (cause) {
                firstFailure =
                  firstFailure ??
                  instagramFeedError(
                    cause,
                    source.kind === "reels" ? "reels" : "feed",
                  );
              }
            }
            if (requestRef.current !== request || controller.signal.aborted) {
              return;
            }
            if (!page) continue;
            const current =
              poolByPlatformRef.current.get(source.platform) ?? [];
            poolByPlatformRef.current.set(
              source.platform,
              mergeFeedPosts(
                page.items,
                withFreshAuthorAvatars(
                  withFreshFeedMedia(current, page.items),
                  page.items,
                ),
              ),
            );
            cursorsRef.current.set(source.platform, page.nextCursor);
          }
          staleRevalidations.length = 0;
        }
        for (
          let budget = UNSEEN_PAGE_BUDGET;
          budget > 0 && !firstFailure && allSeen() && hasAnyMore();
          budget -= 1
        ) {
          const outcome = await fetchNextPages(request, controller);
          if (outcome === "superseded") return;
          if (outcome.error) firstFailure = outcome.error;
        }
        nothingUnseen = allSeen();
      }

      setUnavailableMessage(messages.length > 0 ? messages.join(" ") : null);
      if (firstFailure) setError(firstFailure);
      setCaughtUp(nothingUnseen && !firstFailure);
      if (nothingUnseen && refresh && displayRef.current.length > 0) {
        // Nothing new to put there: leave the reel on screen alone.
        setHasMore(hasAnyMore());
      } else {
        // Asked for from the end of the list: add below instead of replacing
        // it, so the reel on screen stays where it is.
        const visibleIndex = displayRef.current.findIndex(
          (post) => feedPostKey(post) === firstViewableKeyRef.current,
        );
        publish(
          modeRef.current,
          isReelsRef.current && refresh && visibleIndex > 0,
        );
      }
      setLoading(false);
      setRefreshing(false);

      for (const stale of staleRevalidations) {
        void stale.promise.then((fresh) => {
          if (!fresh || requestRef.current !== request) return;
          const current =
            poolByPlatformRef.current.get(stale.source.platform) ?? [];
          poolByPlatformRef.current.set(
            stale.source.platform,
            mergeFeedPosts(
              fresh.items,
              withFreshAuthorAvatars(
                withFreshFeedMedia(current, fresh.items),
                fresh.items,
              ),
            ),
          );
          cursorsRef.current.set(
            stale.source.platform,
            fresh.nextCursor,
          );
          if (requestRef.current === request) publishRefreshed(modeRef.current);
        });
      }
    },
    [
      accountId,
      allPoolPosts,
      beginRequest,
      fetchNextPages,
      hasAnyMore,
      loadFeedbackOnce,
      loadHiddenOnce,
      mixNow,
      publish,
      publishRefreshed,
    ],
  );

  const loadMore = useCallback(async () => {
    if (loading || refreshing || loadingMoreRef.current) return;
    if (!hasAnyMore()) return;
    const request = requestRef.current;
    const controller = beginRequest();
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    setCaughtUp(false);
    try {
      // Reels skips pages it has shown before, but never without an end.
      let budget = isReelsRef.current ? UNSEEN_PAGE_BUDGET : 1;
      let added = 0;
      let failed = false;
      while (budget > 0 && added === 0 && !failed && hasAnyMore()) {
        budget -= 1;
        const outcome = await fetchNextPages(request, controller);
        if (outcome === "superseded") return;
        if (outcome.error) {
          failed = true;
          setLoadMoreError(outcome.error);
        }
        added = publish(modeRef.current, true);
      }
      if (isReelsRef.current && added === 0 && !failed) setCaughtUp(true);
    } finally {
      if (requestRef.current === request) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [beginRequest, fetchNextPages, hasAnyMore, loading, publish, refreshing]);

  // Hiding the last reel or switching the ranking can leave nothing to show.
  const reelsRanOut =
    isReels && items.length === 0 && !loading && !refreshing && !loadingMore;
  useEffect(() => {
    if (!reelsRanOut || caughtUp || error || loadMoreError) return;
    if (hasMore) void loadMore();
    else if (allPoolPosts().length > 0) setCaughtUp(true);
  }, [
    allPoolPosts,
    caughtUp,
    error,
    hasMore,
    loadMore,
    loadMoreError,
    reelsRanOut,
  ]);

  const checkForNewReels = useCallback(() => {
    if (loading || refreshing || loadingMoreRef.current) return;
    if (displayRef.current.length > 0 && hasAnyMore()) void loadMore();
    else void loadFirst(true);
  }, [hasAnyMore, loadFirst, loadMore, loading, refreshing]);

  useEffect(() => {
    poolByPlatformRef.current = new Map();
    cursorsRef.current = new Map();
    displayRef.current = [];
    firstViewableKeyRef.current = null;
    viewableRef.current = new Map();
    hiddenKeysRef.current = new Set();
    setVisibleKeys(new Set());
    setItems([]);
    setHasMore(false);
    setCaughtUp(false);
    setViewer(null);
    setChromeVisible(true);
    setActionsPost(null);
    setCommentsTarget(null);
    setSendTarget(null);
    pendingSendRef.current = null;
    pendingShareRef.current = null;
    pendingLikeRef.current = null;
    likeGenerationRef.current += 1;
    likeRequestsRef.current.clear();
    likeUnsupportedRef.current = false;
    setLikeUnsupported(false);
    savingRef.current.clear();
    setSavingKeys(new Set());
    void loadFirst(false);
    return () => {
      requestRef.current += 1;
      abortRef.current?.abort();
    };
    // Load once per account/platform/kind/curated-URL set; `loadFirst`
    // changes with mode, so mode switches are handled separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, platformKey, instagramKind, tiktokUrlsKey]);

  useEffect(() => {
    return subscribeFeedCacheCleared(() => {
      seenRef.current = new Set();
      impressionsRef.current = new Set();
      hiddenKeysRef.current = new Set();
      hiddenStoreRef.current = [];
      hiddenLoadedRef.current = false;
      feedbackDirtyRef.current = false;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      for (const timer of impressionTimersRef.current.values()) {
        clearTimeout(timer);
      }
      impressionTimersRef.current.clear();
      excludedRef.current = new Set();
      viewableRef.current = new Map();
      firstViewableKeyRef.current = null;
      likeGenerationRef.current += 1;
      likeRequestsRef.current.clear();
      likesRef.current = {};
      likesDirtyRef.current = false;
      if (likeSaveTimerRef.current) {
        clearTimeout(likeSaveTimerRef.current);
        likeSaveTimerRef.current = null;
      }
      setLikes({});
      setVisibleKeys(new Set());
      setActionsPost(null);
      setSendTarget(null);
      pendingSendRef.current = null;
      pendingShareRef.current = null;
      pendingLikeRef.current = null;
      savingRef.current.clear();
      setSavingKeys(new Set());
    });
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of impressionTimersRef.current.values()) {
        clearTimeout(timer);
      }
      impressionTimersRef.current.clear();
      flushFeedback();
      reelSeenReporter.flush();
    };
  }, [flushFeedback]);

  const refreshPostForPlayback = useCallback(
    async (target: FeedPost): Promise<FeedPost | null> => {
      const key = feedPostKey(target);
      const account = accountIdRef.current;
      let fresh: FeedPost | null = null;
      if (target.platform === "instagram" && account) {
        const kinds: InstagramFeedKind[] = target.isReel
          ? ["reels", "feed"]
          : ["feed", "reels"];
        for (const kind of kinds) {
          try {
            const source = createFeedSourceForPlatform("instagram", {
              accountId: account,
              kind,
            });
            const page = await source.fetchPage(null);
            const match = page.items.find(
              (post) => feedPostKey(post) === key,
            );
            if (match) {
              fresh = match;
              break;
            }
          } catch {
            // Try the other endpoint / fallback below.
          }
        }
        if (!fresh) {
          const permalink = feedPermalink(target);
          if (permalink) {
            try {
              const inline = await api.instagramMedia(permalink, account);
              const inlineStream =
                inline?.streamUrl ??
                inline?.media.find((entry) => entry.streamUrl)?.streamUrl ??
                null;
              if (inline?.videoUrl || inlineStream) {
                const updatedMedia = target.media.map((entry, index) =>
                  index === 0
                    ? {
                        ...entry,
                        videoUrl: inline.videoUrl || entry.videoUrl,
                        streamUrl: inlineStream ?? entry.streamUrl,
                        url: inline.thumbnailUrl ?? entry.url,
                        width: inline.width ?? entry.width,
                        height: inline.height ?? entry.height,
                      }
                    : entry,
                );
                fresh = { ...target, media: updatedMedia };
              }
            } catch {
              // No fresh URL available; retry keeps the current proxy URL.
            }
          }
        }
      }
      if (!fresh) return null;
      const freshPost = fresh;
      const replace = (posts: readonly FeedPost[]) =>
        posts.map((post) =>
          feedPostKey(post) === key ? freshPost : post,
        );
      const pool = poolByPlatformRef.current.get(freshPost.platform);
      if (pool) {
        poolByPlatformRef.current.set(freshPost.platform, replace(pool));
      }
      displayRef.current = replace(displayRef.current);
      setItems(displayRef.current);
      if (account) {
        const generation = getFeedCacheGeneration();
        for (const kind of ["feed", "reels"] as const) {
          const cacheKey = feedCacheKey(freshPost.platform, account, kind);
          try {
            const cached = await readFeedCacheEntry(cacheKey);
            const entry = cached.entry;
            if (
              !entry ||
              !entry.items.some((post) => feedPostKey(post) === key)
            ) {
              continue;
            }
            const items = entry.items.map((post) =>
              feedPostKey(post) === key ? freshPost : post,
            );
            await writeFeedCacheEntry(
              { ...entry, items, fetchedAt: Date.now() },
              { generation },
            );
          } catch {
            // Cache refresh is best effort; the UI already has fresh media.
          }
        }
      }
      return freshPost;
    },
    [],
  );

  const handleRefresh = useCallback(() => {
    if (loading || refreshing) return;
    void loadFirst(true);
    if (hasInstagramPlatform && accountId) void loadStories(true);
  }, [accountId, hasInstagramPlatform, loadFirst, loadStories, loading, refreshing]);

  const retryInitial = useCallback(() => {
    void loadFirst(false);
    if (hasInstagramPlatform && accountId) void loadStories(true);
  }, [accountId, hasInstagramPlatform, loadFirst, loadStories]);

  const retryLoadMore = useCallback(() => {
    if (loadingMoreRef.current) return;
    setLoadMoreError(null);
    void loadMore();
  }, [loadMore]);

  const handleModeChange = useCallback(
    (next: FeedMode) => {
      if (next === modeRef.current) return;
      modeRef.current = next;
      setMode(next);
      if (isReelsRef.current) excludedRef.current = new Set(seenRef.current);
      setCaughtUp(false);
      publish(next, false);
      void setDevicePref("experimentalFeedMode", next);
    },
    [publish],
  );

  const clearImpressionTimers = useCallback(() => {
    for (const timer of impressionTimersRef.current.values()) {
      clearTimeout(timer);
    }
    impressionTimersRef.current.clear();
  }, []);

  const scheduleImpressionTimers = useCallback(() => {
    if (!trackingActiveRef.current) return;
    for (const [key, post] of viewableRef.current) {
      const seenKey = feedSeenKey(post);
      if (!seenRef.current.has(seenKey)) {
        seenRef.current.add(seenKey);
        scheduleFeedbackSave();
      }
      if (
        reportedRef.current.has(seenKey) ||
        impressionTimersRef.current.has(key)
      ) {
        continue;
      }
      const timer = setTimeout(() => {
        impressionTimersRef.current.delete(key);
        if (!trackingActiveRef.current) return;
        if (!viewableRef.current.has(key)) return;
        reportedRef.current.add(seenKey);
        const mediaId = feedLikeMediaId(post);
        if (
          isReelsRef.current &&
          post.isReel &&
          post.platform === "instagram" &&
          accountIdRef.current &&
          mediaId
        ) {
          reelSeenReporter.add(accountIdRef.current, mediaId);
        }
        if (impressionsRef.current.has(seenKey)) return;
        impressionsRef.current.add(seenKey);
        scheduleFeedbackSave();
      }, IMPRESSION_VIEW_MS);
      impressionTimersRef.current.set(key, timer);
    }
  }, [scheduleFeedbackSave]);

  useEffect(() => {
    if (!trackingActive) {
      // Backgrounded or blurred: pause pending 2-second impressions without
      // forgetting which cards were on screen. Focus resumes a full interval.
      clearImpressionTimers();
      // The process may be killed from here on, so nothing may wait.
      flushFeedback();
      reelSeenReporter.flush();
      return;
    }
    scheduleImpressionTimers();
  }, [
    clearImpressionTimers,
    flushFeedback,
    scheduleImpressionTimers,
    trackingActive,
  ]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: FeedViewToken[] }) => {
      const next = new Map<string, FeedPost>();
      let first: string | null = null;
      for (const token of viewableItems) {
        if (!token.isViewable || !token.item) continue;
        const key = feedPostKey(token.item);
        if (first === null) first = key;
        next.set(key, token.item);
        if (trackingActiveRef.current && !viewableRef.current.has(key)) {
          touchSeenKey(seenRef.current, feedSeenKey(token.item));
          scheduleFeedbackSave();
        }
      }
      firstViewableKeyRef.current = first;
      for (const [key, timer] of impressionTimersRef.current) {
        if (next.has(key)) continue;
        clearTimeout(timer);
        impressionTimersRef.current.delete(key);
      }
      viewableRef.current = next;
      setVisibleKeys((previous) => {
        if (previous.size === next.size) {
          let same = true;
          for (const key of next.keys()) {
            if (!previous.has(key)) {
              same = false;
              break;
            }
          }
          if (same) return previous;
        }
        return new Set(next.keys());
      });
      scheduleImpressionTimers();
    },
  ).current;

  const openActions = useCallback((post: FeedPost) => {
    pendingLikeRef.current = null;
    setActionsPost(post);
  }, []);
  const commentsSupportedFor = useCallback(
    (post: FeedPost) =>
      post.platform === "instagram" &&
      Boolean(accountId) &&
      likesAccountSupported &&
      feedLikeMediaId(post) !== null,
    [accountId, likesAccountSupported],
  );
  const openComments = useCallback(
    (post: FeedPost) => {
      const mediaId = feedLikeMediaId(post);
      if (!accountId || !mediaId || post.platform !== "instagram") return;
      setCommentsTarget({
        key: feedPostKey(post),
        accountId,
        mediaId,
        ...(post.commentCount !== undefined
          ? { count: post.commentCount }
          : {}),
      });
    },
    [accountId],
  );
  const closeComments = useCallback(() => setCommentsTarget(null), []);
  const handleCommentCount = useCallback((key: string, count: number) => {
    const update = (posts: readonly FeedPost[]) =>
      posts.map((post) =>
        feedPostKey(post) === key && post.commentCount !== count
          ? { ...post, commentCount: count }
          : post,
      );
    for (const [platform, posts] of poolByPlatformRef.current) {
      poolByPlatformRef.current.set(platform, update(posts));
    }
    displayRef.current = update(displayRef.current);
    setItems(displayRef.current);
  }, []);
  const closeActions = useCallback(() => setActionsPost(null), []);
  const closeSend = useCallback(() => setSendTarget(null), []);

  const handleSendPost = useCallback(
    (post: FeedPost) => {
      const fromActions = actionsPost !== null;
      setActionsPost(null);
      const text = feedSendText(post);
      if (!text) {
        warn();
        showToast({
          message: t("experimental.actions.sendNoLink"),
          tone: "error",
        });
        return;
      }
      if (fromActions) {
        // Open the chat sheet only after the actions sheet's Modal has closed.
        pendingSendRef.current = post;
      } else {
        setSendTarget(post);
      }
    },
    [actionsPost, showToast, t],
  );

  const sharePostNow = useCallback(
    async (post: FeedPost) => {
      const payload = buildFeedSharePayload(post, {
        title: post.platform === "instagram" ? "Instagram" : "TikTok",
      });
      if (!payload) {
        warn();
        showToast({
          message: t("share.nothingToShare"),
          tone: "error",
        });
        return;
      }
      try {
        const outcome = await shareText(payload);
        if (outcome === "shared") success();
      } catch {
        warn();
        showToast({
          message: t("share.failed"),
          tone: "error",
        });
      }
    },
    [showToast, t],
  );

  const handleSharePost = useCallback(
    (post: FeedPost) => {
      if (actionsPost !== null) {
        setActionsPost(null);
        pendingShareRef.current = post;
        return;
      }
      void sharePostNow(post);
    },
    [actionsPost, sharePostNow],
  );

  const firePendingFeedLike = useCallback((post: FeedPost) => {
    const key = feedPostKey(post);
    const targets = cardTargetsRef.current.get(key);
    if (!targets || !targets.likeButton) return;
    const stillCurrent = () => cardTargetsRef.current.get(key) === targets;
    measureViewInWindow(targets.likeButton, (buttonRect) => {
      if (!buttonRect || !stillCurrent()) return;
      const to = centerOfFlyingLikeRect(buttonRect);
      const launch = (origin: FlyingLikePoint | null) => {
        if (!stillCurrent()) return;
        if (
          !origin ||
          flyingLikeDistance(origin, to) < FLYING_LIKE_MIN_DISTANCE
        ) {
          targets.pulse();
          return;
        }
        const reached = fireFlyingLike({
          from: origin,
          to,
          emoji: "❤️",
          onArrive: () => targets.pulse(),
        });
        if (!reached) targets.pulse();
      };
      measureViewInWindow(targets.media, (mediaRect) => {
        if (!stillCurrent()) return;
        launch(
          mediaRect
            ? centerOfFlyingLikeRect(mediaRect)
            : { x: to.x, y: Math.max(0, to.y - 160) },
        );
      });
    });
  }, []);

  const handleActionsClosed = useCallback(() => {
    const pendingLike = pendingLikeRef.current;
    pendingLikeRef.current = null;
    if (pendingLike && !reducedMotion) firePendingFeedLike(pendingLike);
    const pending = pendingSendRef.current;
    pendingSendRef.current = null;
    if (pending) setSendTarget(pending);
    const pendingShare = pendingShareRef.current;
    pendingShareRef.current = null;
    if (pendingShare) void sharePostNow(pendingShare);
  }, [firePendingFeedLike, reducedMotion, sharePostNow]);

  const handleSent = useCallback(
    (title: string | null) => {
      success();
      showToast({
        message: title
          ? t("experimental.actions.sentTo", { title })
          : t("experimental.actions.sent"),
        tone: "ok",
      });
    },
    [showToast, t],
  );

  const handleSavePost = useCallback(
    (post: FeedPost) => {
      setActionsPost(null);
      const key = feedPostKey(post);
      if (savingRef.current.has(key)) return;
      savingRef.current.add(key);
      setSavingKeys(new Set(savingRef.current));
      void (async () => {
        try {
          const summary = await saveFeedPostMedia(post, {
            baseUrl: getApiBaseUrl(),
            token: getApiToken(),
          });
          if (summary.status === "saved") {
            success();
            showToast({
              message:
                summary.total > 1
                  ? t("experimental.actions.saveSavedMany", {
                      count: summary.total,
                    })
                  : t("experimental.actions.saveSaved"),
              tone: "ok",
            });
          } else if (summary.status === "partial") {
            success();
            showToast({
              message: t("experimental.actions.savePartial", {
                saved: summary.savedCount,
                total: summary.total,
              }),
              tone: "ok",
            });
          } else if (summary.status === "shared") {
            tapLight();
            const openedOnly =
              summary.openedCount > 0 && summary.sheetCount === 0;
            showToast({
              message: openedOnly
                ? t("media.openedInNewTab", {
                    kind: t("media.kind.media"),
                  })
                : t("experimental.actions.saveShared"),
              tone: "ok",
            });
          } else if (summary.status === "denied") {
            warn();
            showToast(
              {
                message: t("experimental.actions.savePermissionDenied"),
                tone: "error",
                actionLabel: t("experimental.actions.openSettings"),
                onAction: () => {
                  resetGalleryPermission();
                  void Linking.openSettings().catch(() => {});
                },
              },
              ACTION_ERROR_TOAST_MS,
            );
          } else {
            warn();
            showToast(
              {
                message: t("experimental.actions.saveFailed"),
                tone: "error",
              },
              ACTION_ERROR_TOAST_MS,
            );
          }
        } catch {
          warn();
          showToast(
            {
              message: t("experimental.actions.saveFailed"),
              tone: "error",
            },
            ACTION_ERROR_TOAST_MS,
          );
        } finally {
          savingRef.current.delete(key);
          setSavingKeys(new Set(savingRef.current));
        }
      })();
    },
    [showToast, t],
  );

  const handleOpenPost = useCallback(
    (post: FeedPost) => {
      setActionsPost(null);
      const url = feedPermalink(post);
      if (!url) {
        warn();
        showToast({
          message: t("experimental.actions.sendNoLink"),
          tone: "error",
        });
        return;
      }
      void Linking.openURL(url).catch(() => {
        warn();
        showToast({
          message: t(feedOpenFailedKey(post.platform)),
          tone: "error",
        });
      });
    },
    [showToast, t],
  );

  const handleHidePost = useCallback(
    (post: FeedPost) => {
      setActionsPost(null);
      const key = feedPostKey(post);
      hiddenKeysRef.current.add(key);
      const storedKey = feedHiddenStorageKey(accountId, key);
      if (storedKey) {
        hiddenStoreRef.current = mergeFeedKeys(
          hiddenStoreRef.current,
          [storedKey],
          FEED_HIDDEN_LIMIT,
        );
        const generation = getFeedCacheGeneration();
        void writeFeedHidden(hiddenStoreRef.current, undefined, {
          generation,
        }).catch(() => {});
      }
      impressionsRef.current.add(feedSeenKey(post));
      scheduleFeedbackSave();
      // Only the hidden post goes away; the rest stays where it is.
      displayRef.current = displayRef.current.filter(
        (entry) => feedPostKey(entry) !== key,
      );
      setItems(displayRef.current);
      showToast({
        message: t("experimental.actions.hidden"),
        tone: "plain",
      });
    },
    [accountId, scheduleFeedbackSave, showToast, t],
  );

  const skipPost = useCallback(
    (post: FeedPost) => {
      const key = feedPostKey(post);
      const index = displayRef.current.findIndex(
        (entry) => feedPostKey(entry) === key,
      );
      if (index < 0) return;
      const next = index + 1;
      if (next < displayRef.current.length) {
        listRef.current?.scrollToIndex({
          index: next,
          animated: true,
          viewPosition: 0,
        });
        return;
      }
      if (loadingMoreRef.current) return;
      if (hasMore && !loading && !refreshing) {
        const beforeCount = displayRef.current.length;
        void loadMore().then(() => {
          if (displayRef.current.length > beforeCount) {
            listRef.current?.scrollToIndex({
              index: beforeCount,
              animated: true,
              viewPosition: 0,
            });
          } else {
            showToast({
              message: t("experimental.actions.noNextPost"),
              tone: "plain",
            });
          }
        });
        return;
      }
      showToast({
        message: t("experimental.actions.noNextPost"),
        tone: "plain",
      });
    },
    [hasMore, loadMore, loading, refreshing, showToast, t],
  );

  const openMedia = useCallback(
    (post: FeedPost, media: FeedPostMedia) => {
      setChromeVisible(true);
      setViewer({ post, media });
    },
    [],
  );

  const closeViewer = useCallback(() => setViewer(null), []);
  const toggleChrome = useCallback(() => setChromeVisible((v) => !v), []);

  const renderItem = useCallback(
    ({ item }: { item: FeedPost }) => {
      const key = feedPostKey(item);
      return (
        <FeedPostCard
          post={item}
          cardWidth={cardWidth}
          visible={visibleKeys.has(key)}
          downloadPolicy={downloadPolicy}
          network={network}
          likeOverride={likes[likeStorageKey(item)]}
          likeSupported={
            Boolean(accountId) &&
            likesAccountSupported &&
            item.platform === "instagram" &&
            !likeUnsupported &&
            feedLikeMediaId(item) !== null
          }
          commentsSupported={commentsSupportedFor(item)}
          onOpenComments={openComments}
          saving={savingKeys.has(key)}
          onOpenMedia={openMedia}
          onLike={applyLike}
          onOpenActions={openActions}
          onSend={handleSendPost}
          onShare={handleSharePost}
          onSave={handleSavePost}
          onSkip={skipPost}
          registerTargets={registerCardTargets}
        />
      );
    },
    [
      accountId,
      applyLike,
      cardWidth,
      commentsSupportedFor,
      downloadPolicy,
      handleSavePost,
      handleSendPost,
      handleSharePost,
      likeStorageKey,
      likeUnsupported,
      likes,
      likesAccountSupported,
      network,
      openActions,
      openComments,
      openMedia,
      registerCardTargets,
      savingKeys,
      skipPost,
      visibleKeys,
    ],
  );

  const refreshControl = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={handleRefresh}
      tintColor={colors.muted}
      colors={[colors.muted]}
      progressBackgroundColor={colors.paper}
    />
  );

  const likeSupportedForReel = useCallback(
    (post: FeedPost) =>
      Boolean(accountId) &&
      likesAccountSupported &&
      post.platform === "instagram" &&
      !likeUnsupported &&
      feedLikeMediaId(post) !== null,
    [accountId, likeUnsupported, likesAccountSupported],
  );
  const getLikeOverrideForReel = useCallback(
    (post: FeedPost) => likes[likeStorageKey(post)],
    [likeStorageKey, likes],
  );
  const handleReelsEndReached = useCallback(() => {
    if (hasMore && !loadMoreError && !loading && !refreshing && !loadingMore) {
      void loadMore();
    }
  }, [hasMore, loadMore, loadMoreError, loading, loadingMore, refreshing]);
  const handleKindChange = useCallback(
    (next: InstagramFeedKind) => {
      if (next === instagramKind) return;
      onInstagramKindChange(next);
    },
    [instagramKind, onInstagramKindChange],
  );
  const openAccounts = useCallback(() => {
    router.push("/(app)/accounts");
  }, [router]);

  const modeOptions: Array<{ value: FeedMode; label: string }> = [
    { value: "forYou", label: t("experimental.mixed.modeForYou") },
    { value: "following", label: t("experimental.mixed.modeFollowing") },
  ];
  const kindOptions: Array<{ value: InstagramFeedKind; label: string }> = [
    { value: "feed", label: t("experimental.tabFeed") },
    { value: "reels", label: t("experimental.tabReels") },
  ];
  const activeModeLabel =
    modeOptions.find((option) => option.value === mode)?.label ?? "";
  const activeKindLabel =
    kindOptions.find((option) => option.value === instagramKind)?.label ?? "";
  const filterSummary = hasInstagramPlatform
    ? `${activeModeLabel} · ${activeKindLabel}`
    : activeModeLabel;
  const filterBar = (
    <View style={styles.filterRow}>
      <AppText
        variant="micro"
        color={colors.moss}
        numberOfLines={1}
        style={styles.filterSummary}
      >
        {filterSummary}
      </AppText>
      <Button
        variant="outline"
        size="sm"
        icon="settings"
        onPress={() => setFiltersOpen(true)}
        accessibilityLabel={t("experimental.mixed.filters")}
        accessibilityState={{ expanded: filtersOpen }}
      >
        {t("experimental.mixed.filters")}
      </Button>
    </View>
  );
  const filtersSheet = (
    <Sheet
      visible={filtersOpen}
      onClose={() => setFiltersOpen(false)}
      maxHeightRatio={0.72}
      header={
        <View style={styles.sheetHeader}>
          <View style={styles.sheetHeaderCopy}>
            <AppText variant="section">{t("experimental.mixed.filters")}</AppText>
            <AppText variant="micro" color={colors.moss} numberOfLines={1}>
              {filterSummary}
            </AppText>
          </View>
          <IconButton
            icon="close"
            label={t("common.close")}
            color={colors.mutedStrong}
            onPress={() => setFiltersOpen(false)}
          />
        </View>
      }
      footer={
        <Button onPress={() => setFiltersOpen(false)}>{t("common.done")}</Button>
      }
    >
      <View style={styles.filterGroup}>
        <AppText variant="label">{t("experimental.mixed.modeLabel")}</AppText>
        <Segmented
          options={modeOptions}
          value={mode}
          onChange={handleModeChange}
          label={t("experimental.mixed.modeLabel")}
          variant="pill"
        />
      </View>
      {hasInstagramPlatform ? (
        <View style={styles.filterGroup}>
          <AppText variant="label">
            {t("experimental.mixed.platformInstagram")}
          </AppText>
          <Segmented
            options={kindOptions}
            value={instagramKind}
            onChange={handleKindChange}
            label={t("experimental.tabsLabel")}
            variant="pill"
          />
        </View>
      ) : null}
    </Sheet>
  );
  const sessionExpired = error === INSTAGRAM_SESSION_EXPIRED;
  const errorRetryAction = (
    <TextButton onPress={retryInitial}>{t("experimental.retry")}</TextButton>
  );
  const errorRefreshAction = (
    <TextButton onPress={handleRefresh} disabled={refreshing || loading}>
      {t("experimental.retry")}
    </TextButton>
  );
  const reconnectAction = (
    <TextButton onPress={openAccounts}>
      {t("settings.experimental.reconnect")}
    </TextButton>
  );
  const storiesHasUnseen = useMemo(() => {
    if (!hasInstagramPlatform || !accountId || storiesTray.length === 0) {
      return false;
    }
    const now = Date.now();
    return storiesTray.some(
      (entry) => !isStoryUserSeen(entry, accountId, storiesSeen, now),
    );
  }, [accountId, hasInstagramPlatform, storiesSeen, storiesTray]);
  const storiesAvailable =
    hasInstagramPlatform && Boolean(accountId) && storiesTray.length > 0;
  const storiesViewerNode = (
    <ExperimentalStoriesViewer
      key={storiesViewer?.openKey ?? 0}
      visible={storiesViewer !== null}
      openKey={storiesViewer?.openKey ?? 0}
      tray={storiesTray}
      accountId={hasInstagramPlatform ? accountId : null}
      seen={storiesSeen}
      selfPk={storiesSelfPk ?? null}
      initialPosition={storiesViewer?.position ?? null}
      onClose={closeStories}
      onSeen={handleStoriesSeen}
    />
  );
  const reelsStateOverlay = isReels ? (
    <ExperimentalReelsTopOverlay
      mode={mode}
      onModeChange={handleModeChange}
      onBack={onBack}
      onOpenFilters={() => setFiltersOpen(true)}
      filtersOpen={filtersOpen}
      onOpenTikTokChats={onOpenTikTokChats}
      showStories={storiesAvailable}
      storiesUnseen={storiesHasUnseen}
      onOpenStories={openStories}
    />
  ) : null;

  if ((loading || (isReels && loadingMore)) && items.length === 0) {
    return (
      <View style={isReels ? styles.reelsStateRoot : styles.center}>
        <View
          style={styles.center}
          pointerEvents={isReels ? "none" : "auto"}
        >
          <ActivityIndicator size="small" color={colors.muted} />
          <AppText variant="meta" color={colors.muted}>
            {t("experimental.mixed.loading")}
          </AppText>
        </View>
        {reelsStateOverlay}
        {isReels ? filtersSheet : null}
        {storiesViewerNode}
      </View>
    );
  }

  if (error && items.length === 0) {
    return (
      <View style={styles.root}>
        {isReels ? null : <View style={styles.filterBar}>{filterBar}</View>}
        <ScrollView
          style={styles.root}
          contentContainerStyle={[
            styles.errorContent,
            { paddingBottom: space.xl + insets.bottom },
            isReels ? { paddingTop: insets.top + 72 } : null,
          ]}
          showsVerticalScrollIndicator={false}
        >
          <Notice
            tone="danger"
            action={
              sessionExpired ? (
                <View style={styles.noticeActions}>
                  {reconnectAction}
                  {errorRetryAction}
                </View>
              ) : (
                errorRetryAction
              )
            }
          >
            {unavailableMessage ? `${unavailableMessage} ${error}` : error}
          </Notice>
        </ScrollView>
        {reelsStateOverlay}
        {filtersSheet}
        {storiesViewerNode}
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <View style={styles.root}>
        {isReels ? null : <View style={styles.filterBar}>{filterBar}</View>}
        <ScrollView
          style={styles.root}
          contentContainerStyle={[
            styles.emptyContent,
            { paddingBottom: space.xl + insets.bottom },
            isReels ? { paddingTop: insets.top + 72 } : null,
          ]}
          refreshControl={refreshControl}
          showsVerticalScrollIndicator={false}
          alwaysBounceVertical
        >
          {hasInstagramPlatform && accountId ? (
            <View style={styles.emptyStories}>
              <ExperimentalStoriesTray
                tray={storiesTray}
                accountId={accountId}
                seen={storiesSeen}
                loading={storiesLoading}
                selfPk={storiesSelfPk ?? null}
                onOpen={openStoriesAt}
              />
            </View>
          ) : null}
          <EmptyState
            title={
              caughtUp
                ? t("experimental.reels.caughtUpTitle")
                : tiktokEmpty && !unavailableMessage
                ? t("experimental.mixed.tiktokEmptyTitle")
                : t("experimental.mixed.noPostsTitle")
            }
            body={
              loadMoreError
                ? loadMoreError
                : caughtUp
                ? t("experimental.reels.caughtUpBody")
                : unavailableMessage && tiktokEmpty
                ? `${unavailableMessage} ${t("experimental.mixed.tiktokEmptyBody")}`
                : unavailableMessage
                  ? unavailableMessage
                  : tiktokEmpty
                    ? t("experimental.mixed.tiktokEmptyBody")
                    : t("experimental.mixed.noPostsBody")
            }
            action={
              caughtUp ? (
                <TextButton onPress={checkForNewReels}>
                  {t("experimental.reels.checkAgain")}
                </TextButton>
              ) : hasMore ? (
                <TextButton onPress={() => void loadMore()}>
                  {t("experimental.loadMore")}
                </TextButton>
              ) : tiktokEmpty ? (
                <TextButton
                  onPress={() =>
                    router.push({
                      pathname: "/(app)/settings/[section]",
                      params: { section: "experimental" },
                    })
                  }
                >
                  {t("experimental.openSettings")}
                </TextButton>
              ) : undefined
            }
          />
        </ScrollView>
        {reelsStateOverlay}
        {filtersSheet}
        {storiesViewerNode}
      </View>
    );
  }

  const actionPost = actionsPost;
  const actionPostKey = actionPost ? feedPostKey(actionPost) : null;
  const actionLikeKey = actionPost ? likeStorageKey(actionPost) : null;
  const actionLiked = actionPost
    ? effectiveLikeState(
        actionPost.likeCount,
        actionLikeKey ? likes[actionLikeKey] : undefined,
      ).liked
    : false;
  const actionSaving = actionPostKey ? savingKeys.has(actionPostKey) : false;
  const actionLikeSupported =
    Boolean(accountId) && likesAccountSupported && !likeUnsupported;
  const postActions: PostActionItem[] = [];
  if (actionPost) {
    if (
      actionLikeSupported &&
      actionPost.platform === "instagram" &&
      feedLikeMediaId(actionPost) !== null
    ) {
      postActions.push({
        key: "like",
        icon: "heart",
        label: actionLiked
          ? t("experimental.actions.unlike")
          : t("experimental.actions.like"),
        onPress: () => {
          const target = actionPost;
          setActionsPost(null);
          const accepted = applyLike(target, !actionLiked);
          if (accepted && !actionLiked) {
            if (reducedMotion) {
              cardTargetsRef.current.get(feedPostKey(target))?.pulse();
            } else {
              pendingLikeRef.current = target;
            }
          } else {
            pendingLikeRef.current = null;
          }
        },
      });
    }
    postActions.push(
      {
        key: "send",
        icon: "send",
        label: t("experimental.actions.send"),
        hint: t("experimental.actions.sendHint"),
        onPress: () => handleSendPost(actionPost),
      },
      {
        key: "share",
        icon: "share",
        label: t("experimental.actions.share"),
        hint: t("experimental.actions.shareHint"),
        onPress: () => handleSharePost(actionPost),
      },
      ...(feedPlatformActionCapabilities(actionPost.platform).save
        ? [
            {
              key: "save",
              icon: "download" as const,
              label: actionSaving
                ? t("experimental.actions.saving")
                : t("experimental.actions.save"),
              busy: actionSaving,
              onPress: () => handleSavePost(actionPost),
            },
          ]
        : []),
      {
        key: "open",
        icon: "link",
        label: t(feedOpenActionLabelKey(actionPost.platform)),
        disabled: !feedPermalink(actionPost),
        onPress: () => handleOpenPost(actionPost),
      },
      {
        key: "hide",
        icon: "close",
        label: t("experimental.actions.notInterested"),
        tone: "danger",
        onPress: () => handleHidePost(actionPost),
      },
    );
  }

  return (
    <View style={styles.root}>
      {isReels ? (
        <ExperimentalReels
          posts={items}
          resetKey={`${accountId ?? "none"}|${platformKey}|${instagramKind}|${mode}`}
          appActive={appActive}
          screenFocused={isFocused}
          interrupted={covered}
          downloadPolicy={downloadPolicy}
          network={network}
          loading={loading}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          hasMore={hasMore}
          loadingMore={loadingMore}
          loadMoreError={loadMoreError}
          onLoadMore={handleReelsEndReached}
          caughtUp={caughtUp}
          onCheckAgain={checkForNewReels}
          onRetryLoadMore={retryLoadMore}
          error={error}
          unavailableMessage={unavailableMessage}
          sessionExpired={sessionExpired}
          onRetryError={handleRefresh}
          onReconnect={openAccounts}
          onViewableItemsChanged={onViewableItemsChanged}
          mode={mode}
          onModeChange={handleModeChange}
          onBack={onBack}
          onOpenFilters={() => setFiltersOpen(true)}
          filtersOpen={filtersOpen}
          onOpenTikTokChats={onOpenTikTokChats}
          showStories={storiesAvailable}
          storiesUnseen={storiesHasUnseen}
          onOpenStories={openStories}
          getLikeOverride={getLikeOverrideForReel}
          likeSupportedFor={likeSupportedForReel}
          commentsSupportedFor={commentsSupportedFor}
          onOpenComments={openComments}
          savingKeys={savingKeys}
          onLike={applyLike}
          onSend={handleSendPost}
          onShare={handleSharePost}
          onSave={handleSavePost}
          onOpenActions={openActions}
          onRefreshPost={refreshPostForPlayback}
          registerTargets={registerCardTargets}
        />
      ) : (
        <>
          <FlashList
            ref={listRef}
            data={items}
            keyExtractor={(item) => feedPostKey(item)}
            renderItem={renderItem}
            ItemSeparatorComponent={FeedSeparator}
            ListHeaderComponent={
              <View style={styles.listHeader}>
                {hasInstagramPlatform && accountId ? (
                  <ExperimentalStoriesTray
                    tray={storiesTray}
                    accountId={accountId}
                    seen={storiesSeen}
                    loading={storiesLoading}
                    selfPk={storiesSelfPk ?? null}
                    onOpen={openStoriesAt}
                  />
                ) : null}
                {filterBar}
                {error || unavailableMessage ? (
                  <Notice
                    tone={error ? "danger" : "offline"}
                    action={
                      error ? (
                        sessionExpired ? (
                          <View style={styles.noticeActions}>
                            {reconnectAction}
                            {errorRefreshAction}
                          </View>
                        ) : (
                          errorRefreshAction
                        )
                      ) : undefined
                    }
                  >
                    {error && unavailableMessage
                      ? `${unavailableMessage} ${error}`
                      : error ?? unavailableMessage}
                  </Notice>
                ) : null}
              </View>
            }
            ListFooterComponent={
              loadingMore ? (
                <View style={styles.footer}>
                  <ActivityIndicator size="small" color={colors.muted} />
                  <AppText variant="micro" color={colors.muted}>
                    {t("experimental.mixed.loadingMore")}
                  </AppText>
                </View>
              ) : loadMoreError ? (
                <View style={styles.footerNotice}>
                  <Notice
                    tone="danger"
                    action={<TextButton onPress={retryLoadMore}>{t("experimental.retry")}</TextButton>}
                  >
                    {loadMoreError}
                  </Notice>
                </View>
              ) : (
                <View style={styles.footerSpacer} />
              )
            }
            refreshControl={refreshControl}
            onEndReached={() => {
              if (hasMore && !loadMoreError && !loading && !refreshing) {
                void loadMore();
              }
            }}
            onEndReachedThreshold={0.6}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={FEED_VIEWABILITY}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: space.xl + insets.bottom },
            ]}
            accessibilityLabel={t("experimental.mixed.listLabel")}
          />
          <FeedViewer
            viewer={viewer}
            reducedMotion={reducedMotion}
            chromeVisible={chromeVisible}
            onToggleChrome={toggleChrome}
            onClose={closeViewer}
            onShare={handleSharePost}
            onRefreshMedia={async (post, media) => {
              const fresh = await refreshPostForPlayback(post);
              if (!fresh) return null;
              const nextMedia =
                fresh.media.find((entry) => entry.id === media.id) ??
                fresh.media[0] ??
                null;
              if (!nextMedia) return null;
              setViewer({ post: fresh, media: nextMedia });
              return { post: fresh, media: nextMedia };
            }}
          />
        </>
      )}
      {filtersSheet}
      {storiesViewerNode}
      <PostActionsSheet
        visible={actionsPost !== null}
        title={t("experimental.actions.actionsTitle")}
        subtitle={actionsPost ? `@${actionsPost.author.username}` : undefined}
        actions={postActions}
        onClose={closeActions}
        onClosed={handleActionsClosed}
      />
      <CommentsSheet
        target={commentsTarget}
        onClose={closeComments}
        onCountChange={handleCommentCount}
      />
      <SendToChatSheet
        visible={sendTarget !== null}
        onClose={closeSend}
        text={sendTarget ? feedSendText(sendTarget) : null}
        onSent={handleSent}
      />
      {toast ? (
        <View
          style={[
            styles.toastWrap,
            { paddingBottom: insets.bottom + space.md },
          ]}
          pointerEvents="box-none"
        >
          <View style={styles.toastCard}>
            <Notice
              tone={toast.tone === "error" ? "danger" : "plain"}
              action={
                toast.actionLabel && toast.onAction ? (
                  <TextButton
                    onPress={() => {
                      const action = toast.onAction;
                      clearToastTimer();
                      setToast(null);
                      action?.();
                    }}
                  >
                    {toast.actionLabel}
                  </TextButton>
                ) : undefined
              }
            >
              {toast.message}
            </Notice>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function FeedSeparator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  reelsStateRoot: { flex: 1, backgroundColor: colors.ground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  filterBar: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 44,
  },
  filterSummary: { flex: 1 },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  sheetHeaderCopy: { flex: 1, gap: 2, minWidth: 0 },
  filterGroup: { gap: space.sm },
  noticeActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  listContent: { paddingBottom: space.xl },
  emptyStories: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  separator: { height: rules.line, backgroundColor: colors.rule },
  listHeader: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    gap: space.sm,
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingVertical: space.xl,
  },
  footerNotice: {
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
  },
  footerSpacer: { height: space.xl },
  emptyContent: { flexGrow: 1, paddingBottom: space.xl },
  errorContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.xl,
    gap: space.md,
  },

  card: { backgroundColor: colors.ground },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.raised,
    overflow: "hidden",
  },
  avatarFallback: { alignItems: "center", justifyContent: "center" },
  avatarInitials: {
    fontFamily: fonts.uiSemibold,
    fontSize: scale.meta,
    lineHeight: scale.meta * 1.2,
  },
  authorCopy: { flex: 1, minWidth: 0, gap: 1 },
  authorName: {
    fontFamily: fonts.uiSemibold,
    fontSize: scale.ui,
    lineHeight: scale.ui * 1.3,
    color: colors.ink,
  },
  platformPill: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.raised,
  },
  timestamp: { flexShrink: 0 },
  cardBody: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: space.sm,
  },
  caption: { color: colors.ink },
  metaRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  metaItem: { flexDirection: "row", alignItems: "center", gap: space.xs },
  actionsRow: {
    flexDirection: "row",
    // Five actions with long labels do not fit every phone and font scale.
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    paddingTop: space.xs,
    borderTopWidth: rules.line,
    borderTopColor: colors.rule,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: space.xs,
    borderRadius: radius.control,
  },
  actionPressed: { opacity: 0.55 },
  actionBusy: { opacity: 0.6 },
  swipeBadge: {
    position: "absolute",
    top: 110,
    zIndex: 5,
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.paper,
    borderWidth: rules.line,
    borderColor: colors.rule,
    shadowColor: colors.ink,
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  swipeLikeBadge: { left: space.lg },
  swipeSkipBadge: { right: space.lg },
  toastWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.md,
    zIndex: 20,
  },
  toastCard: {
    backgroundColor: colors.paper,
    borderRadius: radius.card,
    borderWidth: rules.line,
    borderColor: colors.rule,
    paddingVertical: space.xs,
    paddingHorizontal: space.xs,
    shadowColor: colors.ink,
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
    elevation: 8,
  },

  mediaFrame: { backgroundColor: colors.skeleton, overflow: "hidden" },
  mediaPressed: { opacity: 0.92 },
  mediaImage: { backgroundColor: colors.skeleton },
  mediaFallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    gap: space.sm,
  },
  mediaManualLoad: {
    alignItems: "center",
    justifyContent: "center",
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.paper,
    borderWidth: rules.line,
    borderColor: colors.rule,
  },
  playOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  playBadge: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.tintSolid,
    alignItems: "center",
    justifyContent: "center",
  },
  durationPill: {
    position: "absolute",
    right: space.sm,
    bottom: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.compact,
    backgroundColor: colors.scrim,
  },

  carouselFrame: { backgroundColor: colors.skeleton, overflow: "hidden" },
  carouselCount: {
    position: "absolute",
    top: space.sm,
    right: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
  },
  carouselDotsWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: space.sm,
    alignItems: "center",
  },
  carouselDots: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
  },
  carouselDot: { width: 6, height: 6, borderRadius: radius.pill },

  viewerRoot: { flex: 1, backgroundColor: colors.ground },
  viewerBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
    backgroundColor: colors.scrim,
  },
  viewerBarCopy: { flex: 1, gap: 2 },
  viewerClose: {
    position: "absolute",
    right: space.sm,
    backgroundColor: colors.ground,
    borderWidth: rules.line,
    borderColor: colors.rule,
    borderRadius: radius.pill,
  },
  viewerShare: {
    position: "absolute",
    right: space.sm + 50,
    backgroundColor: colors.ground,
    borderWidth: rules.line,
    borderColor: colors.rule,
    borderRadius: radius.pill,
  },
  viewerUnavailable: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingHorizontal: space.xl,
  },
});
