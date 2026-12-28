/**
 * Full-screen vertical pager for the experimental in-app Instagram reels.
 *
 * Read-only and deliberately thin: the server returns `{ items, next_cursor }`
 * and media URLs point straight at Instagram's CDN. One reel owns the screen at
 * a time; it autoplays muted while its page is active, the app is foregrounded
 * and the screen is focused, and pauses the moment any of those stops.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useEvent } from "expo";
import { Image } from "expo-image";
import { useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/ui/app-text";
import { TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  knownCountLabel,
  viewCountLabel,
  instagramFeedError,
  instagramRelativeTime,
  reelShouldPlay,
  walkInstagramNextPage,
} from "@/lib/experimental-instagram";
import { initials, truncate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { translateCurrent } from "@/lib/i18n/locales";
import { colors, fonts, radius, space } from "@/lib/theme";
import { useImageRetry } from "@/lib/use-image-retry";
import type { InstagramReelItem } from "@/lib/types";
import { sharedPlaybackArbiter } from "@/lib/video-playback";

type VideoModule = typeof import("expo-video");

function loadVideoModule(): VideoModule | null {
  try {
    return require("expo-video") as VideoModule;
  } catch {
    return null;
  }
}

const videoModule = loadVideoModule();

/** App-wide arbitration so only one clip can ever play at once. */
const playback = sharedPlaybackArbiter;

const MAX_EMPTY_PAGE_HOPS = 10;

function reelLabel(item: InstagramReelItem): string {
  const username =
    item.author.username.trim().replace(/^@+/, "") || "instagram";
  const caption = truncate(item.caption.trim(), 160);
  return caption
    ? translateCurrent("experimental.reelBy", { username, caption })
    : translateCurrent("experimental.reelByShort", { username });
}

interface ReelViewToken {
  isViewable: boolean;
  index?: number | null;
}

