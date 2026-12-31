/**
 * Full-screen vertical pager for the experimental mixed feed's Reels mode.
 *
 * One post owns the screen at a time, TikTok / Instagram Reels style: a
 * vertical FlatList pages by the measured viewport height, videos autoplay
 * (with sound unless the person muted it) and loop only while their page is active, the app is foregrounded,
 * the screen is focused and no sheet is open. Right-rail actions reuse the
 * feed's honest action model: Instagram likes/saves work through the existing
 * optimistic handlers and its comments open in a panel, TikTok has no
 * like/save/comments API and the model has no share count or follow API, so
 * those are never invented. Double-tap likes from the tap point, single tap toggles pause,
 * press-and-hold on video media runs playback at 2× while actually playing,
 * and long-press on non-video media or the header/caption chrome opens the
 * existing actions sheet (also reachable from the rail's More button).
 *
 * Source-agnostic by design: the pager renders whatever the selected platform
 * prefs produced. If Instagram is disabled while "Reels" is selected, TikTok
 * (and other mixed posts) still render full-bleed rather than resetting the
 * user's mode or dropping posts; no Instagram data is fabricated.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useEvent, useEventListener } from "expo";
import { Image } from "expo-image";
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
import { Gesture, GestureDetector, State } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/ui/app-text";
import { TextButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { VideoScrubber } from "@/components/ui/video-scrubber";
import { getApiBaseUrl, getApiToken } from "@/lib/api";
import { afterGesture } from "@/lib/close-guard";
import type { FeedDownloadPolicy } from "@/lib/device-prefs";
import { createDoubleTapDetector } from "@/lib/double-tap";
import {
  feedPlatformLabelKey,
  feedPostKey,
  type FeedPost,
  type FeedPostMedia,
} from "@/lib/experimental-feed";
import {
  instagramRelativeTime,
  knownCountLabel,
  reelShouldPlay,
  viewCountLabel,
} from "@/lib/experimental-instagram";
import {
  clampReelIndex,
  REEL_BOTTOM_INFO_RIGHT,
  REEL_BOTTOM_SCRIM_ALPHAS,
  REEL_BOTTOM_SCRIM_BAND_HEIGHT,
  REEL_CAPTION_COLLAPSED_LINES,
  REEL_RAIL_RIGHT,
  REEL_RAIL_WIDTH,
  REEL_TOP_SCRIM_ALPHAS,
  REEL_VIEWABILITY_PERCENT,
  reelIndexAtOffset,
  reelPageOffset,
  reelPreloadRange,
  shouldLoadMoreReels,
  shouldShowReelCaptionToggle,
} from "@/lib/experimental-reels";
import type { FeedMode } from "@/lib/feed-mix";
import {
  effectiveLikeState,
  feedOpenActionLabelKey,
  feedPermalink,
  feedPlatformActionCapabilities,
  likeAccessibilityLabel,
  type FeedLikeOverride,
} from "@/lib/feed-actions";
import {
  FEED_DOUBLE_TAP_WINDOW_MS,
  FEED_TAP_OPEN_DELAY_MS,
  reelBackActivation,
  reelBackCommits,
} from "@/lib/feed-gestures";
import {
  getCachedFeedMedia,
  invalidateCachedFeedMedia,
  pinFeedMedia,
  prefetchFeedPostMedia,
  prefetchFeedPostsMedia,
  refreshCachedFeedMediaUrl,
} from "@/lib/feed-media-store";
import {
  classifyPlaybackError,
  expoVideoSource,
  logPlaybackFailure,
  mediaPlaybackUrlCandidates,
  planPlaybackRetry,
  playbackErrorMessageKey,
  resolveMediaPlaybackSource,
  type PlaybackVideoSource,
} from "@/lib/media-playback";
import {
  centerOfFlyingLikeRect,
  fireFlyingLike,
  flyingLikeDistance,
  FLYING_LIKE_MIN_DISTANCE,
  isValidFlyingLikePoint,
  type FlyingLikePoint,
} from "@/lib/flying-like";
import { formatDuration, initials } from "@/lib/format";
import { tapLight, tapMedium } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import { translateCurrent } from "@/lib/i18n/locales";
import { useFeedSound } from "@/lib/use-feed-sound";
import { useImageRetry } from "@/lib/use-image-retry";
import { measureViewInWindow, type Measurable } from "@/lib/measure-view";
import { motion } from "@/lib/motion";
import {
  canStartReelHoldSpeed,
  isReelChromeLongPressPoint,
  REEL_HOLD_SPEED_IDLE,
  REEL_HOLD_SPEED_THRESHOLD_MS,
  REEL_NORMAL_PLAYBACK_RATE,
  reelHoldPlaybackRate,
  reelHoldSpeedReducer,
  type ReelHoldRect,
  type ReelHoldSpeedConditions,
} from "@/lib/reels-hold-speed";
import { colors, fonts, radius, space } from "@/lib/theme";
import type { UpdateNetwork } from "@/lib/update-network";
import {
  clampPlaybackTime,
  isScrubbableDuration,
  isStaleSeekTimeUpdate,
  sharedPlaybackArbiter,
  shouldEmitLiveSeek,
} from "@/lib/video-playback";

type VideoModule = typeof import("expo-video");
type ReelPlayerInstance = ReturnType<VideoModule["useVideoPlayer"]>;

function setReelScrubbingMode(player: ReelPlayerInstance, enabled: boolean) {
  try {
    player.scrubbingModeOptions = {
      ...(player.scrubbingModeOptions ?? {}),
      scrubbingModeEnabled: enabled,
    };
  } catch {
    // Native build without scrubbing mode: pause + seek still works.
  }
}

function setReelPlaybackRate(player: ReelPlayerInstance, rate: number): void {
  try {
    player.preservesPitch = true;
  } catch {
    // Pitch correction is best-effort across platform versions.
  }
  try {
    player.playbackRate = rate;
  } catch {
    // Native build without playbackRate: keep normal-speed playback.
  }
}

function loadVideoModule(): VideoModule | null {
  try {
    return require("expo-video") as VideoModule;
  } catch {
    return null;
  }
}

const videoModule = loadVideoModule();
const playback = sharedPlaybackArbiter;

/** White-on-media chrome: reels are full-bleed over any photo palette. */
const REEL_INK = "#FFFFFF";
const REEL_INK_TAB = "rgba(255,255,255,0.70)";
const REEL_INK_MUTED = "rgba(255,255,255,0.72)";
const REEL_INK_SOFT = "rgba(255,255,255,0.55)";
const REEL_META = "rgba(255,255,255,0.65)";
const REEL_DISPLAY_NAME = "rgba(255,255,255,0.80)";
const REEL_CAPTION_INK = "rgba(255,255,255,0.95)";
const REEL_LIKE_RED = "#ec2555";
const REEL_BG = "#000000";
const REEL_ICON_SHADOW = {
  shadowColor: "#000000",
  shadowOpacity: 0.35,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
  elevation: 2,
};
const REEL_TEXT_SHADOW = {
  textShadowColor: "rgba(0,0,0,0.75)",
  textShadowRadius: 3,
  textShadowOffset: { width: 0, height: 1 },
};
/** Top row bottom offset from the safe-area inset: 6 dp padding + 44 dp row. */
const REEL_HEADER_BOTTOM_OFFSET = 50;
/** Distance from the safe-area inset to the 2× speed pill below the header. */
const REEL_SPEED_BADGE_OFFSET = 80;

function scrimColor(alpha: number): string {
  return `rgba(0,0,0,${alpha})`;
}

export interface ReelPageTargets {
  likeButton: Measurable;
  media: Measurable;
  pulse: () => void;
}

export type ReelRegisterTargets = (
  key: string,
  targets: ReelPageTargets | null,
) => void;

export interface ReelViewToken {
  isViewable?: boolean;
  item?: FeedPost | null;
  index?: number | null;
}

export interface ReelViewableItemsInfo {
  viewableItems: ReelViewToken[];
}

export interface ExperimentalReelsTopOverlayProps {
  mode: FeedMode;
  onModeChange: (mode: FeedMode) => void;
  onBack?: () => void;
  onOpenFilters: () => void;
  filtersOpen?: boolean;
  onOpenTikTokChats?: () => void;
  showTikTokInbox?: boolean;
  showMute?: boolean;
  muted?: boolean;
  onToggleMute?: () => void;
  showStories?: boolean;
  storiesUnseen?: boolean;
  onOpenStories?: () => void;
}

function ReelTopAction({
  icon,
  label,
  onPress,
  expanded,
  dot = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  expanded?: boolean;
  dot?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={() => {
        tapLight();
        onPress();
      }}
      style={({ pressed }) => [
        styles.topAction,
        pressed ? styles.topPressed : null,
      ]}
    >
      <View style={styles.iconShadow}>
        <Icon name={icon} size={24} color={REEL_INK} strokeWidth={2} />
      </View>
      {dot ? <View style={styles.topActionDot} /> : null}
    </Pressable>
  );
}

/**
 * Transparent top chrome shared by the pager and the reels loading/empty/error
 * states, so back and Filters stay reachable even when there is no reel yet.
 */
