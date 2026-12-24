import { motion } from "@/lib/motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { m3Durations } from "@/lib/m3-motion";
/**
 * Full-screen Instagram Stories viewer for the experimental feed.
 *
 * A Modal sits above the dock so the story owns the whole screen. Progress is
 * segmented per item for the current tray user; images time out after 5 s and
 * videos advance on `playToEnd` (with live progress from the player). Holding
 * or leaving the app pauses both the timer and playback. Taps on the left/
 * right thirds step across items and users, the middle toggles pause, and a
 * downward drag dismisses the viewer. Seen state is reported to the caller and
 * never sent to Instagram.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { useEvent, useEventListener } from "expo";
import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/ui/app-text";
import { Icon, type IconName } from "@/components/ui/icons";
import { InitialsAvatar } from "@/components/initials-avatar";
import { tapLight } from "@/lib/haptics";
import { useI18n } from "@/lib/i18n";
import {
  isStoryUserSeen,
  storyAvatarUrl,
  storyItemDurationMs,
  storyNextPosition,
  storyOpenUrl,
  storyProgress,
  storyPreviousPosition,
  storyRelativeTime,
  storyRemainingMs,
  storySwipeDragOffset,
  storySwipeNavigation,
  storySwipeShouldClose,
  storyTapAction,
  type StoriesSeenMap,
  type StoryPosition,
} from "@/lib/instagram-stories";
import {
  ensureCachedFeedMedia,
  getCachedFeedMedia,
  useFeedMediaUri,
} from "@/lib/feed-media-store";
import { radius, m3Media, m3Colors, withAlpha, colors, createStyles, useThemeVersion, fonts, useResolvedScheme } from "@/lib/theme";
import type {
  InstagramStoriesTrayItem,
  InstagramStoryItem,
} from "@/lib/types";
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
const playback = sharedPlaybackArbiter;

const STORY_BG = m3Media.scrim;
const STORY_INK = m3Media.ink;
const STORY_INK_SOFT = withAlpha(m3Media.ink, 0.78);
const STORY_TRACK = withAlpha(m3Media.ink, 0.34);
const STORY_TEXT_SHADOW = {
  textShadowColor: withAlpha(m3Media.scrim, 0.75),
  textShadowRadius: 3,
  textShadowOffset: { width: 0, height: 1 },
};
const STORY_ICON_SHADOW = {
  shadowColor: m3Media.scrim,
  shadowOpacity: 0.4,
  shadowRadius: 3,
  shadowOffset: { width: 0, height: 1 },
  elevation: 2,
};

type StoryMediaError = "image" | "video" | "noPlayer";

function StoryChromeButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  useThemeVersion();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={() => {
        tapLight();
        onPress();
      }}
      style={({ pressed }) => [styles.chromeButton, pressed ? styles.pressed : null]}
    >
      <View style={STORY_ICON_SHADOW}>
        <Icon name={icon} size={24} color={STORY_INK} strokeWidth={2.1} />
      </View>
    </Pressable>
  );
}

function StoryVideo({
  video,
  uri,
  posterUri,
  label,
  playbackId,
  active,
  appActive,
  paused,
  muted,
  progress,
  onEnded,
  onError,
}: {
  video: VideoModule;
  uri: string;
  posterUri: string | null;
  label: string;
  playbackId: string;
  active: boolean;
  appActive: boolean;
  paused: boolean;
  muted: boolean;
  progress: SharedValue<number>;
  onEnded: () => void;
  onError: () => void;
}) {
  useThemeVersion();
  const player = video.useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.muted = muted;
    instance.timeUpdateEventInterval = 0.1;
  });
  const { status } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const [firstFrame, setFirstFrame] = useState(false);
  const [duration, setDuration] = useState(0);
  const endedRef = useRef(false);
  const errorRef = useRef(false);
  const onEndedRef = useRef(onEnded);
  const onErrorRef = useRef(onError);
  onEndedRef.current = onEnded;
  onErrorRef.current = onError;
  const durationRef = useRef(0);
  durationRef.current = duration;

  useEffect(() => {
    player.muted = muted;
  }, [muted, player]);

  useEffect(() => {
    playback.register(playbackId, () => player.pause());
    return () => {
      player.pause();
      playback.unregister(playbackId);
      endedRef.current = true;
    };
  }, [playbackId, player]);

  useEventListener(player, "sourceLoad", ({ duration: loaded }) => {
    if (Number.isFinite(loaded) && loaded > 0) setDuration(loaded);
  });

  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    if (endedRef.current) return;
    const total = player.duration || durationRef.current;
    if (Number.isFinite(total) && total > 0) {
      const fraction = Math.min(1, Math.max(0, currentTime / total));
      progress.value = fraction;
      if (fraction >= 0.999) {
        endedRef.current = true;
        progress.value = 1;
        onEndedRef.current();
      }
    }
  });

  useEventListener(player, "playToEnd", () => {
    if (endedRef.current) return;
    endedRef.current = true;
    progress.value = 1;
    onEndedRef.current();
  });

  const failed = status === "error";
  useEffect(() => {
    if (!failed || errorRef.current) return;
    errorRef.current = true;
    onErrorRef.current();
  }, [failed]);

  const shouldPlay = active && appActive && !paused && !failed && !endedRef.current;
  useEffect(() => {
    if (shouldPlay) {
      playback.requestPlay(playbackId);
      player.play();
    } else {
      player.pause();
      playback.requestPause(playbackId);
    }
  }, [playbackId, player, shouldPlay]);

  const loading =
    !failed &&
    shouldPlay &&
    (status === "loading" ||
      status === "idle" ||
      (status === "readyToPlay" && !firstFrame));
  const showPoster = Boolean(posterUri) && (!firstFrame || failed);

  return (
    <>
      {showPoster && posterUri ? (
        <Image
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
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
          <ActivityIndicator size="large" color={STORY_INK} />
        </View>
      ) : null}
    </>
  );
}

export interface ExperimentalStoriesViewerProps {
  visible: boolean;
  /** Changes every time the viewer is opened, resetting position/pause state. */
  openKey: number;
  tray: readonly InstagramStoriesTrayItem[];
  accountId: string | null;
  seen: StoriesSeenMap;
  selfPk?: string | null;
  initialPosition?: StoryPosition | null;
  onClose: () => void;
  onSeen: (itemIds: string[]) => void;
}