function ReelInfoPanel({ item }: { item: InstagramReelItem }) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const username =
    item.author.username.trim().replace(/^@+/, "") || "instagram";
  const fullName = item.author.full_name.trim();
  const showFullName =
    fullName.length > 0 && fullName.toLowerCase() !== username.toLowerCase();
  const avatarUri = item.author.avatar_url ? item.author.avatar_url.trim() : "";
  const avatar = useImageRetry(avatarUri);
  const views = viewCountLabel(item.play_count);
  const likes = item.like_count_unknown
    ? null
    : knownCountLabel(item.like_count);
  const caption = item.caption.trim();
  const timestamp = instagramRelativeTime(item.taken_at);
  const authorInitials = initials(showFullName ? fullName : username);

  return (
    <View
      style={[styles.bottomArea, { bottom: space.md + insets.bottom }]}
      pointerEvents="box-none"
    >
      <View style={styles.infoPanel}>
        <View style={styles.authorRow}>
          <View style={styles.avatar}>
            {avatar.visible ? (
              <Image
                key={avatar.attemptKey}
                source={{ uri: avatarUri }}
                style={styles.avatarImage}
                contentFit="cover"
                onError={avatar.onError}
                accessibilityIgnoresInvertColors
              />
            ) : (
              <AppText
                variant="micro"
                color={colors.mutedStrong}
                style={styles.avatarInitials}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                {authorInitials}
              </AppText>
            )}
          </View>
          <View style={styles.authorCopy}>
            <View style={styles.nameRow}>
              <AppText
                variant="label"
                color={colors.ink}
                numberOfLines={1}
                style={styles.username}
              >
                @{username}
              </AppText>
              {showFullName ? (
                <AppText
                  variant="micro"
                  color={colors.mutedStrong}
                  numberOfLines={1}
                  style={styles.fullName}
                >
                  {fullName}
                </AppText>
              ) : null}
            </View>
            {timestamp ? (
              <AppText variant="micro" color={colors.muted} numberOfLines={1}>
                {timestamp}
              </AppText>
            ) : null}
          </View>
        </View>

        {caption ? (
          <AppText
            variant="body"
            color={colors.ink}
            numberOfLines={4}
          >
            {caption}
          </AppText>
        ) : null}

        {views !== null || likes !== null ? (
          <View style={styles.metaRow}>
            {views !== null ? (
              <>
                <Icon name="play" size={11} color={colors.muted} />
                <AppText variant="micro" color={colors.muted} numberOfLines={1}>
                  {t("experimental.reels.views", { count: views })}
                </AppText>
              </>
            ) : null}
            {views !== null && likes !== null ? (
              <AppText variant="micro" color={colors.muted}>
                ·
              </AppText>
            ) : null}
            {likes !== null ? (
              <AppText variant="micro" color={colors.muted} numberOfLines={1}>
                {t("experimental.reels.likes", { count: likes })}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

interface ReelPageChromeProps {
  item: InstagramReelItem;
  height: number;
  muted: boolean;
  isActive: boolean;
  onToggleMute: () => void;
  paused: boolean;
  onTogglePause?: () => void;
  loading: boolean;
  errorMessage: string | null;
  videoAvailable: boolean;
  children?: ReactNode;
}

function ReelPageChrome({
  item,
  height,
  muted,
  isActive,
  onToggleMute,
  paused,
  onTogglePause,
  loading,
  errorMessage,
  videoAvailable,
  children,
}: ReelPageChromeProps) {
  const { t } = useI18n();
  const canTogglePlayback =
    videoAvailable && !errorMessage && onTogglePause !== undefined;
  let statusOverlay: ReactNode = null;

  if (!videoAvailable) {
    statusOverlay = (
      <View style={styles.centerOverlay} pointerEvents="none">
        <View style={styles.messageCard}>
          <Icon name="video" size={24} color={colors.ink} />
          <AppText variant="body" color={colors.ink} style={styles.centerText}>
            {t("experimental.reels.noVideoPlayer")}
          </AppText>
        </View>
      </View>
    );
  } else if (errorMessage) {
    statusOverlay = (
      <View style={styles.centerOverlay} pointerEvents="none">
        <View style={styles.messageCard}>
          <Icon name="alert" size={20} color={colors.danger} />
          <AppText
            variant="meta"
            color={colors.ink}
            numberOfLines={4}
            style={styles.centerText}
          >
            {errorMessage}
          </AppText>
        </View>
      </View>
    );
  } else if (loading) {
    statusOverlay = (
      <View style={styles.centerOverlay} pointerEvents="none">
        <View style={styles.spinnerBadge}>
          <ActivityIndicator size="small" color={colors.accent} />
        </View>
      </View>
    );
  } else if (paused) {
    statusOverlay = (
      <View style={styles.centerOverlay} pointerEvents="none">
        <View style={styles.playBadge}>
          <Icon name="play" size={26} color={colors.ink} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.page, { height }]}>
      {children}
      {canTogglePlayback && onTogglePause ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            // Tapping while muted is the quickest way to hear the reel; once
            // sound is on, taps pause and resume playback.
            if (muted) onToggleMute();
            else onTogglePause?.();
          }}
          accessibilityRole="button"
          accessibilityLabel={
            muted
              ? t("experimental.reels.unmute")
              : paused
                ? t("experimental.reels.play")
                : t("experimental.reels.pause")
          }
        />
      ) : null}
      {statusOverlay}

      {videoAvailable ? (
        <View style={styles.topBar} pointerEvents="box-none">
          {isActive && muted ? (
            <Pressable
              onPress={onToggleMute}
              accessibilityRole="button"
              accessibilityLabel={t("experimental.reels.unmute")}
              hitSlop={6}
              style={({ pressed }) => [
                styles.hintPill,
                pressed ? styles.muteButtonPressed : null,
              ]}
            >
              <AppText variant="micro" color={colors.ink} numberOfLines={1}>
                {t("experimental.reels.tapToUnmute")}
              </AppText>
            </Pressable>
          ) : null}
          <Pressable
            onPress={onToggleMute}
            accessibilityRole="button"
            accessibilityLabel={
              muted
                ? t("experimental.reels.unmute")
                : t("experimental.reels.mute")
            }
            hitSlop={8}
            style={({ pressed }) => [
              styles.muteButton,
              pressed ? styles.muteButtonPressed : null,
            ]}
          >
            <Icon
              name={muted ? "volumeOff" : "volume"}
              size={20}
              color={colors.ink}
            />
          </Pressable>
        </View>
      ) : null}

      <ReelInfoPanel item={item} />
    </View>
  );
}

function ReelPageFallback({
  item,
  height,
  muted,
  isActive,
  onToggleMute,
}: {
  item: InstagramReelItem;
  height: number;
  muted: boolean;
  isActive: boolean;
  onToggleMute: () => void;
}) {
  const posterUri = item.thumbnail_url ? item.thumbnail_url.trim() : "";
  return (
    <ReelPageChrome
      item={item}
      height={height}
      muted={muted}
      isActive={isActive}
      onToggleMute={onToggleMute}
      paused={false}
      loading={false}
      errorMessage={null}
      videoAvailable={false}
    >
      {posterUri ? (
        <Image
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityIgnoresInvertColors
        />
      ) : null}
    </ReelPageChrome>
  );
}

interface ReelPageProps {
  item: InstagramReelItem;
  index: number;
  activeIndex: number;
  appActive: boolean;
  screenFocused: boolean;
  height: number;
  muted: boolean;
  onToggleMute: () => void;
}

function ReelPage(props: ReelPageProps) {
  if (!videoModule) {
    return (
      <ReelPageFallback
        item={props.item}
        height={props.height}
        muted={props.muted}
        isActive={props.index === props.activeIndex}
        onToggleMute={props.onToggleMute}
      />
    );
  }
  return <ReelPageWithVideo {...props} video={videoModule} />;
}

function ReelPageWithVideo({
  video,
  item,
  index,
  activeIndex,
  appActive,
  screenFocused,
  height,
  muted,
  onToggleMute,
}: ReelPageProps & { video: VideoModule }) {
  const { t } = useI18n();
  const player = video.useVideoPlayer(item.video_url, (instance) => {
    instance.loop = true;
    instance.muted = muted;
  });
  const { status, error } = useEvent(player, "statusChange", {
    status: player.status,
  });

  const eligible = reelShouldPlay(
    index,
    activeIndex,
    appActive,
    screenFocused,
  );
  const [paused, setPaused] = useState(false);
  const [firstFrame, setFirstFrame] = useState(false);

  // A manual pause lasts only while this reel stays active: scrolling away,
  // backgrounding the app or leaving the screen resets it so returning autoplays.
  useEffect(() => {
    if (!eligible) setPaused(false);
  }, [eligible]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  useEffect(() => {
    setFirstFrame(false);
  }, [item.video_url]);

  const playbackId = `instagram-reel:${item.id}`;

  useEffect(() => {
    playback.register(playbackId, () => player.pause());
    return () => {
      player.pause();
      playback.unregister(playbackId);
    };
  }, [playbackId, player]);

  const shouldPlay = eligible && !paused;
  useEffect(() => {
    if (shouldPlay) {
      playback.requestPlay(playbackId);
      player.play();
    } else {
      player.pause();
      playback.requestPause(playbackId);
    }
  }, [playbackId, player, shouldPlay]);

  const failed = status === "error";
  const loading =
    !failed &&
    !paused &&
    (status === "loading" ||
      status === "idle" ||
      (shouldPlay && status === "readyToPlay" && !firstFrame));
  const playerError = error?.message?.trim();
  const errorMessage = failed
    ? playerError || t("experimental.reels.playbackFailed")
    : null;
  const posterUri = item.thumbnail_url ? item.thumbnail_url.trim() : "";
  const showPoster = posterUri.length > 0 && (!firstFrame || failed);
  const label = reelLabel(item);

  const media = failed ? (
    showPoster ? (
      <Image
        source={{ uri: posterUri }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        accessibilityIgnoresInvertColors
      />
    ) : null
  ) : (
    <>
      {showPoster ? (
        <Image
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityIgnoresInvertColors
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
    </>
  );

  return (
    <ReelPageChrome
      item={item}
      height={height}
      muted={muted}
      isActive={index === activeIndex}
      onToggleMute={onToggleMute}
      paused={paused}
      onTogglePause={failed ? undefined : () => setPaused((value) => !value)}
      loading={loading}
      errorMessage={errorMessage}
      videoAvailable
    >
      {media}
    </ReelPageChrome>
  );
}

function ReelsLoading() {
  const { t } = useI18n();
  return (
    <View
      style={styles.loadingWrap}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t("experimental.reels.loading")}
    >
      <ActivityIndicator size="small" color={colors.accent} />
      <AppText variant="body" color={colors.ink}>
        {t("experimental.reels.loading")}
      </AppText>
      <View style={styles.loadingLines}>
        <SkeletonBlock
          style={styles.loadingLineWide}
          radiusValue={radius.compact}
          tone={colors.skeleton}
        />
        <SkeletonBlock
          style={styles.loadingLine}
          radiusValue={radius.compact}
          tone={colors.skeleton}
          delay={120}
        />
      </View>
    </View>
  );
}

function ReelsFooter({
  loadingMore,
  error,
  onRetry,
}: {
  loadingMore: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  if (!error && !loadingMore) return null;
  return (
    <View style={styles.footer}>
      {error ? (
        <View style={styles.footerCard}>
          <Notice
            tone="danger"
            action={
              <TextButton onPress={onRetry}>
                {t("experimental.retry")}
              </TextButton>
            }
          >
            {error}
          </Notice>
        </View>
      ) : (
        <View style={styles.footerRow}>
          <ActivityIndicator size="small" color={colors.accent} />
          <AppText variant="micro" color={colors.muted}>
            {t("experimental.reels.loadingMore")}
          </AppText>
        </View>
      )}
    </View>
  );
}

export function InstagramReelsView({ accountId }: { accountId: string }) {
  const isFocused = useIsFocused();
  const { t } = useI18n();
  const [items, setItems] = useState<InstagramReelItem[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pageHeight, setPageHeight] = useState(0);
  const [muted, setMuted] = useState(true);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );

  const listRef = useRef<FlatList<InstagramReelItem>>(null);
  const aliveRef = useRef(true);
  const generationRef = useRef(0);
  const busyFirstRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const loadMoreBlockedRef = useRef(false);
  const cursorRef = useRef<string | null>(null);
  const itemsRef = useRef<InstagramReelItem[]>([]);
  const activeIndexRef = useRef(0);
  const pageHeightRef = useRef(0);
  const previousPageHeightRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const beginRequest = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return controller;
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      generationRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  const loadFirstPage = useCallback(
    async (mode: "initial" | "refresh") => {
      const request = ++generationRef.current;
      busyFirstRef.current = true;
      loadingMoreRef.current = false;
      loadMoreBlockedRef.current = false;
      const controller = beginRequest();
      setLoadingMore(false);
      setLoadMoreError(null);
      setInitialError(null);
      if (mode === "initial") {
        setInitialLoading(true);
      } else {
        setRefreshing(true);
      }
      try {
        let page = await api.instagramReels(
          accountId,
          null,
          controller.signal,
        );
        const seen = new Set<string>();
        let hops = 0;
        while (
          page.items.length === 0 &&
          page.next_cursor !== null &&
          hops < MAX_EMPTY_PAGE_HOPS &&
          !seen.has(page.next_cursor)
        ) {
          if (
            !aliveRef.current ||
            request !== generationRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          seen.add(page.next_cursor);
          const cursor = page.next_cursor;
          hops += 1;
          const next = await api.instagramReels(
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
        if (!aliveRef.current || request !== generationRef.current) return;
        cursorRef.current = page.next_cursor;
        setNextCursor(page.next_cursor);
        if (mode === "refresh") {
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
        }
        itemsRef.current = page.items;
        setItems(page.items);
        setActiveIndex(0);
        activeIndexRef.current = 0;
      } catch (cause) {
        if (
          !aliveRef.current ||
          request !== generationRef.current ||
          controller.signal.aborted
        ) {
          return;
        }
        setInitialError(instagramFeedError(cause, "reels"));
      } finally {
        if (request === generationRef.current) {
          busyFirstRef.current = false;
          if (aliveRef.current) {
            setInitialLoading(false);
            setRefreshing(false);
          }
        }
      }
    },
    [accountId, beginRequest],
  );

  const loadMore = useCallback(
    async (force = false) => {
      if (busyFirstRef.current || loadingMoreRef.current) return;
      if (!force && loadMoreBlockedRef.current) return;
      const cursor = cursorRef.current;
      if (!cursor) return;
      const request = generationRef.current;
      const controller = beginRequest();
      loadingMoreRef.current = true;
      loadMoreBlockedRef.current = false;
      setLoadingMore(true);
      setLoadMoreError(null);
      try {
        // Bound empty pages and stop on repeated cursors: walking them used to
        // loop forever on end-reached and re-render on every response.
        const merged = await walkInstagramNextPage(
          itemsRef.current,
          cursor,
          (nextCursor) =>
            api.instagramReels(accountId, nextCursor, controller.signal),
          {
            maxEmptyPageHops: MAX_EMPTY_PAGE_HOPS,
            isCancelled: () =>
              !aliveRef.current ||
              request !== generationRef.current ||
              controller.signal.aborted,
          },
        );
        if (!aliveRef.current || request !== generationRef.current) return;
        itemsRef.current = merged.items;
        setItems(merged.items);
        cursorRef.current = merged.nextCursor;
        setNextCursor(merged.nextCursor);
      } catch (cause) {
        if (
          !aliveRef.current ||
          request !== generationRef.current ||
          controller.signal.aborted
        ) {
          return;
        }
        loadMoreBlockedRef.current = true;
        setLoadMoreError(instagramFeedError(cause, "reels"));
      } finally {
        if (request === generationRef.current) {
          loadingMoreRef.current = false;
          if (aliveRef.current) setLoadingMore(false);
        }
      }
    },
    [accountId, beginRequest],
  );

  useEffect(() => {
    itemsRef.current = [];
    setItems([]);
    cursorRef.current = null;
    setNextCursor(null);
    setActiveIndex(0);
    activeIndexRef.current = 0;
    setInitialError(null);
    setLoadMoreError(null);
    setLoadingMore(false);
    loadingMoreRef.current = false;
    loadMoreBlockedRef.current = false;
    setRefreshing(false);
    setMuted(true);
    void loadFirstPage("initial");
  }, [accountId, loadFirstPage]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (!Number.isFinite(next) || next <= 0 || next === pageHeightRef.current) {
      return;
    }
    pageHeightRef.current = next;
    setPageHeight(next);
  }, []);

  // Keep the active reel aligned when the measured page height changes.
  useEffect(() => {
    const previous = previousPageHeightRef.current;
    previousPageHeightRef.current = pageHeight;
    if (pageHeight <= 0 || previous <= 0 || previous === pageHeight) return;
    if (activeIndexRef.current <= 0) return;
    listRef.current?.scrollToOffset({
      offset: activeIndexRef.current * pageHeight,
      animated: false,
    });
  }, [pageHeight]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ReelViewToken[] }) => {
      for (const token of viewableItems) {
        if (!token.isViewable) continue;
        const next = token.index;
        if (typeof next !== "number" || next < 0) continue;
        if (activeIndexRef.current === next) return;
        activeIndexRef.current = next;
        setActiveIndex(next);
        return;
      }
    },
  ).current;
  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 60,
  }).current;

  const handleToggleMute = useCallback(() => {
    setMuted((current) => !current);
  }, []);

  const handleEndReached = useCallback(() => {
    if (
      busyFirstRef.current ||
      loadingMoreRef.current ||
      loadMoreBlockedRef.current ||
      cursorRef.current === null
    ) {
      return;
    }
    void loadMore();
  }, [loadMore]);

  const handleRetryLoadMore = useCallback(() => {
    void loadMore(true);
  }, [loadMore]);

  const keyExtractor = useCallback((item: InstagramReelItem) => item.id, []);

  const renderItem = useCallback(
    ({ item, index }: { item: InstagramReelItem; index: number }) => (
      <ReelPage
        item={item}
        index={index}
        activeIndex={activeIndex}
        appActive={appActive}
        screenFocused={isFocused}
        height={pageHeight}
        muted={muted}
        onToggleMute={handleToggleMute}
      />
    ),
    [activeIndex, appActive, handleToggleMute, isFocused, muted, pageHeight],
  );

  const getItemLayout = useCallback(
    (
      _data: Readonly<ArrayLike<InstagramReelItem>> | undefined,
      index: number,
    ) => ({
      length: pageHeight,
      offset: pageHeight * index,
      index,
    }),
    [pageHeight],
  );

  let content: ReactNode;
  if (initialLoading && items.length === 0) {
    content = <ReelsLoading />;
  } else if (initialError && items.length === 0) {
    content = (
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.stateWrap}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadFirstPage("refresh")}
            tintColor={colors.muted}
            colors={[colors.muted]}
            progressBackgroundColor={colors.ground}
          />
        }
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
      >
        <View style={styles.stateCard}>
          <Notice
            tone="danger"
            action={
              <TextButton onPress={() => void loadFirstPage("initial")}>
                {t("experimental.retry")}
              </TextButton>
            }
          >
            {initialError}
          </Notice>
        </View>
      </ScrollView>
    );
  } else if (items.length === 0) {
    content = (
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.stateWrap}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadFirstPage("refresh")}
            tintColor={colors.muted}
            colors={[colors.muted]}
            progressBackgroundColor={colors.ground}
          />
        }
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
      >
        <EmptyState
          title={t("experimental.reels.noReelsTitle")}
          body={t("experimental.reels.noReelsBody")}
          action={
            nextCursor !== null ? (
              <TextButton
                onPress={() => void loadMore(true)}
                disabled={loadingMore}
              >
                {loadingMore
                  ? t("experimental.reels.loadingMore")
                  : t("experimental.loadMore")}
              </TextButton>
            ) : undefined
          }
        />
      </ScrollView>
    );
  } else if (pageHeight <= 0) {
    content = <View style={styles.fill} />;
  } else {
    content = (
      <>
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          extraData={{
            activeIndex,
            appActive,
            screenFocused: isFocused,
            muted,
            pageHeight,
          }}
          getItemLayout={getItemLayout}
          pagingEnabled
          snapToInterval={pageHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          disableIntervalMomentum
          showsVerticalScrollIndicator={false}
          removeClippedSubviews={false}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadFirstPage("refresh")}
              tintColor={colors.muted}
              colors={[colors.muted]}
              progressBackgroundColor={colors.ground}
            />
          }
          ListFooterComponent={
            <ReelsFooter
              loadingMore={loadingMore}
              error={loadMoreError}
              onRetry={handleRetryLoadMore}
            />
          }
          style={styles.list}
          accessibilityLabel={t("experimental.reels.listLabel")}
        />
        {initialError ? (
          <View style={styles.refreshBanner} pointerEvents="box-none">
            <View style={styles.refreshBannerCard}>
              <Notice
                tone="danger"
                action={
                  <TextButton onPress={() => void loadFirstPage("refresh")}>
                    {t("experimental.retry")}
                  </TextButton>
                }
              >
                {initialError}
              </Notice>
            </View>
          </View>
        ) : null}
      </>
    );
  }

  return (
    <View style={styles.root} onLayout={handleLayout}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  fill: { flex: 1 },
  list: { flex: 1, backgroundColor: colors.sunk },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
    paddingHorizontal: space.xl,
  },
  loadingLines: {
    alignItems: "center",
    gap: space.sm,
    marginTop: space.xs,
  },
  loadingLineWide: { width: 220, height: 12 },
  loadingLine: { width: 150, height: 12 },
  stateWrap: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.lg,
  },
  stateCard: {
    width: "100%",
    maxWidth: 420,
    padding: space.lg,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
  refreshBanner: {
    position: "absolute",
    top: space.xxl + space.xxl + space.xs,
    left: space.md,
    right: space.md,
    alignItems: "center",
  },
  refreshBannerCard: {
    width: "100%",
    maxWidth: 420,
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: colors.sunk,
  },
  footerCard: {
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
  page: {
    width: "100%",
    overflow: "hidden",
    backgroundColor: colors.sunk,
  },
  centerOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
  },
  messageCard: {
    alignItems: "center",
    gap: space.sm,
    maxWidth: 280,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.ground,
  },
  centerText: { textAlign: "center" },
  spinnerBadge: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.ground,
  },
  playBadge: {
    width: 60,
    height: 60,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.ground,
  },
  topBar: {
    position: "absolute",
    top: space.md,
    left: space.md,
    right: space.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.sm,
  },
  hintPill: {
    flexShrink: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.ground,
  },
  muteButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.ground,
  },
  muteButtonPressed: { backgroundColor: colors.raised },
  bottomArea: {
    position: "absolute",
    left: space.md,
    right: space.md,
    bottom: space.md,
  },
  infoPanel: {
    width: "100%",
    maxWidth: 440,
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.ground,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  avatar: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
  avatarImage: { width: "100%", height: "100%" },
  avatarInitials: { fontFamily: fonts.uiSemibold },
  authorCopy: { flex: 1, gap: 2 },
  nameRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.xs,
  },
  username: { flexShrink: 0, fontFamily: fonts.uiSemibold },
  fullName: { flexShrink: 1 },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
});