export function ExperimentalReelsTopOverlay({
  mode,
  onModeChange,
  onBack,
  onOpenFilters,
  filtersOpen = false,
  onOpenTikTokChats,
  showTikTokInbox = true,
  showMute = false,
  muted = true,
  onToggleMute,
  showStories = false,
  storiesUnseen = false,
  onOpenStories,
}: ExperimentalReelsTopOverlayProps) {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const tabs: Array<{ value: FeedMode; label: string }> = [
    { value: "forYou", label: t("experimental.mixed.modeForYou") },
    { value: "following", label: t("experimental.mixed.modeFollowing") },
  ];
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.topOverlay,
        { paddingTop: insets.top + 6 },
      ]}
    >
      <View
        pointerEvents="none"
        style={[styles.topScrim, { height: insets.top + 76 }]}
      >
        {REEL_TOP_SCRIM_ALPHAS.map((alpha, index) => (
          <View
            key={index}
            style={[styles.scrimBand, { backgroundColor: scrimColor(alpha) }]}
          />
        ))}
      </View>
      <View style={styles.topRow} pointerEvents="box-none">
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            hitSlop={4}
            onPress={() => {
              tapLight();
              onBack();
            }}
            style={({ pressed }) => [
              styles.topBack,
              pressed ? styles.topPressed : null,
            ]}
          >
            <View style={styles.iconShadow}>
              <Icon name="back" size={28} color={REEL_INK} strokeWidth={2.2} />
            </View>
          </Pressable>
        ) : null}
        <View style={styles.topTabs} pointerEvents="box-none">
          {tabs.map((tab) => {
            const active = tab.value === mode;
            return (
              <Pressable
                key={tab.value}
                accessibilityRole="button"
                accessibilityLabel={tab.label}
                accessibilityState={{ selected: active }}
                hitSlop={6}
                onPress={() => {
                  if (active) return;
                  tapLight();
                  onModeChange(tab.value);
                }}
                style={({ pressed }) => [
                  styles.topTab,
                  pressed ? styles.topPressed : null,
                ]}
              >
                <AppText
                  variant="body"
                  color={active ? REEL_INK : REEL_INK_TAB}
                  numberOfLines={1}
                  style={styles.topTabLabel}
                >
                  {tab.label}
                </AppText>
                <View
                  style={[
                    styles.topTabUnderline,
                    active ? styles.topTabUnderlineActive : null,
                  ]}
                />
              </Pressable>
            );
          })}
        </View>
        <View style={styles.topActions} pointerEvents="box-none">
          {showStories && onOpenStories ? (
            <ReelTopAction
              icon="image"
              label={t("experimental.stories.title")}
              onPress={onOpenStories}
              dot={storiesUnseen}
            />
          ) : null}
          {showTikTokInbox && onOpenTikTokChats ? (
            <ReelTopAction
              icon="chat"
              label={t("experimental.feedScreen.openTiktokChats")}
              onPress={onOpenTikTokChats}
            />
          ) : null}
          {showMute && onToggleMute ? (
            <ReelTopAction
              icon={muted ? "volumeOff" : "volume"}
              label={t(
                muted ? "experimental.reels.unmute" : "experimental.reels.mute",
              )}
              onPress={onToggleMute}
            />
          ) : null}
          <ReelTopAction
            icon="sliders"
            label={t("experimental.mixed.filters")}
            expanded={filtersOpen}
            onPress={onOpenFilters}
          />
        </View>
      </View>
    </View>
  );
}

function pointFromReelEvent(
  event?: GestureResponderEvent,
): FlyingLikePoint | null {
  const native = event?.nativeEvent;
  if (!native) return null;
  const point = { x: native.pageX, y: native.pageY };
  return isValidFlyingLikePoint(point) ? point : null;
}

function localPointFromReelEvent(
  event?: GestureResponderEvent,
): { x: number; y: number } | null {
  const native = event?.nativeEvent;
  if (!native) return null;
  const point = { x: native.locationX, y: native.locationY };
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

function useReelPress({
  onSingleTap,
  onDoubleTap,
  onLongPress,
}: {
  onSingleTap: () => void;
  onDoubleTap?: (point: FlyingLikePoint | null) => void;
  onLongPress: (event?: GestureResponderEvent) => void;
}): {
  onPress: (event?: GestureResponderEvent) => void;
  onPressIn: () => void;
  onPressOut: () => void;
  onLongPress: (event?: GestureResponderEvent) => void;
  cancelPending: () => void;
  cancelAll: () => void;
} {
  const detectorRef = useRef(
    createDoubleTapDetector(FEED_DOUBLE_TAP_WINDOW_MS),
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const consumedRef = useRef(false);
  const settledRef = useRef(false);
  const gestureSeqRef = useRef(0);
  const callbacksRef = useRef({ onSingleTap, onDoubleTap, onLongPress });
  callbacksRef.current = { onSingleTap, onDoubleTap, onLongPress };

  const cancelPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancelAll = useCallback(() => {
    cancelPending();
    detectorRef.current.reset();
    settledRef.current = false;
  }, [cancelPending]);

  useEffect(() => () => cancelPending(), [cancelPending]);

  // Touching down cancels a stale single-tap timer from an earlier tap, but
  // keeps the armed double-tap anchor so the second tap of a real double tap
  // still registers. A press that ends without onPress/onLongPress (scroll
  // took over) resets the detector in onPressOut instead.
  const onPressIn = useCallback(() => {
    cancelPending();
    consumedRef.current = false;
    settledRef.current = false;
    gestureSeqRef.current += 1;
  }, [cancelPending]);

  // React Native emits onPressOut *before* onPress on a completed tap, so the
  // cancellation check waits one microtask: a real press has settled by then,
  // while a touch cancelled by scrolling never calls onPress and gets reset.
  const onPressOut = useCallback(() => {
    const seq = gestureSeqRef.current;
    queueMicrotask(() => {
      if (gestureSeqRef.current !== seq) return;
      if (settledRef.current) {
        settledRef.current = false;
        return;
      }
      cancelAll();
    });
  }, [cancelAll]);

  const onPress = useCallback(
    (event?: GestureResponderEvent) => {
      settledRef.current = true;
      if (consumedRef.current) {
        consumedRef.current = false;
        detectorRef.current.reset();
        return;
      }
      const onDoubleTap = callbacksRef.current.onDoubleTap;
      if (onDoubleTap && detectorRef.current.register(Date.now())) {
        cancelPending();
        onDoubleTap(pointFromReelEvent(event));
        return;
      }
      cancelPending();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        callbacksRef.current.onSingleTap();
      }, FEED_TAP_OPEN_DELAY_MS);
    },
    [cancelPending],
  );

  const handleLongPress = useCallback(
    (event?: GestureResponderEvent) => {
      settledRef.current = true;
      consumedRef.current = true;
      cancelPending();
      detectorRef.current.reset();
      callbacksRef.current.onLongPress(event);
    },
    [cancelPending],
  );

  return {
    onPress,
    onPressIn,
    onPressOut,
    onLongPress: handleLongPress,
    cancelPending,
    cancelAll,
  };
}

function mediaLabel(post: FeedPost, media: FeedPostMedia | null): string {
  if (!media) return translateCurrent("experimental.mixed.listLabel");
  const kind =
    media.kind === "video"
      ? translateCurrent("media.kind.video")
      : translateCurrent("media.kind.photo");
  const duration =
    media.kind === "video" ? formatDuration(media.durationMs ?? null) : "";
  return translateCurrent("experimental.mediaLabel", {
    kind,
    position: "",
    username: post.author.username,
    duration: duration ? `, ${duration}` : "",
  });
}

interface ReelVideoControl {
  beginScrub(): void;
  seekLive(seconds: number): void;
  seekTo(seconds: number): void;
}

interface ReelPlaybackState {
  currentTime: number;
  duration: number;
  ready: boolean;
  isLive: boolean;
}

