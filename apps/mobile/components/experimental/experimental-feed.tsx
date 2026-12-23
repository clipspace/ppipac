/**
 * Experimental mixed feed view: Instagram (first real source) and the TikTok
 * stub share one FlashList, one cache path and one mixing algorithm.
 *
 * Read-only for now: likes, sending, gestures and downloads arrive in later
 * phases. Video opens in the existing FullscreenVideo (shared playback
 * arbiter), so only one clip can ever play across the app.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Image } from "expo-image";
import { FlashList, useRecyclingState } from "@shopify/flash-list";
import { useIsFocused, useRouter } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FullscreenVideo } from "@/components/video-player";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Segmented } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import {
  feedMediaAspect,
  feedPlatformLabelKey,
  feedPostKey,
  mergeFeedPosts,
  type FeedPost,
  type FeedPostMedia,
  type FeedPlatform,
} from "@/lib/experimental-feed";
import {
  createFeedSourceForPlatform,
  loadFeedPageWithCache,
  type FeedSource,
  type InstagramFeedKind,
} from "@/lib/experimental-feed-source";
import {
  compactInstagramCount,
  INSTAGRAM_SESSION_EXPIRED,
  instagramFeedError,
  instagramRelativeTime,
} from "@/lib/experimental-instagram";
import {
  getFeedCacheGeneration,
  readFeedFeedbackState,
  subscribeFeedCacheCleared,
  writeFeedFeedbackState,
} from "@/lib/feed-cache";
import {
  createFeedSessionSeed,
  mergeRefreshedMix,
  mixFeedPosts,
  type FeedMode,
} from "@/lib/feed-mix";
import { formatDuration, initials } from "@/lib/format";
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

interface FeedViewerSelection {
  post: FeedPost;
  media: FeedPostMedia;
}

interface FeedViewToken {
  isViewable?: boolean;
  item?: FeedPost | null;
}

const IMPRESSION_VIEW_MS = 2000;
const FEED_VIEWABILITY = { itemVisiblePercentThreshold: 50 };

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

function MediaArtwork({ media }: { media: FeedPostMedia }) {
  const reducedMotion = useReducedMotion();
  const isVideo = media.kind === "video";
  const posterUri = media.url;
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
  onOpenMedia,
}: {
  post: FeedPost;
  media: FeedPostMedia;
  cardWidth: number;
  onOpenMedia: (post: FeedPost, media: FeedPostMedia) => void;
}) {
  const aspect = feedMediaAspect(media);
  return (
    <Pressable
      onPress={() => onOpenMedia(post, media)}
      accessibilityRole="button"
      accessibilityLabel={mediaAccessibilityLabel(post, media, 0, 1)}
      accessibilityHint={translateCurrent("a11y.opensFullScreen")}
      style={({ pressed }) => [
        styles.mediaFrame,
        { width: cardWidth, aspectRatio: aspect },
        pressed ? styles.mediaPressed : null,
      ]}
    >
      <MediaArtwork media={media} />
    </Pressable>
  );
}

function MediaCarousel({
  post,
  media,
  cardWidth,
  onOpenMedia,
}: {
  post: FeedPost;
  media: readonly FeedPostMedia[];
  cardWidth: number;
  onOpenMedia: (post: FeedPost, media: FeedPostMedia) => void;
}) {
  const key = feedPostKey(post);
  const [page, setPage] = useRecyclingState(0, [key]);
  const first = media[0];
  if (!first) return null;

  const count = media.length;
  const frameHeight = Math.max(
    1,
    Math.round(cardWidth / feedMediaAspect(first)),
  );
  const safePage = Math.min(page, count - 1);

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
        {media.map((entry, index) => (
          <Pressable
            key={entry.id}
            onPress={() => onOpenMedia(post, entry)}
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
            <MediaArtwork media={entry} />
          </Pressable>
        ))}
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

function FeedPostCard({
  post,
  cardWidth,
  onOpenMedia,
}: {
  post: FeedPost;
  cardWidth: number;
  onOpenMedia: (post: FeedPost, media: FeedPostMedia) => void;
}) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const avatarUri = post.author.avatarUrl;
  const [avatarFailed, setAvatarFailed] = useRecyclingState(false, [
    avatarUri,
  ]);
  const timestamp = useMemo(
    () => instagramRelativeTime(post.takenAt),
    [post.takenAt],
  );
  const caption = post.caption.trim();
  const authorName = post.author.displayName || post.author.username;
  const showAvatar = Boolean(avatarUri) && !avatarFailed;
  const firstMedia = post.media[0];
  const likes = compactInstagramCount(post.likeCount ?? 0);
  const comments = compactInstagramCount(post.commentCount ?? 0);
  const commentWord =
    post.commentCount === 1
      ? t("experimental.feed.commentOne")
      : t("experimental.feed.commentMany");

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        {showAvatar && avatarUri ? (
          <Image
            source={{ uri: avatarUri }}
            style={styles.avatar}
            contentFit="cover"
            transition={reducedMotion ? 0 : motion.duration.quick}
            onError={() => setAvatarFailed(true)}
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
      </View>

      {firstMedia ? (
        post.media.length > 1 ? (
          <MediaCarousel
            post={post}
            media={post.media}
            cardWidth={cardWidth}
            onOpenMedia={onOpenMedia}
          />
        ) : (
          <SingleMedia
            post={post}
            media={firstMedia}
            cardWidth={cardWidth}
            onOpenMedia={onOpenMedia}
          />
        )
      ) : null}

      <View style={styles.cardBody}>
        {caption ? (
          <AppText variant="reading" color={colors.ink} style={styles.caption}>
            {post.caption}
          </AppText>
        ) : null}

        {(post.likeCount !== undefined ||
          post.commentCount !== undefined) ? (
          <View style={styles.metaRow}>
            <View style={styles.metaItem}>
              <Icon name="star" size={14} color={colors.muted} />
              <AppText variant="meta" color={colors.muted}>
                {likes}
              </AppText>
            </View>
            <AppText variant="meta" color={colors.muted}>
              ·
            </AppText>
            <View style={styles.metaItem}>
              <Icon name="chat" size={14} color={colors.muted} />
              <AppText variant="meta" color={colors.muted}>
                {`${comments} ${commentWord}`}
              </AppText>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function FeedViewer({
  viewer,
  reducedMotion,
  chromeVisible,
  onToggleChrome,
  onClose,
}: {
  viewer: FeedViewerSelection | null;
  reducedMotion: boolean;
  chromeVisible: boolean;
  onToggleChrome: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const animationType = reducedMotion ? ("none" as const) : ("fade" as const);
  const post = viewer?.post ?? null;
  const media = viewer?.media ?? null;
  const poster = media?.url ? { uri: media.url } : null;
  const videoUri =
    media && media.kind === "video" && media.videoUrl
      ? media.videoUrl
      : null;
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
          videoUri ? (
            <>
              <FullscreenVideo
                id={`${feedPostKey(post)}:${media.id}`}
                uri={videoUri}
                poster={poster}
                label={label}
                active
                chromeVisible={chromeVisible}
                onToggleChrome={onToggleChrome}
                onDismiss={onClose}
                controlsBottom={insets.bottom + space.xl}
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
}: {
  accountId: string | null;
  platforms: FeedPlatform[];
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

  const [instagramKind, setInstagramKind] =
    useState<InstagramFeedKind>("feed");
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );
  const [mode, setMode] = useState<FeedMode>("forYou");
  const modeRef = useRef<FeedMode>(mode);
  modeRef.current = mode;
  const [items, setItems] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(
    null,
  );
  const [viewer, setViewer] = useState<FeedViewerSelection | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);

  const seedRef = useRef(createFeedSessionSeed());
  const sourcesRef = useRef<FeedSource[]>([]);
  const poolByPlatformRef = useRef(new Map<FeedPlatform, FeedPost[]>());
  const cursorsRef = useRef(new Map<FeedPlatform, string | null>());
  const displayRef = useRef<FeedPost[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const impressionsRef = useRef<Set<string>>(new Set());
  const feedbackLoadedRef = useRef(false);
  const feedbackDirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewableRef = useRef<Set<string>>(new Set());
  const firstViewableKeyRef = useRef<string | null>(null);
  const impressionTimersRef = useRef<
    Map<string, ReturnType<typeof setTimeout>>
  >(new Map());
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);
  const trackingActive = isFocused && appActive;
  const trackingActiveRef = useRef(trackingActive);
  trackingActiveRef.current = trackingActive;

  const sources = useMemo(
    () =>
      platforms.map((platform) =>
        createFeedSourceForPlatform(platform, {
          accountId,
          kind: instagramKind,
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [platformKey, accountId, instagramKind],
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
      seenRef.current = new Set(state.seen);
      impressionsRef.current = new Set(state.impressions);
    } catch {
      // Missing/corrupt history just starts empty.
    }
    if (getFeedCacheGeneration() === generation) {
      feedbackLoadedRef.current = true;
    }
  }, []);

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
    return mixFeedPosts(allPoolPosts(), {
      seed: seedRef.current,
      nowMs: Date.now(),
      mode: nextMode,
      seenKeys: seenRef.current,
      impressionKeys: impressionsRef.current,
    });
  }, [allPoolPosts]);

  const publish = useCallback(
    (nextMode: FeedMode, append: boolean) => {
      const mixed = mixNow(nextMode);
      if (!append) {
        displayRef.current = mixed;
        setItems(mixed);
        setHasMore(hasAnyMore());
        return;
      }
      const existingKeys = new Set(displayRef.current.map(feedPostKey));
      const fresh = mixed.filter((post) => !existingKeys.has(feedPostKey(post)));
      if (fresh.length === 0) {
        setHasMore(hasAnyMore());
        return;
      }
      const next = [...displayRef.current, ...fresh];
      displayRef.current = next;
      setItems(next);
      setHasMore(hasAnyMore());
    },
    [hasAnyMore, mixNow],
  );

  const publishRefreshed = useCallback(
    (nextMode: FeedMode) => {
      const mixed = mixNow(nextMode);
      const next = mergeRefreshedMix(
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

      const activeSources = sourcesRef.current;
      const feedbackPromise = loadFeedbackOnce();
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
        const pagePosts = result.page.items;
        // On a pull-to-refresh, replace the first page but keep older
        // scrollback posts; initial load resets from the cached/network page.
        poolByPlatformRef.current.set(
          done.source.platform,
          refresh && current ? mergeFeedPosts(pagePosts, current) : pagePosts,
        );
        cursorsRef.current.set(done.source.platform, result.page.nextCursor);
        if (result.revalidate) {
          staleRevalidations.push({
            source: done.source,
            promise: result.revalidate,
          });
        }
      }

      setUnavailableMessage(messages.length > 0 ? messages.join(" ") : null);
      if (firstFailure) setError(firstFailure);
      publish(modeRef.current, false);
      setLoading(false);
      setRefreshing(false);

      for (const stale of staleRevalidations) {
        void stale.promise.then((fresh) => {
          if (!fresh || requestRef.current !== request) return;
          const current =
            poolByPlatformRef.current.get(stale.source.platform) ?? [];
          poolByPlatformRef.current.set(
            stale.source.platform,
            mergeFeedPosts(fresh.items, current),
          );
          cursorsRef.current.set(
            stale.source.platform,
            fresh.nextCursor,
          );
          if (requestRef.current === request) publishRefreshed(modeRef.current);
        });
      }
    },
    [accountId, beginRequest, loadFeedbackOnce, publish, publishRefreshed],
  );

  const loadMore = useCallback(async () => {
    if (loading || refreshing || loadingMoreRef.current) return;
    const pending = sourcesRef.current.filter(
      (source) =>
        source.available &&
        (cursorsRef.current.get(source.platform) ?? null) !== null,
    );
    if (pending.length === 0) return;
    const request = requestRef.current;
    const controller = beginRequest();
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const pages = await Promise.all(
        pending.map(async (source) => {
          const cursor = cursorsRef.current.get(source.platform) ?? null;
          if (cursor === null) return { source, page: null, error: null };
          try {
            const page = await source.fetchPage(cursor, controller.signal);
            return { source, page, error: null };
          } catch (cause) {
            return {
              source,
              page: null,
              error: instagramFeedError(
                cause,
                source.kind === "reels" ? "reels" : "feed",
              ),
            };
          }
        }),
      );
      if (requestRef.current !== request || controller.signal.aborted) return;
      let firstError: string | null = null;
      for (const done of pages) {
        if (done.error) firstError = firstError ?? done.error;
        if (!done.page) continue;
        const current =
          poolByPlatformRef.current.get(done.source.platform) ?? [];
        poolByPlatformRef.current.set(
          done.source.platform,
          mergeFeedPosts(current, done.page.items),
        );
        cursorsRef.current.set(done.source.platform, done.page.nextCursor);
      }
      if (firstError) setLoadMoreError(firstError);
      publish(modeRef.current, true);
    } finally {
      if (requestRef.current === request) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [beginRequest, loading, publish, refreshing]);

  useEffect(() => {
    poolByPlatformRef.current = new Map();
    cursorsRef.current = new Map();
    displayRef.current = [];
    firstViewableKeyRef.current = null;
    viewableRef.current = new Set();
    setItems([]);
    setHasMore(false);
    setViewer(null);
    setChromeVisible(true);
    void loadFirst(false);
    return () => {
      requestRef.current += 1;
      abortRef.current?.abort();
    };
    // Load once per account/platform/kind set; `loadFirst` changes with mode,
    // so mode switches are handled separately below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, platformKey, instagramKind]);

  useEffect(() => {
    return subscribeFeedCacheCleared(() => {
      seenRef.current = new Set();
      impressionsRef.current = new Set();
      feedbackDirtyRef.current = false;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      for (const timer of impressionTimersRef.current.values()) {
        clearTimeout(timer);
      }
      impressionTimersRef.current.clear();
      viewableRef.current = new Set();
      firstViewableKeyRef.current = null;
    });
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of impressionTimersRef.current.values()) {
        clearTimeout(timer);
      }
      impressionTimersRef.current.clear();
      if (displayRef.current.length > 0) flushFeedback();
    };
  }, [flushFeedback]);

  const handleRefresh = useCallback(() => {
    if (loading || refreshing) return;
    void loadFirst(true);
  }, [loadFirst, loading, refreshing]);

  const retryInitial = useCallback(() => {
    void loadFirst(false);
  }, [loadFirst]);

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
      publish(next, false);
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
    for (const key of viewableRef.current) {
      if (
        impressionsRef.current.has(key) ||
        impressionTimersRef.current.has(key)
      ) {
        continue;
      }
      const timer = setTimeout(() => {
        impressionTimersRef.current.delete(key);
        if (!trackingActiveRef.current) return;
        if (!viewableRef.current.has(key)) return;
        if (impressionsRef.current.has(key)) return;
        impressionsRef.current.add(key);
        if (!seenRef.current.has(key)) seenRef.current.add(key);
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
      return;
    }
    scheduleImpressionTimers();
  }, [clearImpressionTimers, scheduleImpressionTimers, trackingActive]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: FeedViewToken[] }) => {
      const next = new Set<string>();
      let first: string | null = null;
      for (const token of viewableItems) {
        if (!token.isViewable || !token.item) continue;
        const key = feedPostKey(token.item);
        if (first === null) first = key;
        next.add(key);
        if (trackingActiveRef.current && !seenRef.current.has(key)) {
          seenRef.current.add(key);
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
      scheduleImpressionTimers();
    },
  ).current;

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
    ({ item }: { item: FeedPost }) => (
      <FeedPostCard post={item} cardWidth={cardWidth} onOpenMedia={openMedia} />
    ),
    [cardWidth, openMedia],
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

  const modeOptions: Array<{ value: FeedMode; label: string }> = [
    { value: "forYou", label: t("experimental.mixed.modeForYou") },
    { value: "following", label: t("experimental.mixed.modeFollowing") },
  ];
  const kindOptions: Array<{ value: InstagramFeedKind; label: string }> = [
    { value: "feed", label: t("experimental.tabFeed") },
    { value: "reels", label: t("experimental.tabReels") },
  ];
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
    <TextButton onPress={() => router.push("/(app)/accounts")}>
      {t("settings.experimental.reconnect")}
    </TextButton>
  );

  if (loading && items.length === 0) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="small" color={colors.muted} />
        <AppText variant="meta" color={colors.muted}>
          {t("experimental.mixed.loading")}
        </AppText>
      </View>
    );
  }

  if (error && items.length === 0) {
    return (
      <ScrollView
        style={styles.root}
        contentContainerStyle={[
          styles.errorContent,
          { paddingBottom: space.xl + insets.bottom },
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
    );
  }

  if (items.length === 0) {
    return (
      <ScrollView
        style={styles.root}
        contentContainerStyle={[
          styles.emptyContent,
          { paddingBottom: space.xl + insets.bottom },
        ]}
        refreshControl={refreshControl}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
      >
        <EmptyState
          title={
            unavailableMessage
              ? t("experimental.mixed.noPostsTitle")
              : t("experimental.mixed.noPostsTitle")
          }
          body={
            unavailableMessage
              ? unavailableMessage
              : t("experimental.mixed.noPostsBody")
          }
          action={
            hasMore ? (
              <TextButton onPress={() => void loadMore()}>
                {t("experimental.loadMore")}
              </TextButton>
            ) : undefined
          }
        />
      </ScrollView>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.modeBar}>
        <Segmented
          options={modeOptions}
          value={mode}
          onChange={handleModeChange}
          label={t("experimental.mixed.modeLabel")}
          variant="pill"
        />
        {hasInstagramPlatform ? (
          <Segmented
            options={kindOptions}
            value={instagramKind}
            onChange={setInstagramKind}
            label={t("experimental.tabsLabel")}
            variant="pill"
          />
        ) : null}
      </View>
      <FlashList
        data={items}
        keyExtractor={(item) => feedPostKey(item)}
        renderItem={renderItem}
        ItemSeparatorComponent={FeedSeparator}
        ListHeaderComponent={
          error || unavailableMessage ? (
            <View style={styles.listHeader}>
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
            </View>
          ) : null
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
      />
    </View>
  );
}

function FeedSeparator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  modeBar: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
  },
  noticeActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  listContent: { paddingBottom: space.xl },
  separator: { height: rules.line, backgroundColor: colors.rule },
  listHeader: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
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

  mediaFrame: { backgroundColor: colors.skeleton, overflow: "hidden" },
  mediaPressed: { opacity: 0.92 },
  mediaImage: { backgroundColor: colors.skeleton },
  mediaFallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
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
  viewerUnavailable: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingHorizontal: space.xl,
  },
});
