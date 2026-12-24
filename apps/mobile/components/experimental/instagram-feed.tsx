import { m3MotionPatterns } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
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
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";;
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FullscreenVideo } from "@/components/video-player";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { api } from "@/lib/api";
import {
  compactInstagramCount,
  feedMediaAspect,
  instagramFeedError,
  instagramRelativeTime,
  walkInstagramNextPage,
} from "@/lib/experimental-instagram";
import { formatDuration, initials } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { translateCurrent } from "@/lib/i18n/locales";
import { m3Media, m3Colors, withAlpha, createStyles, useThemeVersion, colors,
  fonts,
  radius,
  rules,
  space,
  type as scale,
} from "@/lib/theme";
import { motion } from "@/lib/motion";
import type { InstagramFeedItem, InstagramFeedMedia } from "@/lib/types";

interface FeedFailure {
  message: string;
}

interface FeedViewerSelection {
  item: InstagramFeedItem;
  media: InstagramFeedMedia;
}

const MAX_EMPTY_PAGE_HOPS = 10;

function mediaAccessibilityLabel(
  item: InstagramFeedItem,
  media: InstagramFeedMedia,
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
    media.kind === "video" ? formatDuration(media.duration_ms) : "";
  return translateCurrent("experimental.mediaLabel", {
    kind,
    position,
    username: item.author.username,
    duration: duration ? `, ${duration}` : "",
  });
}

function FeedSeparator() {
  useThemeVersion();
  return <View style={styles.separator} />;
}

function MediaArtwork({ media }: { media: InstagramFeedMedia }) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const isVideo = media.kind === "video";
  const posterUri = media.url;
  const duration = isVideo ? formatDuration(media.duration_ms) : "";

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
  item,
  media,
  cardWidth,
  onOpenMedia,
}: {
  item: InstagramFeedItem;
  media: InstagramFeedMedia;
  cardWidth: number;
  onOpenMedia: (item: InstagramFeedItem, media: InstagramFeedMedia) => void;
}) {
  useThemeVersion();
  const aspect = feedMediaAspect(media);
  return (
    <Pressable
      onPress={() => onOpenMedia(item, media)}
      accessibilityRole="button"
      accessibilityLabel={mediaAccessibilityLabel(item, media, 0, 1)}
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
  item,
  media,
  cardWidth,
  onOpenMedia,
}: {
  item: InstagramFeedItem;
  media: readonly InstagramFeedMedia[];
  cardWidth: number;
  onOpenMedia: (item: InstagramFeedItem, media: InstagramFeedMedia) => void;
}) {
  useThemeVersion();
  const [page, setPage] = useRecyclingState(0, [item.id]);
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
        key={item.id}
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
            onPress={() => onOpenMedia(item, entry)}
            accessibilityRole="button"
            accessibilityLabel={mediaAccessibilityLabel(
              item,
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
  item,
  cardWidth,
  onOpenMedia,
}: {
  item: InstagramFeedItem;
  cardWidth: number;
  onOpenMedia: (item: InstagramFeedItem, media: InstagramFeedMedia) => void;
}) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const { t } = useI18n();
  const avatarUri = item.author.avatar_url;
  const [avatarFailed, setAvatarFailed] = useRecyclingState(false, [
    avatarUri,
  ]);
  const timestamp = useMemo(
    () => instagramRelativeTime(item.taken_at),
    [item.taken_at],
  );
  const caption = item.caption.trim();
  const authorName = item.author.full_name || item.author.username;
  const showAvatar = Boolean(avatarUri) && !avatarFailed;
  const firstMedia = item.media[0];
  const likes = compactInstagramCount(item.like_count);
  const comments = compactInstagramCount(item.comment_count);
  const commentWord =
    item.comment_count === 1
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
            {item.author.username}
          </AppText>
          {item.author.full_name &&
          item.author.full_name !== item.author.username ? (
            <AppText variant="micro" color={colors.muted} numberOfLines={1}>
              {item.author.full_name}
            </AppText>
          ) : null}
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
        item.media.length > 1 ? (
          <MediaCarousel
            item={item}
            media={item.media}
            cardWidth={cardWidth}
            onOpenMedia={onOpenMedia}
          />
        ) : (
          <SingleMedia
            item={item}
            media={firstMedia}
            cardWidth={cardWidth}
            onOpenMedia={onOpenMedia}
          />
        )
      ) : null}

      <View style={styles.cardBody}>
        {caption ? (
          <AppText variant="reading" color={colors.ink} style={styles.caption}>
            {item.caption}
          </AppText>
        ) : null}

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
      </View>
    </View>
  );
}