export function ExperimentalStoriesViewer({
  visible,
  openKey,
  tray,
  accountId,
  seen,
  selfPk,
  initialPosition,
  onClose,
  onSeen,
}: ExperimentalStoriesViewerProps) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { t } = useI18n();
  const [position, setPosition] = useState<StoryPosition>({
    userIndex: initialPosition?.userIndex ?? 0,
    itemIndex: initialPosition?.itemIndex ?? 0,
  });
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );
  const [holding, setHolding] = useState(false);
  const [swiping, setSwiping] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [loadedImageKey, setLoadedImageKey] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<StoryMediaError | null>(null);
  const progress = useSharedValue(0);
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const progressRowWidth = useSharedValue(0);
  const progressItemCount = useSharedValue(1);
  const viewedRef = useRef<Set<string>>(new Set());
  const swipeAtRef = useRef(0);
  const pressStartRef = useRef(0);
  const imageElapsedRef = useRef(0);
  const imageStartedAtRef = useRef<number | null>(null);
  const autoDoneKeyRef = useRef("");
  const closeRef = useRef(onClose);
  const resolvedScheme = useResolvedScheme();
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  closeRef.current = onClose;
  const windowWidthRef = useRef(windowWidth);
  windowWidthRef.current = windowWidth;
  const dragAxisRef = useRef<"horizontal" | "vertical" | null>(null);
  const canGoPreviousRef = useRef(false);
  const performSwipeRef = useRef<(direction: "next" | "previous") => void>(
    () => {},
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  const currentUser = tray[position.userIndex] ?? null;
  const items = currentUser?.items ?? [];
  const safeItemIndex =
    items.length > 0
      ? Math.min(Math.max(0, position.itemIndex), items.length - 1)
      : 0;
  const currentItem = items[safeItemIndex] ?? null;
  const itemKey =
    visible && currentUser && currentItem
      ? `${position.userIndex}:${currentItem.id}`
      : "";
  const itemKeyRef = useRef(itemKey);
  itemKeyRef.current = itemKey;
  const imageReady = Boolean(itemKey) && loadedImageKey === itemKey;

  useEffect(() => {
    progressItemCount.value = Math.max(1, items.length);
  }, [items.length, progressItemCount]);

  // Reset the viewer each time it opens, at the parent-computed start item.
  useEffect(() => {
    if (!visible) return;
    const safeUserIndex =
      tray.length > 0
        ? Math.min(
            Math.max(0, initialPosition?.userIndex ?? 0),
            tray.length - 1,
          )
        : 0;
    const startUser = tray[safeUserIndex];
    const startItems = startUser?.items ?? [];
    const safeItem =
      startItems.length > 0
        ? Math.min(
            Math.max(0, initialPosition?.itemIndex ?? 0),
            startItems.length - 1,
          )
        : 0;
    cancelAnimation(progress);
    progress.value = 0;
    dragX.value = 0;
    dragY.value = 0;
    dragAxisRef.current = null;
    viewedRef.current = new Set();
    imageElapsedRef.current = 0;
    imageStartedAtRef.current = null;
    autoDoneKeyRef.current = "";
    setPosition({ userIndex: safeUserIndex, itemIndex: safeItem });
    setHolding(false);
    setSwiping(false);
    setUserPaused(false);
    setMuted(true);
    setMediaError(null);
    setLoadedImageKey(null);
    // Only react to a fresh open, not to seen/tray refreshes while open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, openKey]);

  // Reset per-item transient state and progress when stepping.
  useEffect(() => {
    if (!visible || !itemKey) return;
    cancelAnimation(progress);
    progress.value = 0;
    dragX.value = 0;
    imageElapsedRef.current = 0;
    imageStartedAtRef.current = null;
    autoDoneKeyRef.current = "";
    setLoadedImageKey(null);
    setMediaError(null);
    setUserPaused(false);
    setHolding(false);
    setSwiping(false);
  }, [itemKey, visible, progress, dragX]);

  useEffect(() => {
    if (visible && (!currentUser || !currentItem)) onClose();
  }, [currentItem, currentUser, onClose, visible]);

  // Report each displayed item as locally seen once per opening.
  useEffect(() => {
    if (!visible || !currentItem || !accountId || !itemKey) return;
    if (viewedRef.current.has(itemKey)) return;
    viewedRef.current.add(itemKey);
    onSeen([currentItem.id]);
  }, [accountId, currentItem, itemKey, onSeen, visible]);

  const handleNext = useCallback(() => {
    if (!currentUser || !currentItem) return;
    const step = storyNextPosition(tray, {
      userIndex: position.userIndex,
      itemIndex: safeItemIndex,
    });
    if (step.done) {
      onClose();
      return;
    }
    setPosition(step.position);
  }, [currentItem, currentUser, onClose, position.userIndex, safeItemIndex, tray]);

  const handlePrevious = useCallback(() => {
    if (!currentUser || !currentItem) return;
    const next = storyPreviousPosition(tray, {
      userIndex: position.userIndex,
      itemIndex: safeItemIndex,
    });
    if (
      next.userIndex === position.userIndex &&
      next.itemIndex === safeItemIndex
    ) {
      return;
    }
    setPosition(next);
  }, [currentItem, currentUser, position.userIndex, safeItemIndex, tray]);

  const previousPosition = useMemo(
    () =>
      currentUser && currentItem
        ? storyPreviousPosition(tray, {
            userIndex: position.userIndex,
            itemIndex: safeItemIndex,
          })
        : null,
    [
      currentItem,
      currentUser,
      position.userIndex,
      safeItemIndex,
      tray,
    ],
  );
  const canGoPrevious = Boolean(
    previousPosition &&
      (previousPosition.userIndex !== position.userIndex ||
        previousPosition.itemIndex !== safeItemIndex),
  );
  canGoPreviousRef.current = canGoPrevious;
  performSwipeRef.current = (direction) => {
    setSwiping(false);
    if (direction === "next") {
      handleNext();
      return;
    }
    if (canGoPrevious) handlePrevious();
  };

  const finishRef = useRef(handleNext);
  finishRef.current = handleNext;
  /**
   * Auto-advance (image timer, video end, error skip) is tied to the item key
   * that scheduled it so a tap in the same frame can never advance twice.
   */
  const completeItem = useCallback((key: string) => {
    if (!key || itemKeyRef.current !== key) return;
    if (autoDoneKeyRef.current === key) return;
    autoDoneKeyRef.current = key;
    finishRef.current();
  }, []);

  const paused =
    holding || swiping || userPaused || !appActive || mediaError !== null;
  const itemDuration = storyItemDurationMs(currentItem);
  const isImageItem = currentItem?.media_type === "image";

  // No video player in this build: show an honest message and move on.
  useEffect(() => {
    if (!visible || !currentItem || currentItem.media_type !== "video") return;
    if (!videoModule) setMediaError("noPlayer");
  }, [currentItem, visible]);

  // Image auto-advance: 5 s from image load, paused/resumed by accumulating
  // elapsed time in JS refs (the animated progress lives on the UI thread).
  useEffect(() => {
    if (!visible || !itemKey || !currentUser || !currentItem) return;
    if (!isImageItem) {
      cancelAnimation(progress);
      return;
    }
    if (!imageReady || paused) {
      cancelAnimation(progress);
      return;
    }
    if (imageStartedAtRef.current === null) {
      imageStartedAtRef.current = Date.now();
    }
    const elapsed =
      imageElapsedRef.current +
      Math.max(0, Date.now() - imageStartedAtRef.current);
    const remaining = storyRemainingMs(elapsed, itemDuration);
    if (remaining <= 0) {
      completeItem(itemKey);
      return;
    }
    // Sync the bar to the JS-side elapsed clock before resuming the tween.
    progress.value = storyProgress(elapsed, itemDuration);
    progress.value = withTiming(
      1,
      { duration: Math.round(remaining), easing: motion.easing.linear },
      (finished) => {
        if (finished) runOnJS(completeItem)(itemKey);
      },
    );
    return () => {
      if (imageStartedAtRef.current !== null) {
        imageElapsedRef.current += Math.max(
          0,
          Date.now() - imageStartedAtRef.current,
        );
        imageStartedAtRef.current = null;
      }
      cancelAnimation(progress);
    };
  }, [
    completeItem,
    currentItem,
    currentUser,
    imageReady,
    isImageItem,
    itemDuration,
    itemKey,
    paused,
    progress,
    visible,
  ]);

  // Errors stay visible briefly, then skip to the next item (or close).
  useEffect(() => {
    if (!visible || !mediaError || !itemKey) return;
    const scheduledKey = itemKey;
    const timer = setTimeout(() => {
      completeItem(scheduledKey);
    }, 2000);
    return () => clearTimeout(timer);
  }, [completeItem, itemKey, mediaError, visible]);

  const activeImageUrl =
    currentItem?.media_type === "image" ? currentItem.url : null;
  const cachedImage = useFeedMediaUri(activeImageUrl, "photo", {
    autoCache: true,
  });
  const imageUri = activeImageUrl ? (cachedImage ?? activeImageUrl) : null;

  const activeVideoUrl =
    currentItem?.media_type === "video" ? currentItem.url : null;
  const [cachedVideoFor, setCachedVideoFor] = useState<{
    key: string;
    url: string;
    local: string;
  } | null>(null);
  useEffect(() => {
    if (!visible || !itemKey || !activeVideoUrl) return;
    let cancelled = false;
    void getCachedFeedMedia(activeVideoUrl, "video")
      .then((local) => {
        if (cancelled || !local) return;
        setCachedVideoFor({
          key: itemKey,
          url: activeVideoUrl,
          local,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeVideoUrl, itemKey, visible]);
  const videoUri = activeVideoUrl
    ? cachedVideoFor?.key === itemKey && cachedVideoFor.url === activeVideoUrl
      ? cachedVideoFor.local
      : activeVideoUrl
    : null;

  // Warm the next item's image/poster and cache the next video in the
  // background, respecting the feed's download policy.
  const nextStep = useMemo(
    () =>
      currentUser && currentItem
        ? storyNextPosition(tray, {
            userIndex: position.userIndex,
            itemIndex: safeItemIndex,
          })
        : ({ done: true } as const),
    [currentItem, currentUser, position.userIndex, safeItemIndex, tray],
  );
  const nextItem =
    !nextStep.done && tray[nextStep.position.userIndex]?.items[
      nextStep.position.itemIndex
    ]
      ? tray[nextStep.position.userIndex]!.items[nextStep.position.itemIndex]!
      : null;
  const nextPosterUrl = nextItem
    ? nextItem.media_type === "image"
      ? nextItem.url
      : nextItem.thumbnail_url
    : null;
  const nextVideoUrl =
    nextItem?.media_type === "video" ? nextItem.url : null;
  const nextAvatarUrl = storyAvatarUrl(
    !nextStep.done ? tray[nextStep.position.userIndex]?.user.avatar_url : null,
  );
  useEffect(() => {
    if (!visible) return;
    if (nextPosterUrl) void Image.prefetch(nextPosterUrl).catch(() => {});
    if (nextAvatarUrl) void Image.prefetch(nextAvatarUrl).catch(() => {});
    if (nextVideoUrl) {
      void ensureCachedFeedMedia(nextVideoUrl, "video").catch(() => {});
    }
  }, [nextItem?.id, nextPosterUrl, nextAvatarUrl, nextVideoUrl, visible]);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) => {
        const absX = Math.abs(gesture.dx);
        const absY = Math.abs(gesture.dy);
        if (absX > 12 && absX > absY * 1.2) return true;
        return gesture.dy > 12 && absY > absX * 1.2;
      },
      onMoveShouldSetPanResponderCapture: (_, gesture) => {
        const absX = Math.abs(gesture.dx);
        const absY = Math.abs(gesture.dy);
        if (absX > 12 && absX > absY * 1.2) return true;
        return gesture.dy > 12 && absY > absX * 1.2;
      },
      onPanResponderGrant: () => {
        dragAxisRef.current = null;
        setHolding(false);
        setSwiping(true);
      },
      onPanResponderMove: (_, gesture) => {
        let axis = dragAxisRef.current;
        if (axis === null) {
          const absX = Math.abs(gesture.dx);
          const absY = Math.abs(gesture.dy);
          if (absX === 0 && absY === 0) return;
          axis = absX >= absY ? "horizontal" : "vertical";
          dragAxisRef.current = axis;
        }
        if (axis === "horizontal") {
          const hasTarget = gesture.dx > 0 ? canGoPreviousRef.current : true;
          dragX.value = storySwipeDragOffset(gesture.dx, hasTarget);
          dragY.value = 0;
          return;
        }
        dragX.value = 0;
        if (gesture.dy > 0) dragY.value = gesture.dy;
      },
      onPanResponderRelease: (_, gesture) => {
        setHolding(false);
        const axis = dragAxisRef.current;
        dragAxisRef.current = null;
        const vertical =
          Math.abs(gesture.dy) > Math.abs(gesture.dx) &&
          storySwipeShouldClose(gesture.dy, gesture.vy);
        if (vertical) {
          swipeAtRef.current = Date.now();
          dragX.value = 0;
          if (reducedMotionRef.current) {
            setSwiping(false);
            dragY.value = 0;
            closeRef.current();
            return;
          }
          dragY.value = withTiming(
            700,
            {
              duration: m3Durations.short3,
              easing: motion.easing.emphasizedAccelerate,
            },
            (finished) => {
              if (finished) runOnJS(closeRef.current)();
            },
          );
          return;
        }
        const direction =
          axis === "vertical"
            ? ("none" as const)
            : storySwipeNavigation(
                gesture.dx,
                gesture.dy,
                gesture.vx * 1000,
                gesture.vy * 1000,
              );
        if (
          direction !== "none" &&
          (direction === "next" || canGoPreviousRef.current)
        ) {
          swipeAtRef.current = Date.now();
          dragY.value = 0;
          if (reducedMotionRef.current) {
            dragX.value = 0;
            performSwipeRef.current(direction);
            return;
          }
          const target =
            direction === "next"
              ? -windowWidthRef.current
              : windowWidthRef.current;
          dragX.value = withTiming(
            target,
            {
              duration: m3Durations.short3,
              easing: motion.easing.emphasizedAccelerate,
            },
            (finished) => {
              if (finished) runOnJS(performSwipeRef.current)(direction);
            },
          );
          return;
        }
        if (reducedMotionRef.current) {
          dragX.value = 0;
          dragY.value = 0;
          setSwiping(false);
          return;
        }
        setSwiping(false);
        dragX.value = withTiming(0, {
          duration: m3Durations.medium1,
          easing: motion.easing.emphasized,
        });
        dragY.value = withTiming(0, {
          duration: m3Durations.medium1,
          easing: motion.easing.emphasized,
        });
      },
      onPanResponderTerminate: () => {
        setHolding(false);
        setSwiping(false);
        dragAxisRef.current = null;
        if (reducedMotionRef.current) {
          dragX.value = 0;
          dragY.value = 0;
          return;
        }
        dragX.value = withTiming(0, {
          duration: m3Durations.medium1,
          easing: motion.easing.emphasized,
        });
        dragY.value = withTiming(0, {
          duration: m3Durations.medium1,
          easing: motion.easing.emphasized,
        });
      },
    }),
  ).current;

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { translateY: dragY.value }],
    opacity: 1 - Math.min(0.45, Math.max(0, dragY.value) / 700),
  }));
  const progressStyle = useAnimatedStyle(() => {
    const count = Math.max(1, progressItemCount.value);
    const barWidth = Math.max(
      0,
      (progressRowWidth.value - 4 * (count - 1)) / count,
    );
    return {
      width: barWidth * Math.min(1, Math.max(0, progress.value)),
    };
  });

  const handleTap = useCallback(
    (event: GestureResponderEvent) => {
      setHolding(false);
      if (Date.now() - swipeAtRef.current < 350) return;
      // A long hold pauses playback; releasing it must not also navigate.
      if (
        pressStartRef.current > 0 &&
        Date.now() - pressStartRef.current > 280
      ) {
        pressStartRef.current = 0;
        return;
      }
      pressStartRef.current = 0;
      const x =
        typeof event.nativeEvent.locationX === "number"
          ? event.nativeEvent.locationX
          : 0;
      const action = storyTapAction(x, windowWidth);
      if (action === "previous") {
        const prev = storyPreviousPosition(tray, {
          userIndex: position.userIndex,
          itemIndex: safeItemIndex,
        });
        if (
          prev.userIndex === position.userIndex &&
          prev.itemIndex === safeItemIndex
        ) {
          return;
        }
        tapLight();
        handlePrevious();
      } else if (action === "next") {
        tapLight();
        handleNext();
      } else {
        tapLight();
        setUserPaused((value) => !value);
      }
    },
    [
      handleNext,
      handlePrevious,
      position,
      safeItemIndex,
      tray,
      windowWidth,
    ],
  );

  const openInInstagram = useCallback(() => {
    if (!currentUser || !currentItem) return;
    void Linking.openURL(
      storyOpenUrl(currentUser.user, currentItem),
    ).catch(() => {});
  }, [currentItem, currentUser]);

  const isSelf = Boolean(
    selfPk && currentUser?.user.pk && currentUser.user.pk === selfPk,
  );
  const username = currentUser?.user.username ?? "";
  const fullName = currentUser?.user.full_name ?? "";
  const showFullName =
    fullName.trim().length > 0 &&
    fullName.trim().toLowerCase() !== username.trim().toLowerCase();
  const relative = storyRelativeTime(
    currentItem?.taken_at ?? currentUser?.latest_taken_at ?? null,
  );
  const userSeen = currentUser && accountId
    ? isStoryUserSeen(currentUser, accountId, seen, Date.now())
    : false;
  const headerMeta = [showFullName ? fullName : "", relative]
    .filter((part) => part !== "")
    .join(" · ");
  const mediaLabel = currentItem
    ? t("experimental.stories.storyLabel", {
        index: safeItemIndex + 1,
        count: Math.max(1, items.length),
        username: username || "instagram",
      })
    : t("experimental.stories.title");
  const errorText =
    mediaError === "image"
      ? t("experimental.stories.imageFailed")
      : mediaError === "noPlayer"
        ? t("experimental.stories.noVideoPlayer")
        : mediaError === "video"
          ? t("experimental.stories.playbackFailed")
          : "";

  const avatarUrl = storyAvatarUrl(currentUser?.user.avatar_url);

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
        <StatusBar style={resolvedScheme === "light" ? "dark" : "light"} />
      ) : null}
      {visible && currentUser && currentItem ? (
        <View style={styles.root}>
          <Animated.View
            style={[styles.sheet, dragStyle]}
            {...panResponder.panHandlers}
          >
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel={mediaLabel}
              onPress={handleTap}
              onPressIn={() => {
                pressStartRef.current = Date.now();
                setHolding(true);
              }}
              onPressOut={() => setHolding(false)}
            >
            {currentItem.media_type === "image" && imageUri ? (
              <>
                <Image
                  source={{ uri: imageUri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="contain"
                  transition={120}
                  onLoad={() => setLoadedImageKey(itemKey)}
                  onError={() => setMediaError("image")}
                  accessibilityIgnoresInvertColors
                  accessibilityLabel={mediaLabel}
                />
                {!imageReady && !mediaError ? (
                  <View style={styles.center} pointerEvents="none">
                    <ActivityIndicator size="large" color={STORY_INK} />
                  </View>
                ) : null}
              </>
            ) : currentItem.media_type === "video" &&
              videoModule &&
              videoUri ? (
              <StoryVideo
                key={itemKey}
                video={videoModule}
                uri={videoUri}
                posterUri={currentItem.thumbnail_url}
                label={mediaLabel}
                playbackId={`story:${currentUser.user.pk || currentUser.user.username}:${currentItem.id}`}
                active={visible}
                appActive={appActive}
                paused={holding || swiping || userPaused || mediaError !== null}
                muted={muted}
                progress={progress}
                onEnded={() => completeItem(itemKey)}
                onError={() => setMediaError("video")}
              />
            ) : (
              <View style={styles.center} pointerEvents="none">
                {currentItem.media_type === "video" && !videoModule ? (
                  <AppText variant="meta" color={STORY_INK}>
                    {t("experimental.stories.noVideoPlayer")}
                  </AppText>
                ) : null}
              </View>
            )}
          </Pressable>

          <View
            pointerEvents="none"
            style={[styles.topScrim, { height: insets.top + 138 }]}
          />
          <View
            pointerEvents="box-none"
            style={[styles.header, { paddingTop: insets.top + 8 }]}
          >
            <View
              style={styles.progressRow}
              pointerEvents="none"
              onLayout={(event) => {
                progressRowWidth.value = Math.max(
                  0,
                  event.nativeEvent.layout.width,
                );
              }}
            >
              {items.map((item, index) => {
                const isPast = index < safeItemIndex;
                const isCurrent = index === safeItemIndex;
                return (
                  <View key={item.id} style={styles.progressTrack}>
                    {isPast ? (
                      <View style={styles.progressFillFull} />
                    ) : isCurrent ? (
                      <Animated.View
                        style={[styles.progressFill, progressStyle]}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
            <View style={styles.headerRow} pointerEvents="box-none">
              <View
                pointerEvents="none"
                style={[
                  styles.headerRing,
                  { borderColor: userSeen ? colors.outlineVariant : colors.primary },
                ]}
              >
                <InitialsAvatar
                  title={
                    (isSelf ? t("experimental.stories.yourStory") : "") ||
                    fullName ||
                    username ||
                    "?"
                  }
                  colorKey={username || currentUser.user.pk || "instagram"}
                  size={30}
                  uri={avatarUrl}
                  priority="normal"
                  transition={160}
                />
              </View>
              <View style={styles.headerCopy} pointerEvents="none">
                <AppText
                  variant="body"
                  color={STORY_INK}
                  numberOfLines={1}
                  style={[styles.headerName, STORY_TEXT_SHADOW]}
                >
                  {isSelf ? t("experimental.stories.yourStory") : username}
                </AppText>
                {headerMeta ? (
                  <AppText
                    variant="micro"
                    color={STORY_INK_SOFT}
                    numberOfLines={1}
                    style={STORY_TEXT_SHADOW}
                  >
                    {headerMeta}
                  </AppText>
                ) : null}
              </View>
              <View style={styles.headerActions}>
                {currentItem.media_type === "video" ? (
                  <StoryChromeButton
                    icon={muted ? "volumeOff" : "volume"}
                    label={t(
                      muted
                        ? "experimental.stories.unmute"
                        : "experimental.stories.mute",
                    )}
                    onPress={() => setMuted((value) => !value)}
                  />
                ) : null}
                <StoryChromeButton
                  icon="link"
                  label={t("experimental.stories.openInInstagram")}
                  onPress={openInInstagram}
                />
                <StoryChromeButton
                  icon="close"
                  label={t("experimental.stories.close")}
                  onPress={onClose}
                />
              </View>
            </View>
          </View>

          {userPaused && !mediaError ? (
            <View style={styles.center} pointerEvents="none">
              <View style={styles.pauseBadge}>
                <Icon name="play" size={30} color={STORY_INK} />
              </View>
            </View>
          ) : null}

          {mediaError ? (
            <View style={styles.errorBanner} pointerEvents="none">
              <AppText variant="meta" color={STORY_INK}>
                {errorText}
              </AppText>
            </View>
          ) : null}
          </Animated.View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = createStyles(() => ({
  root: {
    flex: 1,
    backgroundColor: STORY_BG,
  },
  sheet: {
    flex: 1,
  },
  center: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  topScrim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: withAlpha(m3Media.scrim, 0.34),
  },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 10,
    gap: 8,
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  progressTrack: {
    flex: 1,
    height: 3,
    borderRadius: radius.extraSmall,
    backgroundColor: STORY_TRACK,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: STORY_INK,
    borderRadius: radius.extraSmall,
  },
  progressFillFull: {
    width: "100%",
    height: "100%",
    backgroundColor: STORY_INK,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerRing: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(m3Media.scrim, 0.35),
  },
  headerCopy: { flex: 1, minWidth: 0 },
  headerName: { fontFamily: fonts.uiSemibold },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  chromeButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.65 },
  pauseBadge: {
    width: 64,
    height: 64,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(m3Media.scrim, 0.45),
  },
  errorBanner: {
    position: "absolute",
    left: 24,
    right: 24,
    bottom: 96,
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.medium,
    backgroundColor: withAlpha(m3Media.scrim, 0.6),
  },
}));