function ReelVideoPlayer({
  video,
  videoSource,
  posterUri,
  label,
  playbackId,
  index,
  activeIndex,
  appActive,
  screenFocused,
  interrupted,
  muted,
  paused,
  scrubbing,
  playbackRate,
  controlRef,
  onExternalPause,
  onPlaybackState,
  onError,
}: {
  video: VideoModule;
  videoSource: PlaybackVideoSource;
  posterUri: string | null;
  label: string;
  playbackId: string;
  index: number;
  activeIndex: number;
  appActive: boolean;
  screenFocused: boolean;
  interrupted: boolean;
  muted: boolean;
  paused: boolean;
  scrubbing: boolean;
  playbackRate: number;
  controlRef: { current: ReelVideoControl | null };
  onExternalPause?: () => void;
  onPlaybackState?: (state: ReelPlaybackState) => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useI18n();
  const videoUri = videoSource.uri;
  const player = video.useVideoPlayer(expoVideoSource(videoSource), (instance) => {
    instance.loop = true;
    instance.muted = muted;
    instance.timeUpdateEventInterval = 0.25;
    setReelPlaybackRate(instance, REEL_NORMAL_PLAYBACK_RATE);
  });
  const { status, error } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const [firstFrame, setFirstFrame] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [isLive, setIsLive] = useState(false);
  const scrubbingRef = useRef(scrubbing);
  const durationRef = useRef(0);
  durationRef.current = duration;
  const pendingSeekRef = useRef<number | null>(null);
  const seekGuardRef = useRef<{ target: number; at: number } | null>(null);

  useEffect(() => {
    scrubbingRef.current = scrubbing;
  }, [scrubbing]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  useEffect(() => {
    setFirstFrame(false);
  }, [videoUri]);

  useEffect(() => {
    playback.register(playbackId, () => {
      player.pause();
      setReelPlaybackRate(player, REEL_NORMAL_PLAYBACK_RATE);
      onExternalPause?.();
    });
    return () => {
      player.pause();
      setReelPlaybackRate(player, REEL_NORMAL_PLAYBACK_RATE);
      playback.unregister(playbackId);
      scrubbingRef.current = false;
      pendingSeekRef.current = null;
      seekGuardRef.current = null;
      setReelScrubbingMode(player, false);
    };
  }, [onExternalPause, playbackId, player]);

  useEventListener(player, "sourceLoad", ({ duration: loaded }) => {
    if (Number.isFinite(loaded) && loaded > 0) setDuration(loaded);
    setIsLive(Boolean(player.isLive));
  });

  useEffect(() => {
    if (status === "readyToPlay") {
      setReady(true);
      const loaded = player.duration;
      if (Number.isFinite(loaded) && loaded > 0) setDuration(loaded);
      setIsLive(Boolean(player.isLive));
      const pending = pendingSeekRef.current;
      if (pending !== null) {
        pendingSeekRef.current = null;
        const next = clampPlaybackTime(pending, loaded || durationRef.current);
        seekGuardRef.current = { target: next, at: Date.now() };
        player.currentTime = next;
        setCurrentTime(next);
      }
    } else if (status === "idle" || status === "error") {
      setReady(false);
    }
  }, [player, status]);

  useEventListener(player, "timeUpdate", ({ currentTime: next }) => {
    if (scrubbingRef.current) return;
    const guard = seekGuardRef.current;
    if (guard) {
      if (isStaleSeekTimeUpdate(next, guard.target, Date.now() - guard.at)) {
        return;
      }
      seekGuardRef.current = null;
    }
    setCurrentTime(
      clampPlaybackTime(next, player.duration || durationRef.current),
    );
  });

  useEffect(() => {
    setReelScrubbingMode(player, scrubbing);
    if (scrubbing) {
      scrubbingRef.current = true;
      player.pause();
      setReelPlaybackRate(player, REEL_NORMAL_PLAYBACK_RATE);
    }
  }, [player, scrubbing]);

  useEffect(() => {
    const control: ReelVideoControl = {
      beginScrub() {
        scrubbingRef.current = true;
        setReelScrubbingMode(player, true);
        player.pause();
        setReelPlaybackRate(player, REEL_NORMAL_PLAYBACK_RATE);
      },
      seekLive(seconds) {
        const next = clampPlaybackTime(seconds, durationRef.current);
        seekGuardRef.current = { target: next, at: Date.now() };
        player.currentTime = next;
        setCurrentTime(next);
      },
      seekTo(seconds) {
        const next = clampPlaybackTime(seconds, durationRef.current);
        scrubbingRef.current = false;
        setCurrentTime(next);
        seekGuardRef.current = { target: next, at: Date.now() };
        if (player.status === "readyToPlay") {
          pendingSeekRef.current = null;
          setReelScrubbingMode(player, false);
          player.currentTime = next;
        } else {
          pendingSeekRef.current = next;
        }
      },
    };
    controlRef.current = control;
    return () => {
      if (controlRef.current === control) controlRef.current = null;
    };
  }, [controlRef, player]);

  useEffect(() => {
    onPlaybackState?.({ currentTime, duration, ready, isLive });
  }, [currentTime, duration, isLive, onPlaybackState, ready]);

  const eligible = reelShouldPlay(
    index,
    activeIndex,
    appActive && !interrupted,
    screenFocused,
  );
  const failed = status === "error";
  const shouldPlay = eligible && !paused && !scrubbing && !failed;
  useEffect(() => {
    if (shouldPlay) {
      playback.requestPlay(playbackId);
      player.play();
    } else {
      player.pause();
      playback.requestPause(playbackId);
    }
  }, [playbackId, player, shouldPlay]);

  const effectivePlaybackRate = shouldPlay
    ? playbackRate
    : REEL_NORMAL_PLAYBACK_RATE;
  useEffect(() => {
    setReelPlaybackRate(player, effectivePlaybackRate);
  }, [effectivePlaybackRate, player]);

  const loading =
    !failed &&
    shouldPlay &&
    (status === "loading" ||
      status === "idle" ||
      (status === "readyToPlay" && !firstFrame));
  const errorKind = failed ? classifyPlaybackError(error) : null;
  const errorMessage = errorKind
    ? t(playbackErrorMessageKey(errorKind, "reel"))
    : null;

  useEffect(() => {
    if (!failed) return;
    logPlaybackFailure("reel", error);
  }, [error, failed]);

  useEffect(() => {
    onError(errorMessage);
  }, [errorMessage, onError]);

  const showPoster = Boolean(posterUri) && (!firstFrame || failed);
  return (
    <>
      {showPoster && posterUri ? (
        <Image
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityIgnoresInvertColors
        />
      ) : null}
      {!failed ? (
        <video.VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          nativeControls={false}
          contentFit="cover"
          onFirstFrameRender={() => setFirstFrame(true)}
          accessibilityLabel={label}
        />
      ) : null}
      {loading ? (
        <View style={styles.centerOverlay} pointerEvents="none">
          <View style={styles.spinnerBadge}>
            <ActivityIndicator size="small" color={REEL_INK} />
          </View>
        </View>
      ) : null}
    </>
  );
}

function ReelBottomInfo({
  post,
  expanded,
  onToggleExpand,
  onLayout,
}: {
  post: FeedPost;
  expanded: boolean;
  onToggleExpand: () => void;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { t } = useI18n();
  const avatarUri = post.author.avatarUrl;
  const avatar = useImageRetry(avatarUri);
  const username =
    post.author.username.trim().replace(/^@+/, "") || "unknown";
  const displayName = post.author.displayName.trim();
  const showDisplayName =
    displayName.length > 0 && displayName.toLowerCase() !== username.toLowerCase();
  const caption = post.caption.trim();
  const timestamp = instagramRelativeTime(post.takenAt);
  const views = viewCountLabel(post.viewCount);
  const showExpand = shouldShowReelCaptionToggle(caption);
  const meta = [
    t(feedPlatformLabelKey(post.platform)),
    timestamp,
    views !== null ? t("experimental.reels.views", { count: views }) : "",
  ].filter((part) => part !== "");

  return (
    <View
      style={styles.bottomInfo}
      pointerEvents="box-none"
      onLayout={onLayout}
    >
      <View style={styles.authorRow} pointerEvents="none">
        <View style={styles.authorAvatar}>
          {avatar.visible && avatarUri ? (
            <Image
              key={avatar.attemptKey}
              source={{ uri: avatarUri }}
              style={styles.authorAvatarImage}
              contentFit="cover"
              onError={avatar.onError}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <AppText
              variant="micro"
              color={REEL_INK}
              style={styles.authorAvatarInitials}
              accessibilityElementsHidden
              importantForAccessibility="no"
            >
              {initials(showDisplayName ? displayName : username)}
            </AppText>
          )}
        </View>
        <View style={styles.authorNameRow}>
          <AppText
            variant="body"
            color={REEL_INK}
            numberOfLines={1}
            style={styles.authorUsername}
          >
            @{username}
          </AppText>
          {showDisplayName ? (
            <AppText
              variant="meta"
              color={REEL_DISPLAY_NAME}
              numberOfLines={1}
              style={styles.authorDisplayName}
            >
              {displayName}
            </AppText>
          ) : null}
        </View>
      </View>

      {meta.length > 0 ? (
        <View pointerEvents="none">
          <AppText
            variant="micro"
            color={REEL_META}
            numberOfLines={1}
            style={styles.bottomMeta}
          >
            {meta.join(" · ")}
          </AppText>
        </View>
      ) : null}

      {caption ? (
        <View style={styles.captionBlock} pointerEvents="box-none">
          <View pointerEvents="none">
            <AppText
              variant="body"
              color={REEL_CAPTION_INK}
              numberOfLines={
                expanded ? undefined : REEL_CAPTION_COLLAPSED_LINES
              }
              style={styles.captionText}
            >
              {caption}
            </AppText>
          </View>
          {showExpand ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                expanded ? t("chat.action.less") : t("experimental.mixed.seeMore")
              }
              hitSlop={6}
              onPress={() => {
                tapLight();
                onToggleExpand();
              }}
              style={styles.seeMoreHit}
            >
              <AppText
                variant="label"
                color={REEL_INK}
                style={styles.seeMoreText}
              >
                {expanded ? t("chat.action.less") : t("experimental.mixed.seeMore")}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

interface ResolvedReelMedia {
  key: string;
  poster: string | null;
  video: string | null;
}

interface ReelPageProps {
  post: FeedPost;
  index: number;
  activeIndex: number;
  appActive: boolean;
  screenFocused: boolean;
  interrupted: boolean;
  height: number;
  muted: boolean;
  scrollEpoch: number;
  downloadPolicy: FeedDownloadPolicy;
  network: UpdateNetwork;
  likeOverride?: FeedLikeOverride;
  likeSupported: boolean;
  saving: boolean;
  /** The post's source offers comments and its media id is known. */
  commentsSupported: boolean;
  onOpenComments: (post: FeedPost) => void;
  onLike: (post: FeedPost, desired: boolean) => boolean;
  onSend: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onSave: (post: FeedPost) => void;
  onOpenActions: (post: FeedPost) => void;
  onRefreshPost?: (post: FeedPost) => Promise<FeedPost | null>;
  registerTargets?: ReelRegisterTargets;
}

function ReelPage({
  post,
  index,
  activeIndex,
  appActive,
  screenFocused,
  interrupted,
  height,
  muted,
  scrollEpoch,
  downloadPolicy,
  network,
  likeOverride,
  likeSupported,
  saving,
  commentsSupported,
  onOpenComments,
  onLike,
  onSend,
  onShare,
  onSave,
  onOpenActions,
  onRefreshPost,
  registerTargets,
}: ReelPageProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [localPost, setLocalPost] = useState<{
    source: FeedPost;
    post: FeedPost;
  } | null>(null);
  const effectivePost = localPost && localPost.source === post ? localPost.post : post;
  const media = effectivePost.media[0] ?? null;
  const postKey = feedPostKey(post);
  const pageKey = `${postKey}:${media?.id ?? "none"}`;
  const baseUrl = getApiBaseUrl();
  const token = getApiToken();
  const [cacheBust, setCacheBust] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryInFlightRef = useRef(false);
  const rawPoster = media?.url ?? null;
  const videoMediaCandidates =
    media && media.kind === "video"
      ? mediaPlaybackUrlCandidates(media, { baseUrl, kind: "video" })
      : [];
  const videoMediaKey = videoMediaCandidates.join("|");
  const videoSource =
    media && media.kind === "video"
      ? resolveMediaPlaybackSource(media, {
          baseUrl,
          token,
          kind: "video",
          cacheBust,
        })
      : null;
  const rawVideo = videoSource?.uri ?? null;
  const isVideo = Boolean(media && media.kind === "video" && rawVideo);
  const nearActive = Math.abs(index - activeIndex) <= 1;
  const isActive = index === activeIndex;
  const eligible = reelShouldPlay(
    index,
    activeIndex,
    appActive && !interrupted,
    screenFocused,
  );
  const capabilities = feedPlatformActionCapabilities(post.platform);
  const canLike = likeSupported && capabilities.like;
  const showHeart = capabilities.like;
  const canSave = capabilities.save;
  const likeView = effectiveLikeState(post.likeCount, likeOverride);
  const liked = likeView.liked;
  // Without a reported count a local like must not turn into "1".
  const likes =
    post.likeCount === undefined ? null : knownCountLabel(likeView.likeCount);
  const comments = knownCountLabel(post.commentCount);

  const [resolved, setResolved] = useState<ResolvedReelMedia | null>(null);
  const resolvedKey = `${pageKey}:${rawVideo ?? ""}`;
  const [paused, setPaused] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [playback, setPlayback] = useState<ReelPlaybackState | null>(null);
  const [holdSpeed, dispatchHoldSpeed] = useReducer(
    reelHoldSpeedReducer,
    REEL_HOLD_SPEED_IDLE,
  );
  const holdFastForwarding = holdSpeed.fastForwarding;
  const releaseHold = useCallback(
    () => dispatchHoldSpeed({ type: "release" }),
    [],
  );
  const cancelHold = useCallback(
    () => dispatchHoldSpeed({ type: "cancel" }),
    [],
  );
  const bottomInfoRectRef = useRef<ReelHoldRect | null>(null);
  const handleBottomInfoLayout = useCallback((event: LayoutChangeEvent) => {
    const { x, y, width, height } = event.nativeEvent.layout;
    bottomInfoRectRef.current = { x, y, width, height };
  }, []);
  const videoControlRef = useRef<ReelVideoControl | null>(null);
  const liveSeekAtRef = useRef(Number.NEGATIVE_INFINITY);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const railAvatarUri = post.author.avatarUrl;
  const railAvatar = useImageRetry(railAvatarUri);

  // Resolve cached copies before mounting the video/photo, so an offline reel
  // starts on the local file and the URI never swaps mid-playback. Re-check
  // when this page becomes active so a file prefetched while watching the
  // previous reel is picked up instead of falling back to the remote URL.
  useEffect(() => {
    if (!media) {
      setResolved(null);
      return;
    }
    let cancelled = false;
    setResolved((previous) =>
      previous && previous.key === resolvedKey ? previous : null,
    );
    const posterPromise = rawPoster
      ? getCachedFeedMedia(rawPoster, "photo").catch(() => null)
      : Promise.resolve(null);
    const videoPromise = (async () => {
      for (const candidate of videoMediaCandidates) {
        const hit = await getCachedFeedMedia(candidate, "video").catch(
          () => null,
        );
        if (hit) return hit;
      }
      return null;
    })();
    void Promise.all([posterPromise, videoPromise])
      .then(([poster, video]) => {
        if (!cancelled) setResolved({ key: resolvedKey, poster, video });
      })
      .catch(() => {
        if (!cancelled) {
          setResolved((previous) =>
            previous && previous.key === resolvedKey
              ? previous
              : { key: resolvedKey, poster: null, video: null },
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // videoMediaCandidates is represented by the stable joined key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, media, pageKey, rawPoster, resolvedKey, videoMediaKey]);

  // Prefetch and pin the posters/videos of the active reel and its neighbours
  // only; farther pages keep their players unmounted too.
  useEffect(() => {
    if (!nearActive) return;
    prefetchFeedPostMedia(post, {
      policy: downloadPolicy,
      network,
      visible: true,
      baseUrl: getApiBaseUrl(),
      token: getApiToken(),
    });
    const releases: Array<() => void> = [];
    for (const entry of post.media) {
      if (entry.url) releases.push(pinFeedMedia(entry.url, "photo"));
      if (entry.videoUrl) releases.push(pinFeedMedia(entry.videoUrl, "video"));
      if (entry.streamUrl) {
        releases.push(
          pinFeedMedia(
            entry.streamUrl,
            entry.kind === "video" ? "video" : "photo",
          ),
        );
      }
    }
    return () => {
      for (const release of releases) release();
    };
  }, [downloadPolicy, nearActive, network, post]);

  // A manual pause lasts only while this reel is the eligible active page;
  // scrolling away, backgrounding or blurring resets it so returning autoplays.
  useEffect(() => {
    if (!eligible) {
      setPaused(false);
      setScrubbing(false);
    }
  }, [eligible]);

  useEffect(() => {
    cancelHold();
    bottomInfoRectRef.current = null;
    setPaused(false);
    setScrubbing(false);
    setVideoError(null);
    setAttempt(0);
    setRetrying(false);
    setCacheBust(0);
    setLocalPost(null);
    setExpanded(false);
  }, [cancelHold, pageKey]);

  useEffect(() => {
    if (!nearActive) {
      cancelHold();
      setVideoError(null);
      setRetrying(false);
      setPaused(false);
      setScrubbing(false);
      setPlayback(null);
    }
  }, [cancelHold, nearActive]);

  useEffect(() => {
    if (videoError) setScrubbing(false);
  }, [videoError]);

  // A refreshed stream URL invalidates any previous friendlier error card.
  useEffect(() => {
    if (!rawVideo) return;
    setVideoError(null);
  }, [rawVideo]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const activeRef = useRef(isActive);
  activeRef.current = isActive;
  const postKeyRef = useRef(postKey);
  postKeyRef.current = postKey;

  const heartScale = useSharedValue(1);
  const likeButtonRef = useRef<ComponentRef<typeof View>>(null);
  const mediaRef = useRef<ComponentRef<typeof View>>(null);
  const pulseHeartNow = useCallback(() => {
    cancelAnimation(heartScale);
    heartScale.value = withSequence(
      withTiming(1.26, { duration: motion.duration.press }),
      withSpring(1, motion.spring.press),
    );
  }, [heartScale]);
  const pulseForPost = useCallback(
    (targetKey: string) => {
      if (
        !mountedRef.current ||
        !activeRef.current ||
        postKeyRef.current !== targetKey
      ) {
        return;
      }
      pulseHeartNow();
    },
    [pulseHeartNow],
  );
  useEffect(() => {
    cancelAnimation(heartScale);
    heartScale.value = 1;
  }, [pageKey, heartScale]);
  useEffect(
    () => () => {
      cancelAnimation(heartScale);
    },
    [heartScale],
  );
  const heartStyle = useAnimatedStyle(() => ({
    transform: [{ scale: heartScale.value }],
  }));

  const speedBadgeOpacity = useSharedValue(0);
  const speedBadgeScale = useSharedValue(0.92);
  useEffect(() => {
    cancelAnimation(speedBadgeOpacity);
    cancelAnimation(speedBadgeScale);
    if (reducedMotion) {
      speedBadgeOpacity.value = holdFastForwarding ? 1 : 0;
      speedBadgeScale.value = 1;
      return;
    }
    if (holdFastForwarding) {
      speedBadgeOpacity.value = withTiming(1, {
        duration: motion.duration.press,
        easing: motion.easing.out,
      });
      speedBadgeScale.value = withSequence(
        withTiming(1.08, {
          duration: motion.duration.press,
          easing: motion.easing.out,
        }),
        withSpring(1, motion.spring.press),
      );
    } else {
      speedBadgeOpacity.value = withTiming(0, {
        duration: motion.duration.quick,
        easing: motion.easing.in,
      });
      speedBadgeScale.value = withTiming(0.92, {
        duration: motion.duration.quick,
        easing: motion.easing.in,
      });
    }
  }, [
    holdFastForwarding,
    reducedMotion,
    speedBadgeOpacity,
    speedBadgeScale,
  ]);
  useEffect(
    () => () => {
      cancelAnimation(speedBadgeOpacity);
      cancelAnimation(speedBadgeScale);
    },
    [speedBadgeOpacity, speedBadgeScale],
  );
  const speedBadgeStyle = useAnimatedStyle(() => ({
    opacity: speedBadgeOpacity.value,
    transform: [{ scale: speedBadgeScale.value }],
  }));

  const hasMedia = Boolean(media);
  useEffect(() => {
    if (!registerTargets) return;
    registerTargets(postKey, {
      likeButton: likeButtonRef.current,
      media: mediaRef.current,
      pulse: () => pulseForPost(postKey),
    });
    return () => registerTargets(postKey, null);
  }, [canLike, hasMedia, postKey, pulseForPost, registerTargets]);

  const triggerLike = useCallback(
    (
      desired: boolean,
      from?: FlyingLikePoint | null,
      fallback: "media" | "button" = "media",
      forceAnimate = false,
    ): boolean => {
      const applied = onLike(post, desired);
      if (!desired) return applied;
      if (!applied && !forceAnimate) return applied;
      if (reducedMotion) {
        pulseForPost(postKey);
        return applied;
      }
      measureViewInWindow(likeButtonRef.current, (buttonRect) => {
        if (!mountedRef.current) return;
        if (!buttonRect) {
          pulseForPost(postKey);
          return;
        }
        const to = centerOfFlyingLikeRect(buttonRect);
        const launch = (origin: FlyingLikePoint | null) => {
          if (!mountedRef.current) return;
          if (
            !origin ||
            flyingLikeDistance(origin, to) < FLYING_LIKE_MIN_DISTANCE
          ) {
            pulseForPost(postKey);
            return;
          }
          const reached = fireFlyingLike({
            from: origin,
            to,
            emoji: "❤️",
            onArrive: () => pulseForPost(postKey),
          });
          if (!reached) pulseForPost(postKey);
        };
        if (from) {
          launch(from);
          return;
        }
        if (fallback === "button") {
          launch(to);
          return;
        }
        measureViewInWindow(mediaRef.current, (mediaRect) => {
          launch(mediaRect ? centerOfFlyingLikeRect(mediaRect) : null);
        });
      });
      return applied;
    },
    [onLike, post, postKey, pulseForPost, reducedMotion],
  );

  const handleLikePress = useCallback(
    (event: GestureResponderEvent) => {
      if (!canLike) return;
      const applied = triggerLike(
        !liked,
        pointFromReelEvent(event),
        "button",
      );
      if (applied) tapLight();
    },
    [canLike, liked, triggerLike],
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

  const handleScrubStart = useCallback(() => {
    liveSeekAtRef.current = Number.NEGATIVE_INFINITY;
    cancelHold();
    setScrubbing(true);
    videoControlRef.current?.beginScrub();
  }, [cancelHold]);

  const handleScrubChange = useCallback((seconds: number | null) => {
    if (seconds === null) return;
    const now = Date.now();
    if (shouldEmitLiveSeek(now, liveSeekAtRef.current)) {
      liveSeekAtRef.current = now;
      videoControlRef.current?.seekLive(seconds);
    }
  }, []);

  const handleScrubSeek = useCallback((seconds: number) => {
    videoControlRef.current?.seekTo(seconds);
    setScrubbing(false);
  }, []);

  const resolvedReady =
    resolved && resolved.key === resolvedKey ? resolved : null;
  const posterUri = resolvedReady ? (resolvedReady.poster ?? rawPoster) : null;
  const videoUri = resolvedReady ? (resolvedReady.video ?? rawVideo) : null;
  const playerVideoSource: PlaybackVideoSource | null = videoUri
    ? {
        uri: videoUri,
        proxy: Boolean(videoSource?.proxy),
        ...(!resolvedReady?.video && videoSource?.headers
          ? { headers: videoSource.headers }
          : {}),
      }
    : null;
  const reelPermalink = feedPermalink(post);
  const handleRetryPlayback = useCallback(async () => {
    if (retryInFlightRef.current) return;
    retryInFlightRef.current = true;
    setRetrying(true);
    setVideoError(null);
    setPaused(false);
    setScrubbing(false);
    const oldPost = post;
    const failedBase =
      media && media.kind === "video"
        ? resolveMediaPlaybackSource(media, { baseUrl, token, kind: "video" })
        : null;
    const wasLocal = Boolean(resolvedReady?.video);
    try {
      if (wasLocal) {
        for (const candidate of videoMediaCandidates) {
          await invalidateCachedFeedMedia(candidate, "video").catch(
            () => undefined,
          );
        }
      }
      let freshPost: FeedPost | null = null;
      if (onRefreshPost) {
        freshPost = await onRefreshPost(oldPost).catch(() => null);
      }
      if (freshPost) setLocalPost({ source: oldPost, post: freshPost });
      const nextSourceMedia = (freshPost ?? effectivePost).media[0] ?? null;
      const nextBase =
        nextSourceMedia && nextSourceMedia.kind === "video"
          ? resolveMediaPlaybackSource(nextSourceMedia, {
              baseUrl: getApiBaseUrl(),
              token: getApiToken(),
              kind: "video",
            })
          : null;
      const plan = planPlaybackRetry({
        failedUri: failedBase?.uri ?? null,
        freshUri: nextBase?.uri ?? null,
        wasLocal,
      });
      if (plan.aliasFrom && plan.aliasTo) {
        await refreshCachedFeedMediaUrl(
          plan.aliasFrom,
          plan.aliasTo,
          "video",
        ).catch(() => null);
      }
      setCacheBust((value) =>
        plan.cacheBust === "reset" ? 0 : value + 1,
      );
    } finally {
      retryInFlightRef.current = false;
      if (mountedRef.current) {
        setRetrying(false);
        setAttempt((value) => value + 1);
      }
    }
  }, [
    baseUrl,
    effectivePost,
    media,
    onRefreshPost,
    post,
    resolvedReady?.video,
    token,
    videoMediaCandidates,
  ]);
  const canTogglePlayback =
    isVideo &&
    Boolean(videoModule) &&
    Boolean(videoUri) &&
    Boolean(resolvedReady) &&
    !videoError;
  const label = mediaLabel(post, media);
  const holdConditions: ReelHoldSpeedConditions = {
    isVideo,
    ready: canTogglePlayback && Boolean(playback?.ready),
    eligible,
    paused,
    scrubbing,
  };
  const holdAllowed = canStartReelHoldSpeed(holdConditions);

  // Pause, scrub, blur/background, sheet open, page change or player error
  // all invalidate an armed hold and must restore 1× immediately.
  useEffect(() => {
    if (!holdAllowed) cancelHold();
  }, [cancelHold, holdAllowed]);

  const press = useReelPress({
    onSingleTap: () => {
      if (!canTogglePlayback || !eligible) return;
      cancelHold();
      setPaused((value) => !value);
    },
    onDoubleTap: canLike
      ? (point) => {
          const applied = triggerLike(true, point, "media", liked);
          if (applied || liked) tapMedium();
        }
      : undefined,
    onLongPress: (event) => {
      const point = localPointFromReelEvent(event);
      const inChrome = isReelChromeLongPressPoint(point, {
        headerBottom: insets.top + REEL_HEADER_BOTTOM_OFFSET,
        caption: bottomInfoRectRef.current,
      });
      if (!isVideo || inChrome) {
        tapMedium();
        onOpenActions(post);
        return;
      }
      if (!canStartReelHoldSpeed(holdConditions)) return;
      dispatchHoldSpeed({ type: "holdStart", conditions: holdConditions });
      tapMedium();
    },
  });

  // A pending single-tap pause must never land on a reel that scrolled away,
  // blurred or was interrupted while the double-tap delay was still running.
  useEffect(() => {
    if (!eligible || !nearActive) {
      press.cancelAll();
      cancelHold();
    }
  }, [cancelHold, eligible, nearActive, press.cancelAll]);

  // The pager tells mounted pages when a drag starts so a touch interrupted by
  // scrolling neither fires a stale single tap nor arms a double tap.
  const scrollEpochRef = useRef(scrollEpoch);
  useEffect(() => {
    if (scrollEpochRef.current === scrollEpoch) return;
    scrollEpochRef.current = scrollEpoch;
    press.cancelAll();
    cancelHold();
  }, [cancelHold, scrollEpoch, press.cancelAll]);

  let mediaContent: ReactNode;
  if (!media) {
    mediaContent = (
      <View style={styles.mediaFallback}>
        <Icon name="image" size={30} color={REEL_INK_SOFT} />
        <AppText variant="meta" color={REEL_INK_MUTED}>
          {t("experimental.feed.noPreview")}
        </AppText>
      </View>
    );
  } else if (!resolvedReady) {
    // Inactive neighbours keep their poster (or stay black) instead of
    // flashing a spinner before they scroll into view.
    mediaContent = isActive ? (
      <View style={styles.mediaFallback}>
        <ActivityIndicator size="small" color={REEL_INK} />
      </View>
    ) : rawPoster ? (
      <Image
        source={{ uri: rawPoster }}
        style={StyleSheet.absoluteFill}
        contentFit={isVideo ? "cover" : "contain"}
        accessibilityIgnoresInvertColors
        accessibilityLabel={label}
      />
    ) : (
      <View style={styles.mediaFallback} />
    );
  } else if (
    isVideo &&
    videoUri &&
    nearActive &&
    videoModule
  ) {
    mediaContent = (
      <ReelVideoPlayer
        key={`${resolvedKey}:${attempt}`}
        video={videoModule}
        videoSource={playerVideoSource ?? { uri: videoUri, proxy: false }}
        posterUri={posterUri}
        label={label}
        playbackId={`feed-reel:${postKey}`}
        index={index}
        activeIndex={activeIndex}
        appActive={appActive}
        screenFocused={screenFocused}
        interrupted={interrupted}
        muted={muted}
        paused={paused}
        scrubbing={scrubbing}
        playbackRate={reelHoldPlaybackRate(holdFastForwarding)}
        controlRef={videoControlRef}
        onExternalPause={cancelHold}
        onPlaybackState={isActive ? setPlayback : undefined}
        onError={setVideoError}
      />
    );
  } else if (posterUri) {
    mediaContent = (
      <Image
        source={{ uri: posterUri }}
        style={StyleSheet.absoluteFill}
        contentFit={isVideo ? "cover" : "contain"}
        transition={reducedMotion ? 0 : motion.duration.quick}
        accessibilityIgnoresInvertColors
        accessibilityLabel={label}
      />
    );
  } else {
    mediaContent = (
      <View style={styles.mediaFallback}>
        <Icon
          name={isVideo ? "video" : "image"}
          size={30}
          color={REEL_INK_SOFT}
        />
        <AppText variant="meta" color={REEL_INK_MUTED}>
          {t("experimental.feed.noPreview")}
        </AppText>
      </View>
    );
  }

  const noVideoPlayer =
    isVideo &&
    Boolean(resolvedReady) &&
    Boolean(videoUri) &&
    !videoModule;
  const showPausedBadge =
    isVideo && Boolean(videoUri) && Boolean(resolvedReady) && !videoError && paused;

  return (
    <View style={[styles.page, { height }]}>
      <View
        ref={mediaRef}
        collapsable={false}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        {mediaContent}
      </View>

      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={press.onPress}
        onPressIn={press.onPressIn}
        onPressOut={() => {
          press.onPressOut();
          releaseHold();
        }}
        onLongPress={press.onLongPress}
        delayLongPress={REEL_HOLD_SPEED_THRESHOLD_MS}
        accessibilityRole="button"
        accessibilityLabel={label}
      />

      <View pointerEvents="none" style={styles.bottomScrim}>
        {REEL_BOTTOM_SCRIM_ALPHAS.map((alpha, index) => (
          <View
            key={index}
            style={[styles.scrimBand, { backgroundColor: scrimColor(alpha) }]}
          />
        ))}
      </View>

      {showPausedBadge ? (
        <View style={styles.centerOverlay} pointerEvents="none">
          <View style={styles.playBadge}>
            <Icon name="play" size={28} color={REEL_INK} />
          </View>
        </View>
      ) : null}

      <View
        pointerEvents="none"
        style={[
          styles.speedBadgeWrap,
          { top: insets.top + REEL_SPEED_BADGE_OFFSET },
        ]}
        accessibilityElementsHidden={!holdFastForwarding}
        importantForAccessibility={
          holdFastForwarding ? "auto" : "no-hide-descendants"
        }
      >
        <Animated.View
          accessible
          accessibilityRole="text"
          accessibilityLabel="2×"
          style={[styles.speedBadge, speedBadgeStyle]}
        >
          <AppText
            variant="label"
            color={REEL_INK}
            style={styles.speedBadgeText}
          >
            2×
          </AppText>
        </Animated.View>
      </View>

      {noVideoPlayer && isActive ? (
        <View style={styles.centerOverlay} pointerEvents="none">
          <View style={styles.messageCard}>
            <Icon name="video" size={24} color={REEL_INK} />
            <AppText
              variant="body"
              color={REEL_INK}
              style={styles.centerText}
            >
              {t("experimental.reels.noVideoPlayer")}
            </AppText>
          </View>
        </View>
      ) : null}

      {retrying && isActive ? (
        <View style={styles.centerOverlay} pointerEvents="none">
          <View style={styles.spinnerBadge}>
            <ActivityIndicator size="small" color={REEL_INK} />
          </View>
        </View>
      ) : null}

      {videoError && isActive && !retrying ? (
        <View style={styles.centerOverlay} pointerEvents="box-none">
          <View style={styles.errorCard}>
            <Icon name="alert" size={20} color={REEL_INK} />
            <AppText
              variant="meta"
              color={REEL_INK}
              numberOfLines={4}
              style={styles.centerText}
            >
              {videoError}
            </AppText>
            <View style={styles.errorActions}>
              <TextButton
                color={REEL_INK}
                accessibilityLabel={t("experimental.retry")}
                onPress={() => {
                  void handleRetryPlayback();
                }}
              >
                {t("experimental.retry")}
              </TextButton>
              {reelPermalink ? (
                <TextButton
                  color={REEL_INK}
                  accessibilityLabel={t(feedOpenActionLabelKey(post.platform))}
                  onPress={() => {
                    void Linking.openURL(reelPermalink).catch(() => undefined);
                  }}
                >
                  {t(feedOpenActionLabelKey(post.platform))}
                </TextButton>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}

      {isActive &&
      isVideo &&
      Boolean(videoUri) &&
      Boolean(resolvedReady) &&
      Boolean(videoModule) &&
      !videoError &&
      playback ? (
        <VideoScrubber
          variant="reels"
          style={styles.reelScrubber}
          position={playback.currentTime}
          duration={playback.duration}
          label={t("a11y.seekLabel", { label })}
          disabled={
            !playback.ready ||
            !isScrubbableDuration(playback.duration, playback.isLive)
          }
          onScrubStart={handleScrubStart}
          onScrubChange={handleScrubChange}
          onSeek={handleScrubSeek}
          trackColor="rgba(255,255,255,0.28)"
          fillColor={REEL_INK}
          thumbColor={REEL_INK}
        />
      ) : null}

      <View style={styles.rail} pointerEvents="box-none">
        <View style={styles.railAvatar} pointerEvents="none">
          {railAvatar.visible && railAvatarUri ? (
            <Image
              key={railAvatar.attemptKey}
              source={{ uri: railAvatarUri }}
              style={styles.railAvatarImage}
              contentFit="cover"
              onError={railAvatar.onError}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <AppText
              variant="micro"
              color={REEL_INK}
              style={styles.railAvatarInitials}
              accessibilityElementsHidden
              importantForAccessibility="no"
            >
              {initials(
                post.author.displayName || post.author.username || "?",
              )}
            </AppText>
          )}
        </View>

        {showHeart ? (
          canLike ? (
            <Pressable
              collapsable={false}
              accessibilityRole="button"
              accessibilityLabel={likeAccessibilityLabel(liked, likes)}
              accessibilityState={{ selected: liked }}
              onPress={handleLikePress}
              style={({ pressed }) => [
                styles.railItem,
                pressed ? styles.railPressed : null,
              ]}
            >
              <View
                ref={likeButtonRef}
                collapsable={false}
                style={styles.railGlyph}
              >
                <Animated.View style={heartStyle}>
                  <View style={styles.iconShadow}>
                    <Icon
                      name="heart"
                      size={32}
                      color={liked ? REEL_LIKE_RED : REEL_INK}
                      filled={liked}
                      strokeWidth={2}
                    />
                  </View>
                </Animated.View>
              </View>
              {likes !== null ? (
                <AppText
                  variant="micro"
                  color={REEL_INK}
                  style={styles.railCount}
                >
                  {likes}
                </AppText>
              ) : null}
            </Pressable>
          ) : (
            <View style={styles.railItem} pointerEvents="none">
              <View style={styles.railGlyph}>
                <View style={styles.iconShadow}>
                  <Icon
                    name="heart"
                    size={32}
                    color={REEL_INK_SOFT}
                    strokeWidth={2}
                  />
                </View>
              </View>
              {likes !== null ? (
                <AppText
                  variant="micro"
                  color={REEL_INK_MUTED}
                  style={styles.railCount}
                >
                  {likes}
                </AppText>
              ) : null}
            </View>
          )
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
              styles.railItem,
              pressed ? styles.railPressed : null,
            ]}
          >
            <View style={styles.railGlyph}>
              <View style={styles.iconShadow}>
                <Icon name="comment" size={29} color={REEL_INK} strokeWidth={2} />
              </View>
            </View>
            {comments !== null ? (
              <AppText
                variant="micro"
                color={REEL_INK}
                style={styles.railCount}
              >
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
            styles.railItem,
            pressed ? styles.railPressed : null,
          ]}
        >
          <View style={styles.railGlyph}>
            <View style={styles.iconShadow}>
              <Icon name="send" size={29} color={REEL_INK} strokeWidth={2} />
            </View>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("experimental.actions.share")}
          onPress={handleSharePress}
          style={({ pressed }) => [
            styles.railItem,
            pressed ? styles.railPressed : null,
          ]}
        >
          <View style={styles.railGlyph}>
            <View style={styles.iconShadow}>
              <Icon name="share" size={28} color={REEL_INK} strokeWidth={2} />
            </View>
          </View>
        </Pressable>

        {canSave ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(
              saving ? "experimental.actions.saving" : "experimental.actions.save",
            )}
            accessibilityState={{ disabled: saving, busy: saving }}
            disabled={saving}
            onPress={handleSavePress}
            style={({ pressed }) => [
              styles.railItem,
              pressed ? styles.railPressed : null,
              saving ? styles.railBusy : null,
            ]}
          >
            <View style={styles.railGlyph}>
              {saving ? (
                <ActivityIndicator size="small" color={REEL_INK} />
              ) : (
                <View style={styles.iconShadow}>
                  <Icon name="download" size={28} color={REEL_INK} strokeWidth={2} />
                </View>
              )}
            </View>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("experimental.actions.more")}
          onPress={handleMorePress}
          style={({ pressed }) => [
            styles.railItem,
            pressed ? styles.railPressed : null,
          ]}
        >
          <View style={styles.railGlyph}>
            <View style={styles.iconShadow}>
              <Icon name="more" size={28} color={REEL_INK} />
            </View>
          </View>
        </Pressable>
      </View>

      <ReelBottomInfo
        post={post}
        expanded={expanded}
        onToggleExpand={() => setExpanded((value) => !value)}
        onLayout={handleBottomInfoLayout}
      />
    </View>
  );
}

export interface ExperimentalReelsProps {
  posts: readonly FeedPost[];
  resetKey?: string;
  appActive: boolean;
  screenFocused: boolean;
  interrupted?: boolean;
  downloadPolicy: FeedDownloadPolicy;
  network: UpdateNetwork;
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  onLoadMore: () => void;
  onRetryLoadMore: () => void;
  /** Nothing unseen is left to load right now. */
  caughtUp?: boolean;
  onCheckAgain?: () => void;
  error: string | null;
  unavailableMessage: string | null;
  sessionExpired: boolean;
  onRetryError: () => void;
  onReconnect: () => void;
  onViewableItemsChanged: (info: ReelViewableItemsInfo) => void;
  mode: FeedMode;
  onModeChange: (mode: FeedMode) => void;
  onBack?: () => void;
  onOpenFilters: () => void;
  filtersOpen: boolean;
  onOpenTikTokChats?: () => void;
  showTikTokInbox?: boolean;
  showStories?: boolean;
  storiesUnseen?: boolean;
  onOpenStories?: () => void;
  getLikeOverride: (post: FeedPost) => FeedLikeOverride | undefined;
  likeSupportedFor: (post: FeedPost) => boolean;
  commentsSupportedFor: (post: FeedPost) => boolean;
  onOpenComments: (post: FeedPost) => void;
  savingKeys: ReadonlySet<string>;
  onLike: (post: FeedPost, desired: boolean) => boolean;
  onSend: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onSave: (post: FeedPost) => void;
  onOpenActions: (post: FeedPost) => void;
  onRefreshPost?: (post: FeedPost) => Promise<FeedPost | null>;
  registerTargets?: ReelRegisterTargets;
}

export function ExperimentalReels({
  posts,
  resetKey,
  appActive,
  screenFocused,
  interrupted = false,
  downloadPolicy,
  network,
  loading,
  refreshing,
  onRefresh,
  hasMore,
  loadingMore,
  loadMoreError,
  onLoadMore,
  onRetryLoadMore,
  caughtUp = false,
  onCheckAgain,
  error,
  unavailableMessage,
  sessionExpired,
  onRetryError,
  onReconnect,
  onViewableItemsChanged,
  mode,
  onModeChange,
  onBack,
  onOpenFilters,
  filtersOpen,
  onOpenTikTokChats,
  showTikTokInbox = true,
  showStories = false,
  storiesUnseen = false,
  onOpenStories,
  getLikeOverride,
  likeSupportedFor,
  commentsSupportedFor,
  onOpenComments,
  savingKeys,
  onLike,
  onSend,
  onShare,
  onSave,
  onOpenActions,
  onRefreshPost,
  registerTargets,
}: ExperimentalReelsProps) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const listRef = useRef<FlatList<FeedPost>>(null);
  const [pageHeight, setPageHeight] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const { muted, toggleMuted } = useFeedSound();
  const reducedMotion = useReducedMotion();
  const [scrollEpoch, setScrollEpoch] = useState(0);

  const pageHeightRef = useRef(0);
  const previousPageHeightRef = useRef(0);
  const activeIndexRef = useRef(0);
  const postsRef = useRef(posts);
  postsRef.current = posts;
  const onViewableRef = useRef(onViewableItemsChanged);
  onViewableRef.current = onViewableItemsChanged;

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
      offset: reelPageOffset(
        activeIndexRef.current,
        pageHeight,
        postsRef.current.length,
      ),
      animated: false,
    });
  }, [pageHeight]);

  // Mode/platform/account switches replace the list: start from the top.
  useEffect(() => {
    activeIndexRef.current = 0;
    setActiveIndex(0);
    if (pageHeightRef.current > 0) {
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [resetKey]);

  // Hiding a post or a shorter refresh can leave the index past the end.
  useEffect(() => {
    const count = posts.length;
    if (count <= 0) {
      if (activeIndexRef.current !== 0) {
        activeIndexRef.current = 0;
        setActiveIndex(0);
      }
      return;
    }
    if (activeIndexRef.current < count) return;
    const next = clampReelIndex(activeIndexRef.current, count);
    activeIndexRef.current = next;
    setActiveIndex(next);
    if (pageHeightRef.current > 0) {
      listRef.current?.scrollToOffset({
        offset: reelPageOffset(next, pageHeightRef.current),
        animated: false,
      });
    }
  }, [posts.length]);

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: REEL_VIEWABILITY_PERCENT,
  }).current;

  const handleViewableItemsChanged = useRef(
    ({ viewableItems }: ReelViewableItemsInfo) => {
      onViewableRef.current({ viewableItems });
      const count = postsRef.current.length;
      if (count <= 0) return;
      let nextIndex: number | null = null;
      for (const token of viewableItems) {
        if (!token.isViewable) continue;
        if (
          typeof token.index === "number" &&
          Number.isFinite(token.index) &&
          token.index >= 0
        ) {
          nextIndex = token.index;
          break;
        }
        if (token.item) {
          const key = feedPostKey(token.item);
          const found = postsRef.current.findIndex(
            (entry) => feedPostKey(entry) === key,
          );
          if (found >= 0) {
            nextIndex = found;
            break;
          }
        }
      }
      if (nextIndex === null) return;
      const clamped = clampReelIndex(nextIndex, count);
      if (activeIndexRef.current === clamped) return;
      activeIndexRef.current = clamped;
      setActiveIndex(clamped);
    },
  ).current;

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (pageHeightRef.current <= 0) return;
      const next = reelIndexAtOffset(
        event.nativeEvent.contentOffset.y,
        pageHeightRef.current,
        postsRef.current.length,
      );
      if (activeIndexRef.current === next) return;
      activeIndexRef.current = next;
      setActiveIndex(next);
    },
    [],
  );

  const handleScrollBeginDrag = useCallback(() => {
    setScrollEpoch((value) => value + 1);
  }, []);

  const handleEndReached = useCallback(() => {
    if (
      loading ||
      refreshing ||
      loadingMore ||
      loadMoreError !== null ||
      !hasMore
    ) {
      return;
    }
    onLoadMore();
  }, [
    hasMore,
    loadMoreError,
    loading,
    loadingMore,
    onLoadMore,
    refreshing,
  ]);

  // Keep the next five reels prepared: the active reel's media is promoted to
  // the front of the bounded download queue, then the following reels in order
  // (plus one behind), and the preload window stays pinned against LRU
  // eviction. Player mounting stays limited to active ±1 for decoder/RAM safety.
  useEffect(() => {
    if (posts.length <= 0) return;
    const active = clampReelIndex(activeIndex, posts.length);
    const range = reelPreloadRange(active, posts.length);
    const orderedIndices = [
      ...range.filter((index) => index === active),
      ...range.filter((index) => index > active),
      ...range.filter((index) => index < active),
    ];
    const orderedPosts: FeedPost[] = [];
    for (const index of orderedIndices) {
      const post = posts[index];
      if (post) orderedPosts.push(post);
    }
    if (orderedPosts.length === 0) return;
    prefetchFeedPostsMedia(orderedPosts, {
      policy: downloadPolicy,
      network,
      visible: true,
      priority: "active-first",
      baseUrl: getApiBaseUrl(),
      token: getApiToken(),
    });
    const releases: Array<() => void> = [];
    for (const post of orderedPosts) {
      for (const entry of post.media) {
        if (entry.url) releases.push(pinFeedMedia(entry.url, "photo"));
        if (entry.videoUrl) releases.push(pinFeedMedia(entry.videoUrl, "video"));
        if (entry.streamUrl) {
          releases.push(
            pinFeedMedia(
              entry.streamUrl,
              entry.kind === "video" ? "video" : "photo",
            ),
          );
        }
      }
    }
    return () => {
      for (const release of releases) release();
    };
  }, [activeIndex, downloadPolicy, network, posts]);

  // Fetch the next page before the last reels are reached so the five-ahead
  // preparation window never runs dry. onEndReached stays as a fallback and
  // caughtUp pauses automatic retries until the person asks to check again.
  useEffect(() => {
    const busy =
      loading ||
      refreshing ||
      loadingMore ||
      loadMoreError !== null ||
      caughtUp;
    if (!shouldLoadMoreReels(activeIndex, posts.length, hasMore, busy)) return;
    onLoadMore();
  }, [
    activeIndex,
    caughtUp,
    hasMore,
    loadMoreError,
    loading,
    loadingMore,
    onLoadMore,
    posts.length,
    refreshing,
  ]);

  const renderItem = useCallback(
    ({ item, index }: { item: FeedPost; index: number }) => (
      <ReelPage
        post={item}
        index={index}
        activeIndex={activeIndex}
        appActive={appActive}
        screenFocused={screenFocused}
        interrupted={interrupted}
        height={pageHeight}
        muted={muted}
        scrollEpoch={scrollEpoch}
        downloadPolicy={downloadPolicy}
        network={network}
        likeOverride={getLikeOverride(item)}
        likeSupported={likeSupportedFor(item)}
        saving={savingKeys.has(feedPostKey(item))}
        commentsSupported={commentsSupportedFor(item)}
        onOpenComments={onOpenComments}
        onLike={onLike}
        onSend={onSend}
        onShare={onShare}
        onSave={onSave}
        onOpenActions={onOpenActions}
        onRefreshPost={onRefreshPost}
        registerTargets={registerTargets}
      />
    ),
    [
      activeIndex,
      appActive,
      commentsSupportedFor,
      downloadPolicy,
      getLikeOverride,
      interrupted,
      likeSupportedFor,
      muted,
      network,
      onLike,
      onOpenActions,
      onOpenComments,
      onRefreshPost,
      onSave,
      onSend,
      onShare,
      pageHeight,
      registerTargets,
      savingKeys,
      screenFocused,
      scrollEpoch,
    ],
  );

  const keyExtractor = useCallback((item: FeedPost) => feedPostKey(item), []);

  const getItemLayout = useCallback(
    (_data: Readonly<ArrayLike<FeedPost>> | undefined, index: number) => ({
      length: pageHeight,
      offset: reelPageOffset(index, pageHeight),
      index,
    }),
    [pageHeight],
  );

  const activePost =
    posts.length > 0
      ? posts[clampReelIndex(activeIndex, posts.length)]
      : undefined;
  const activeMedia = activePost?.media[0] ?? null;
  const activeHasVideo = Boolean(
    activeMedia && activeMedia.kind === "video" && activeMedia.videoUrl,
  );

  /* Swipe right anywhere on the reel to go back. */
  const backX = useSharedValue(0);
  const backTouch = useSharedValue({ x: 0, y: 0, localY: 0, at: 0 });
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const cancelBackRef = useRef<(() => void) | null>(null);
  const backResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goBack = useCallback(() => {
    tapLight();
    cancelBackRef.current?.();
    // Navigating inside the native gesture callback can crash the handler.
    cancelBackRef.current = afterGesture(() => onBackRef.current?.());
    // The tab stays mounted, and leaving may be refused: never stay shifted.
    if (backResetRef.current) clearTimeout(backResetRef.current);
    backResetRef.current = setTimeout(() => {
      backX.value = 0;
    }, 600);
  }, [backX]);
  useEffect(
    () => () => {
      cancelBackRef.current?.();
      if (backResetRef.current) clearTimeout(backResetRef.current);
    },
    [],
  );
  useEffect(() => {
    if (screenFocused) backX.value = 0;
  }, [backX, screenFocused]);
  const canSwipeBack = Boolean(onBack) && !interrupted;
  const backGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canSwipeBack)
        .manualActivation(true)
        .onTouchesDown((event) => {
          "worklet";
          if (event.numberOfTouches > 1) return;
          const touch = event.allTouches[0];
          if (!touch) return;
          backTouch.value = {
            x: touch.absoluteX,
            y: touch.absoluteY,
            localY: touch.y,
            at: Date.now(),
          };
        })
        .onTouchesMove((event, manager) => {
          "worklet";
          // Once active, the pan itself follows the finger.
          if (event.state === State.ACTIVE) return;
          const touch = event.allTouches[0];
          if (!touch) return;
          const start = backTouch.value;
          const decision = reelBackActivation({
            dx: touch.absoluteX - start.x,
            dy: touch.absoluteY - start.y,
            startX: start.x,
            startY: start.localY,
            width: windowWidth,
            height: pageHeight,
            heldMs: Date.now() - start.at,
            pointers: event.numberOfTouches,
          });
          if (decision === "activate") manager.activate();
          else if (decision === "fail") manager.fail();
        })
        .onUpdate((event) => {
          "worklet";
          if (reducedMotion) return;
          backX.value = Math.max(0, event.absoluteX - backTouch.value.x);
        })
        .onEnd((event, success) => {
          "worklet";
          if (
            success &&
            reelBackCommits({
              translationX: event.absoluteX - backTouch.value.x,
              translationY: event.absoluteY - backTouch.value.y,
              velocityX: event.velocityX,
            })
          ) {
            runOnJS(goBack)();
            return;
          }
          backX.value = reducedMotion ? 0 : withSpring(0, motion.spring.snap);
        }),
    [
      backTouch,
      backX,
      canSwipeBack,
      goBack,
      pageHeight,
      reducedMotion,
      windowWidth,
    ],
  );
  const backStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: backX.value }],
  }));

  const extraData = {
    activeIndex,
    appActive,
    screenFocused,
    interrupted,
    muted,
    scrollEpoch,
    pageHeight,
    savingKeys,
    getLikeOverride,
  };

  const banner =
    error || unavailableMessage ? (
      <View style={styles.bannerCard}>
        <Notice
          tone={error ? "danger" : "offline"}
          action={
            error ? (
              sessionExpired ? (
                <View style={styles.noticeActions}>
                  <TextButton onPress={onReconnect}>
                    {t("settings.experimental.reconnect")}
                  </TextButton>
                  <TextButton onPress={onRetryError}>
                    {t("experimental.retry")}
                  </TextButton>
                </View>
              ) : (
                <TextButton onPress={onRetryError}>
                  {t("experimental.retry")}
                </TextButton>
              )
            ) : undefined
          }
        >
          {error && unavailableMessage
            ? `${unavailableMessage} ${error}`
            : error ?? unavailableMessage}
        </Notice>
      </View>
    ) : loadMoreError ? (
      <View style={styles.bannerCard}>
        <Notice
          tone="danger"
          action={
            <TextButton onPress={onRetryLoadMore}>
              {t("experimental.retry")}
            </TextButton>
          }
        >
          {loadMoreError}
        </Notice>
      </View>
    ) : null;

  // Said where it matters: on the last reel, or on the first one right after a
  // pull to refresh that brought nothing new.
  const showCaughtUp =
    caughtUp &&
    !loadingMore &&
    !refreshing &&
    (activeIndex === 0 || activeIndex >= posts.length - 1);

  return (
    <View style={styles.root} onLayout={handleLayout}>
      {pageHeight > 0 ? (
        <GestureDetector gesture={backGesture}>
          <Animated.View collapsable={false} style={[styles.fill, backStyle]}>
            <FlatList
              ref={listRef}
              data={posts as FeedPost[]}
              keyExtractor={keyExtractor}
              renderItem={renderItem}
              extraData={extraData}
              getItemLayout={getItemLayout}
              pagingEnabled
              snapToInterval={pageHeight}
              snapToAlignment="start"
              decelerationRate="fast"
              disableIntervalMomentum
              showsVerticalScrollIndicator={false}
              removeClippedSubviews={false}
              initialNumToRender={1}
              maxToRenderPerBatch={2}
              windowSize={3}
              onViewableItemsChanged={handleViewableItemsChanged}
              viewabilityConfig={viewabilityConfig}
              onScrollBeginDrag={handleScrollBeginDrag}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              onEndReached={handleEndReached}
              onEndReachedThreshold={0.6}
              alwaysBounceVertical
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={REEL_INK}
                  colors={[colors.accent]}
                  progressBackgroundColor={colors.ground}
                  progressViewOffset={insets.top}
                />
              }
              style={styles.list}
              accessibilityLabel={t("experimental.mixed.listLabel")}
            />
          </Animated.View>
        </GestureDetector>
      ) : (
        <View style={styles.fill} />
      )}

      {banner || loadingMore || showCaughtUp ? (
        <View
          pointerEvents="box-none"
          style={[styles.bannerWrap, { top: insets.top + 64 }]}
        >
          {banner}
          {showCaughtUp ? (
            <View style={styles.caughtUpCard} accessibilityLiveRegion="polite">
              <AppText
                variant="label"
                color={REEL_INK}
                style={styles.centerText}
              >
                {t("experimental.reels.caughtUpTitle")}
              </AppText>
              {onCheckAgain ? (
                <TextButton color={REEL_INK} onPress={onCheckAgain}>
                  {t("experimental.reels.checkAgain")}
                </TextButton>
              ) : null}
            </View>
          ) : null}
          {loadingMore ? (
            <View style={styles.loadingMorePill}>
              <ActivityIndicator size="small" color={REEL_INK} />
              <AppText variant="micro" color={REEL_INK}>
                {t("experimental.mixed.loadingMore")}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}

      <ExperimentalReelsTopOverlay
        mode={mode}
        onModeChange={onModeChange}
        onBack={onBack}
        onOpenFilters={onOpenFilters}
        filtersOpen={filtersOpen}
        onOpenTikTokChats={onOpenTikTokChats}
        showTikTokInbox={showTikTokInbox}
        showStories={showStories}
        storiesUnseen={storiesUnseen}
        onOpenStories={onOpenStories}
        showMute={activeHasVideo && Boolean(videoModule)}
        muted={muted}
        onToggleMute={toggleMuted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: REEL_BG },
  fill: { flex: 1 },
  list: { flex: 1, backgroundColor: REEL_BG },
  page: {
    width: "100%",
    overflow: "hidden",
    backgroundColor: REEL_BG,
  },

  topOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingBottom: 26,
  },
  topScrim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  scrimBand: { flex: 1 },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    minHeight: 44,
  },
  topBack: {
    width: 44,
    height: 44,
    marginLeft: -8,
    alignItems: "center",
    justifyContent: "center",
  },
  iconShadow: REEL_ICON_SHADOW,
  topTabs: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginLeft: 2,
    minWidth: 0,
  },
  topTab: {
    minHeight: 44,
    paddingHorizontal: 6,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 1,
  },
  topTabLabel: {
    fontFamily: fonts.uiBold,
    fontSize: 16,
    lineHeight: 20,
    letterSpacing: -0.1,
    ...REEL_TEXT_SHADOW,
  },
  topTabUnderline: {
    width: 18,
    height: 2,
    marginTop: 2,
    borderRadius: 1,
    backgroundColor: REEL_INK,
    opacity: 0,
  },
  topTabUnderlineActive: { opacity: 1 },
  topPressed: { opacity: 0.65 },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: -6,
  },
  topAction: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  topActionDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: "#ec2555",
    borderWidth: 1.5,
    borderColor: REEL_BG,
  },

  bottomScrim: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: REEL_BOTTOM_SCRIM_ALPHAS.length * REEL_BOTTOM_SCRIM_BAND_HEIGHT,
  },

  reelScrubber: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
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
  spinnerBadge: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  playBadge: {
    width: 64,
    height: 64,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    backgroundColor: "rgba(0,0,0,0.42)",
  },
  speedBadgeWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
  },
  speedBadge: {
    minWidth: 46,
    height: 30,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(0,0,0,0.62)",
  },
  speedBadgeText: {
    fontFamily: fonts.uiBold,
    fontSize: 15,
    lineHeight: 18,
    letterSpacing: 0.2,
  },
  messageCard: {
    alignItems: "center",
    gap: space.sm,
    maxWidth: 280,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.card,
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  errorCard: {
    alignItems: "center",
    gap: space.sm,
    maxWidth: 300,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    backgroundColor: "rgba(0,0,0,0.72)",
  },
  errorActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  centerText: { textAlign: "center" },

  mediaFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingHorizontal: space.xl,
    backgroundColor: "#111111",
  },

  rail: {
    position: "absolute",
    right: REEL_RAIL_RIGHT,
    bottom: 24,
    alignItems: "center",
    gap: 18,
    width: REEL_RAIL_WIDTH,
  },
  railAvatar: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: REEL_INK,
    backgroundColor: "rgba(0,0,0,0.32)",
  },
  railAvatarImage: { width: "100%", height: "100%" },
  railAvatarInitials: {
    fontFamily: fonts.uiSemibold,
    fontSize: 15,
    lineHeight: 18,
  },
  railItem: {
    alignItems: "center",
    justifyContent: "center",
    width: REEL_RAIL_WIDTH,
  },
  railGlyph: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  railCount: {
    marginTop: 3,
    fontFamily: fonts.uiBold,
    fontSize: 13,
    lineHeight: 16,
    ...REEL_TEXT_SHADOW,
  },
  railPressed: { opacity: 0.6 },
  railBusy: { opacity: 0.65 },

  bottomInfo: {
    position: "absolute",
    left: 14,
    right: REEL_BOTTOM_INFO_RIGHT,
    bottom: 26,
    gap: 5,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  authorAvatar: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.9)",
    backgroundColor: "rgba(0,0,0,0.32)",
  },
  authorAvatarImage: { width: "100%", height: "100%" },
  authorAvatarInitials: {
    fontFamily: fonts.uiSemibold,
    fontSize: 13,
    lineHeight: 16,
  },
  authorNameRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  authorUsername: {
    flexShrink: 0,
    fontFamily: fonts.uiBold,
    fontSize: 15,
    lineHeight: 19,
    ...REEL_TEXT_SHADOW,
  },
  authorDisplayName: {
    flexShrink: 1,
    fontFamily: fonts.ui,
    fontSize: 13,
    lineHeight: 18,
    ...REEL_TEXT_SHADOW,
  },
  bottomMeta: {
    fontFamily: fonts.ui,
    fontSize: 12,
    lineHeight: 16,
    ...REEL_TEXT_SHADOW,
  },
  captionBlock: { gap: 2 },
  captionText: {
    fontFamily: fonts.ui,
    fontSize: 14,
    lineHeight: 19,
    ...REEL_TEXT_SHADOW,
  },
  seeMoreHit: { alignSelf: "flex-start", minHeight: 24, justifyContent: "center" },
  seeMoreText: {
    fontFamily: fonts.uiBold,
    fontSize: 14,
    lineHeight: 19,
    ...REEL_TEXT_SHADOW,
  },

  bannerWrap: {
    position: "absolute",
    left: space.md,
    right: space.md,
    alignItems: "center",
    gap: space.sm,
  },
  bannerCard: {
    width: "100%",
    maxWidth: 460,
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.raised,
  },
  noticeActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  caughtUpCard: {
    alignItems: "center",
    maxWidth: 320,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    borderRadius: radius.card,
    backgroundColor: "rgba(0,0,0,0.65)",
  },
  loadingMorePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
});