function FeedSkeleton() {
  useThemeVersion();
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(reducedMotion ? 1 : 0.55);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withTiming(1, {
        duration: m3MotionPatterns.progress.reducedPulse / 2,
        easing: motion.easing.standard,
      }),
      -1,
      true,
    );
    return () => cancelAnimation(pulse);
  }, [pulse, reducedMotion]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.skeletonList}
      showsVerticalScrollIndicator={false}
      scrollEnabled={false}
      accessibilityLabel={t("experimental.feed.loading")}
    >
      {[0, 1, 2].map((key) => (
        <Animated.View
          key={key}
          style={[styles.skeletonCard, pulseStyle]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View style={styles.skeletonHeader}>
            <View style={styles.skeletonAvatar} />
            <View style={styles.skeletonHeaderCopy}>
              <View style={[styles.skeletonLine, styles.skeletonLineShort]} />
              <View style={[styles.skeletonLine, styles.skeletonLineTiny]} />
            </View>
          </View>
          <View style={styles.skeletonMedia} />
          <View style={styles.skeletonBody}>
            <View style={[styles.skeletonLine, styles.skeletonLineWide]} />
            <View style={[styles.skeletonLine, styles.skeletonLineMedium]} />
            <View style={[styles.skeletonLine, styles.skeletonLineShort]} />
          </View>
        </Animated.View>
      ))}
    </ScrollView>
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
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const animationType = reducedMotion ? ("none" as const) : ("fade" as const);
  const item = viewer?.item ?? null;
  const media = viewer?.media ?? null;
  const poster = media?.url ? { uri: media.url } : null;
  const videoUri =
    media && media.kind === "video" && media.video_url
      ? media.video_url
      : null;
  const label =
    item && media
      ? mediaAccessibilityLabel(item, media, 0, 1)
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
        {item && media ? (
          videoUri ? (
            <>
              <FullscreenVideo
                id={`${item.id}:${media.id}`}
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
                      {item.author.username}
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

export function InstagramFeedView({ accountId }: { accountId: string }) {
  useThemeVersion();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const cardWidth = Math.max(1, windowWidth);
  const reducedMotion = useReducedMotion();

  const [items, setItems] = useState<InstagramFeedItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<FeedFailure | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<FeedViewerSelection | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);

  const requestRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const itemsRef = useRef<InstagramFeedItem[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const beginRequest = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return controller;
  }, []);

  const loadFirst = useCallback(
    async (mode: "initial" | "refresh") => {
      const request = requestRef.current + 1;
      requestRef.current = request;
      loadingMoreRef.current = false;
      const controller = beginRequest();
      if (mode === "initial") setLoading(true);
      else setRefreshing(true);
      setError(null);
      setLoadMoreError(null);
      setLoadingMore(false);
      try {
        let page = await api.instagramFeed(
          accountId,
          null,
          controller.signal,
        );
        const seen = new Set<string>();
        let hops = 0;
        // Some timelines begin with cursored empty pages; keep walking them
        // until a post appears, the cursor ends, or the hop budget runs out.
        while (
          page.items.length === 0 &&
          page.next_cursor !== null &&
          hops < MAX_EMPTY_PAGE_HOPS &&
          !seen.has(page.next_cursor)
        ) {
          if (requestRef.current !== request || controller.signal.aborted) {
            return;
          }
          seen.add(page.next_cursor);
          const cursor = page.next_cursor;
          hops += 1;
          const next = await api.instagramFeed(
            accountId,
            cursor,
            controller.signal,
          );
          page = {
            items: next.items,
            next_cursor:
              next.next_cursor === cursor ? null : next.next_cursor,
          };
        }
        if (requestRef.current !== request) return;
        itemsRef.current = page.items;
        setItems(page.items);
        setNextCursor(page.next_cursor);
      } catch (cause) {
        if (
          requestRef.current !== request ||
          controller.signal.aborted
        ) {
          return;
        }
        setError({ message: instagramFeedError(cause) });
      } finally {
        if (requestRef.current === request) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [accountId, beginRequest],
  );

  useEffect(() => {
    requestRef.current += 1;
    loadingMoreRef.current = false;
    itemsRef.current = [];
    setItems([]);
    setNextCursor(null);
    setLoadingMore(false);
    setRefreshing(false);
    setError(null);
    setLoadMoreError(null);
    setViewer(null);
    setChromeVisible(true);
    void loadFirst("initial");
    return () => {
      requestRef.current += 1;
      abortRef.current?.abort();
    };
  }, [loadFirst]);

  const handleRefresh = useCallback(() => {
    if (loading || refreshing) return;
    void loadFirst("refresh");
  }, [loadFirst, loading, refreshing]);

  const retryFirstLoad = useCallback(() => {
    void loadFirst("initial");
  }, [loadFirst]);

  const loadMore = useCallback(async () => {
    if (loading || refreshing || loadingMoreRef.current) return;
    if (nextCursor === null) return;
    const cursor = nextCursor;
    const request = requestRef.current;
    const controller = beginRequest();
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const merged = await walkInstagramNextPage(
        itemsRef.current,
        cursor,
        (nextCursor) =>
          api.instagramFeed(accountId, nextCursor, controller.signal),
        {
          maxEmptyPageHops: MAX_EMPTY_PAGE_HOPS,
          isCancelled: () =>
            requestRef.current !== request || controller.signal.aborted,
        },
      );
      if (requestRef.current !== request) return;
      itemsRef.current = merged.items;
      setItems(merged.items);
      setNextCursor(merged.nextCursor);
    } catch (cause) {
      if (requestRef.current !== request || controller.signal.aborted) {
        return;
      }
      setLoadMoreError(instagramFeedError(cause));
    } finally {
      if (requestRef.current === request) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [accountId, beginRequest, loading, nextCursor, refreshing]);

  const handleEndReached = useCallback(() => {
    if (
      loadMoreError !== null ||
      nextCursor === null ||
      loading ||
      refreshing ||
      loadingMoreRef.current
    ) {
      return;
    }
    void loadMore();
  }, [loadMore, loadMoreError, nextCursor, loading, refreshing]);

  const retryLoadMore = useCallback(() => {
    if (loadingMoreRef.current) return;
    setLoadMoreError(null);
    void loadMore();
  }, [loadMore]);

  const openMedia = useCallback(
    (item: InstagramFeedItem, media: InstagramFeedMedia) => {
      setChromeVisible(true);
      setViewer({ item, media });
    },
    [],
  );

  const closeViewer = useCallback(() => {
    setViewer(null);
  }, []);

  const toggleChrome = useCallback(() => {
    setChromeVisible((visible) => !visible);
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: InstagramFeedItem }) => (
      <FeedPostCard item={item} cardWidth={cardWidth} onOpenMedia={openMedia} />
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

  if (loading && items.length === 0) {
    return <FeedSkeleton />;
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
            <TextButton onPress={retryFirstLoad}>
              {t("experimental.retry")}
            </TextButton>
          }
        >
          {error.message}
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
          title={t("experimental.feed.noPostsTitle")}
          body={t("experimental.feed.noPostsBody")}
          action={
            nextCursor !== null ? (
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
    <>
      <FlashList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ItemSeparatorComponent={FeedSeparator}
        ListHeaderComponent={
          error ? (
            <View style={styles.listHeader}>
              <Notice
                tone="danger"
                action={
                  <TextButton
                    onPress={handleRefresh}
                    disabled={refreshing || loading}
                  >
                    {t("experimental.retry")}
                  </TextButton>
                }
              >
                {error.message}
              </Notice>
            </View>
          ) : null
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" color={colors.muted} />
              <AppText variant="micro" color={colors.muted}>
                {t("experimental.feed.loadingMore")}
              </AppText>
            </View>
          ) : loadMoreError ? (
            <View style={styles.footerNotice}>
              <Notice
                tone="danger"
                action={
                  <TextButton onPress={retryLoadMore}>
                    {t("experimental.retry")}
                  </TextButton>
                }
              >
                {loadMoreError}
              </Notice>
            </View>
          ) : (
            <View style={styles.footerSpacer} />
          )
        }
        refreshControl={refreshControl}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.6}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: space.xl + insets.bottom },
        ]}
        style={styles.root}
        accessibilityLabel={t("experimental.feed.listLabel")}
      />
      <FeedViewer
        viewer={viewer}
        reducedMotion={reducedMotion}
        chromeVisible={chromeVisible}
        onToggleChrome={toggleChrome}
        onClose={closeViewer}
      />
    </>
  );
}

const styles = createStyles(() => ({
  root: { flex: 1, backgroundColor: colors.ground },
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
    backgroundColor: withAlpha(String(colors.scrim), 0.55),
  },

  carouselFrame: { backgroundColor: colors.skeleton, overflow: "hidden" },
  carouselCount: {
    position: "absolute",
    top: space.sm,
    right: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: withAlpha(String(colors.scrim), 0.55),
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
    backgroundColor: withAlpha(String(colors.scrim), 0.55),
  },
  carouselDot: { width: 6, height: 6, borderRadius: radius.pill },

  skeletonList: { paddingBottom: space.xl },
  skeletonCard: {
    paddingBottom: space.lg,
    borderBottomWidth: rules.line,
    borderBottomColor: colors.rule,
  },
  skeletonHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  skeletonAvatar: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.raised,
  },
  skeletonHeaderCopy: { flex: 1, gap: space.sm },
  skeletonMedia: {
    width: "100%",
    aspectRatio: 1,
    backgroundColor: colors.skeleton,
  },
  skeletonBody: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.sm,
  },
  skeletonLine: {
    height: 10,
    borderRadius: radius.compact,
    backgroundColor: colors.raised,
  },
  skeletonLineWide: { width: "86%" },
  skeletonLineMedium: { width: "64%" },
  skeletonLineShort: { width: "38%" },
  skeletonLineTiny: { width: "24%" },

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
    backgroundColor: withAlpha(String(colors.scrim), 0.55),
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
}));
