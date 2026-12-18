/**
 * Full-screen video playback built on `expo-video`.
 *
 * The photo viewer's modal owns the dark backdrop, chrome and swipe-down
 * dismiss; this component is the video that lives inside it. It autoplays with
 * sound, draws ppipac's own controls (play/pause, scrub bar, elapsed/total,
 * mute), fits the clip without cropping, loops short clips, and reuses the
 * same swipe-down threshold and close guards as the photo viewer.
 *
 * `expo-video` is a native module: an APK built before it was added has no
 * `ExpoVideo` and `require("expo-video")` throws at import time. The module is
 * loaded defensively so that build keeps working through the system-player
 * fallback in `media-view.tsx`, and this component simply renders nothing
 * playable.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Image } from "expo-image";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  runOnJS,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useEvent, useEventListener } from "expo";
import { useIsFocused } from "expo-router";

import { afterGesture } from "@/lib/close-guard";
import { motion } from "@/lib/motion";
import { colors, fonts } from "@/lib/theme";
import {
  viewerSwipeDirection,
  viewerSwipeOffset,
  type ViewerDirection,
} from "@/lib/media-viewer-queue";
import {
  clampPlaybackTime,
  createPlaybackArbiter,
  formatPlaybackClock,
  playbackProgress,
  playbackToggle,
  scrubTimeAt,
  shouldLoopClip,
} from "@/lib/video-playback";
import { dismissProgressFor, shouldDismissPhoto } from "@/lib/swipe-dismiss";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";

type VideoModule = typeof import("expo-video");

function loadVideoModule(): VideoModule | null {
  try {
    return require("expo-video") as VideoModule;
  } catch {
    return null;
  }
}

const videoModule = loadVideoModule();

/** `false` on a build without the native module: keep the system player. */
export const inlineVideoAvailable = videoModule !== null;

/** Shared across the app, so only one clip plays at a time. */
const playback = createPlaybackArbiter();

/** Keyboard/accessibility seek step on the scrub bar. */
const ACCESSIBILITY_SEEK_SECONDS = 5;

export interface FullscreenVideoProps {
  /** Stable key for playback arbitration (the message id). */
  id: string;
  /** A local file URI or blob URL: the bytes are already downloaded. */
  uri: string;
  /** The poster frame drawn until the first video frame is ready. */
  poster?: { uri: string; headers?: Record<string, string> } | null;
  /** Player label for screen readers. */
  label: string;
  /** The viewer is open; false pauses immediately while the close fade runs. */
  active: boolean;
  /** Whether the viewer's chrome (title, close, actions) is shown. */
  chromeVisible: boolean;
  /** A tap on the video toggles the viewer's chrome. */
  onToggleChrome: () => void;
  /** Fires when playback starts or stops, so the parent can keep paused chrome up. */
  onPlayingChange?: (playing: boolean) => void;
  /** Close the viewer (Android back, close button, or a finished swipe). */
  onDismiss: () => void;
  /** Viewer frame offset in px while a swipe-down dismiss runs (0 at rest). */
  dismissOffset?: SharedValue<number>;
  /** 0..1 backdrop fade progress during a swipe-down dismiss. */
  dismissProgress?: SharedValue<number>;
  /** Space kept clear at the bottom for the viewer's action bar. */
  controlsBottom?: number;
  /** Hand the file to the system player instead. */
  onOpenExternal?: () => void;
  /** Horizontal pager offset shared with the photo viewer. */
  swipeOffset?: SharedValue<number>;
  /** Whether horizontal swiping is possible at all (queue registered). */
  swipeEnabled?: boolean;
  swipeHasPrevious?: boolean;
  swipeHasNext?: boolean;
  /** Fires on JS after a horizontal swipe commits; the viewer changes item. */
  onSwipe?: (direction: ViewerDirection) => void;
}

export function FullscreenVideo(props: FullscreenVideoProps) {
  if (!videoModule) {
    return (
      <View style={styles.fallback}>
        <Icon name="video" size={24} color={colors.text} />
        <AppText variant="body" color={colors.text}>
          This build has no video player.
        </AppText>
        {props.onOpenExternal ? (
          <TextButton color={colors.text} onPress={props.onOpenExternal}>
            Open in player
          </TextButton>
        ) : null}
      </View>
    );
  }
  return <FullscreenVideoBody module={videoModule} {...props} />;
}

function FullscreenVideoBody({
  module,
  id,
  uri,
  poster,
  label,
  active,
  chromeVisible,
  onToggleChrome,
  onPlayingChange,
  onDismiss,
  dismissOffset,
  dismissProgress,
  controlsBottom = 0,
  onOpenExternal,
  swipeOffset,
  swipeEnabled = false,
  swipeHasPrevious = false,
  swipeHasNext = false,
  onSwipe,
}: FullscreenVideoProps & { module: VideoModule }) {
  const player = module.useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.muted = false;
    instance.timeUpdateEventInterval = 0.25;
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const { status, error } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const { muted } = useEvent(player, "mutedChange", {
    muted: player.muted,
  });

  const [firstFrame, setFirstFrame] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [scrubSeconds, setScrubSeconds] = useState<number | null>(null);
  const scrubbingRef = useRef(false);

  // Pause when the viewer closes, the screen loses focus, or the app goes to
  // the background. Resuming is always an explicit tap; closing never resumes
  // the inline preview either.
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);
  const enabled = active && isFocused && appActive;

  // Register with the single-player arbiter and give the slot back on unmount.
  useEffect(() => {
    playback.register(id, () => player.pause());
    return () => {
      player.pause();
      playback.unregister(id);
    };
  }, [id, player]);

  useEffect(() => {
    if (enabled) return;
    player.pause();
    playback.requestPause(id);
  }, [enabled, id, player]);

  // Autoplay once when the viewer opens (with sound). The arbiter claims the
  // slot first so nothing else can talk over it.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!enabled || autoStarted.current) return;
    autoStarted.current = true;
    playback.requestPlay(id);
    player.play();
  }, [enabled, id, player]);

  // Native side can start or stop the clip without going through a button;
  // keep the arbiter in step so only one clip ever plays.
  useEventListener(player, "playingChange", ({ isPlaying: nowPlaying }) => {
    if (nowPlaying) playback.requestPlay(id);
    else playback.requestPause(id);
  });

  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;
  useEffect(() => {
    onPlayingChangeRef.current?.(isPlaying);
  }, [isPlaying]);

  // Loop short clips once the clock is known; long clips stop at the end.
  useEventListener(player, "sourceLoad", ({ duration: loaded }) => {
    if (!Number.isFinite(loaded) || loaded <= 0) return;
    setDuration(loaded);
    player.loop = shouldLoopClip(loaded);
  });

  useEffect(() => {
    if (status !== "readyToPlay") return;
    const loaded = player.duration;
    if (!Number.isFinite(loaded) || loaded <= 0 || loaded === duration) return;
    setDuration(loaded);
    player.loop = shouldLoopClip(loaded);
  }, [duration, player, status]);

  useEventListener(player, "timeUpdate", ({ currentTime: next }) => {
    if (scrubbingRef.current) return;
    setCurrentTime(clampPlaybackTime(next, player.duration || duration));
  });

  function togglePlayback() {
    if (status === "error") return;
    if (playbackToggle(isPlaying) === "pause") {
      player.pause();
      playback.requestPause(id);
      return;
    }
    // A finished clip restarts from the top instead of ignoring the tap.
    if (duration > 0 && currentTime >= duration - 0.1) {
      player.currentTime = 0;
      setCurrentTime(0);
    }
    playback.requestPlay(id);
    player.play();
  }

  function toggleMute() {
    player.muted = !muted;
  }

  function beginScrub() {
    scrubbingRef.current = true;
  }

  function seekTo(seconds: number) {
    const next = clampPlaybackTime(seconds, duration);
    scrubbingRef.current = false;
    setScrubSeconds(null);
    setCurrentTime(next);
    player.currentTime = next;
  }

  /*
   * Swipe-down-to-dismiss uses the photo viewer's own threshold/backdrop math
   * (`lib/swipe-dismiss.ts`) and writes the same shared values the parent's
   * backdrop, frame and chrome animations follow. All worklet constants stay
   * literals so nothing module-scoped is captured on the UI runtime.
   */
  const reduced = useReducedMotion();
  const reducedSV = useSharedValue(reduced);
  useEffect(() => {
    reducedSV.value = reduced;
  }, [reduced, reducedSV]);

  const fallbackOffset = useSharedValue(0);
  const fallbackProgress = useSharedValue(0);
  const offsetSV = dismissOffset ?? fallbackOffset;
  const progressSV = dismissProgress ?? fallbackProgress;
  const fallbackSwipe = useSharedValue(0);
  const swipeXSV = swipeOffset ?? fallbackSwipe;
  const swipeEnabledSV = useSharedValue(swipeEnabled);
  const swipePrevSV = useSharedValue(swipeHasPrevious);
  const swipeNextSV = useSharedValue(swipeHasNext);
  const dragAxis = useSharedValue(0);
  const lastDismiss = useSharedValue(0);
  const dismissing = useSharedValue(false);
  const widthSV = useSharedValue(0);
  const heightSV = useSharedValue(0);

  useEffect(() => {
    swipeEnabledSV.value = swipeEnabled;
    swipePrevSV.value = swipeHasPrevious;
    swipeNextSV.value = swipeHasNext;
  }, [
    swipeEnabled,
    swipeHasPrevious,
    swipeHasNext,
    swipeEnabledSV,
    swipePrevSV,
    swipeNextSV,
  ]);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const onToggleChromeRef = useRef(onToggleChrome);
  const onDismissRef = useRef(onDismiss);
  const onSwipeRef = useRef(onSwipe);
  const onPauseForDismissRef = useRef<() => void>(() => {});
  onToggleChromeRef.current = onToggleChrome;
  onDismissRef.current = onDismiss;
  onSwipeRef.current = onSwipe;
  onPauseForDismissRef.current = () => {
    player.pause();
    playback.requestPause(id);
  };

  const notifyToggleChrome = useCallback(() => {
    afterGesture(() => {
      if (aliveRef.current) onToggleChromeRef.current?.();
    });
  }, []);

  const notifyDismiss = useCallback(() => {
    afterGesture(() => {
      if (aliveRef.current) onDismissRef.current?.();
    });
  }, []);

  const notifySwipe = useCallback((direction: ViewerDirection) => {
    afterGesture(() => {
      if (aliveRef.current) onSwipeRef.current?.(direction);
    });
  }, []);

  const pauseForDismiss = useCallback(() => {
    onPauseForDismissRef.current?.();
  }, []);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      widthSV.value = width;
      heightSV.value = height;
    },
    [heightSV, widthSV],
  );

  useResetOpenState(dismissing, lastDismiss, offsetSV, progressSV, active);

  const gesture = useMemo(() => {
    const tap = Gesture.Tap().onEnd((_event, success) => {
      "worklet";
      if (!success) return;
      runOnJS(notifyToggleChrome)();
    });

    const drag = Gesture.Pan()
      .maxPointers(1)
      .minDistance(8)
      .onStart(() => {
        "worklet";
        if (dismissing.value) return;
        lastDismiss.value = 0;
        dragAxis.value = 0;
      })
      .onUpdate((event) => {
        "worklet";
        if (dismissing.value) return;
        const dx = event.translationX;
        const dy = event.translationY;
        if (dragAxis.value === 0) {
          const ax = Math.abs(dx);
          const ay = Math.abs(dy);
          if (ax >= 8 || ay >= 8) dragAxis.value = ax > ay ? 1 : 2;
        }
        if (dragAxis.value === 1) {
          const hasTarget =
            dx < 0 ? swipeNextSV.value : dx > 0 ? swipePrevSV.value : false;
          swipeXSV.value =
            swipeEnabledSV.value && !reducedSV.value
              ? viewerSwipeOffset(dx, hasTarget, widthSV.value)
              : 0;
          lastDismiss.value = 0;
          return;
        }
        let offset = dy > 0 ? dy : 0;
        // A mostly horizontal drag is not a dismiss.
        if (Math.abs(dx) > Math.abs(dy)) offset = 0;
        lastDismiss.value = offset;
        if (reducedSV.value) return;
        offsetSV.value = offset;
        progressSV.value = dismissProgressFor(offset);
      })
      .onEnd((event) => {
        "worklet";
        if (dismissing.value) return;
        if (dragAxis.value === 1) {
          lastDismiss.value = 0;
          const direction = viewerSwipeDirection(
            event.translationX,
            event.velocityX,
          );
          const hasTarget =
            direction === "next"
              ? swipeNextSV.value
              : direction === "previous"
                ? swipePrevSV.value
                : false;
          if (direction && hasTarget && swipeEnabledSV.value) {
            if (reducedSV.value) {
              swipeXSV.value = 0;
              runOnJS(notifySwipe)(direction);
              return;
            }
            const width = widthSV.value;
            const exitX = direction === "next" ? -width : width;
            swipeXSV.value = withTiming(
              exitX,
              { duration: 250, easing: motion.easing.out },
              (finished) => {
                "worklet";
                if (finished) runOnJS(notifySwipe)(direction);
              },
            );
            return;
          }
          if (swipeXSV.value !== 0) {
            swipeXSV.value = reducedSV.value
              ? 0
              : withTiming(0, { duration: 180, easing: motion.easing.out });
          }
          return;
        }
        const offset = lastDismiss.value;
        const dismiss = shouldDismissPhoto(offset, event.velocityY);
        lastDismiss.value = 0;
        if (reducedSV.value) {
          // Reduced motion: no follow, no fly-out; dismiss in place.
          if (dismiss) {
            runOnJS(pauseForDismiss)();
            runOnJS(notifyDismiss)();
          }
          return;
        }
        if (dismiss) {
          dismissing.value = true;
          runOnJS(pauseForDismiss)();
          const height = heightSV.value;
          // Far enough that even the smaller frame is fully off screen.
          const exit = height > 0 ? height * 2.5 : 900;
          offsetSV.value = withTiming(exit, { duration: 200 }, (finished) => {
            "worklet";
            if (finished) runOnJS(notifyDismiss)();
          });
          progressSV.value = withTiming(1, { duration: 200 });
          return;
        }
        if (offset > 0) {
          offsetSV.value = withSpring(0, {
            damping: 22,
            stiffness: 300,
            mass: 0.8,
          });
          progressSV.value = withTiming(0, { duration: 160 });
        }
      })
      .onFinalize((_event, success) => {
        "worklet";
        // A cancelled pan never reached onEnd: put the viewer back at rest.
        lastDismiss.value = 0;
        dragAxis.value = 0;
        const swipeAtRest = swipeXSV.value === 0;
        if (!success && !swipeAtRest && !reducedSV.value) {
          swipeXSV.value = withTiming(0, {
            duration: 180,
            easing: motion.easing.out,
          });
        } else if (!success && !swipeAtRest) {
          swipeXSV.value = 0;
        }
        if (success || dismissing.value || reducedSV.value) return;
        if (offsetSV.value !== 0) {
          offsetSV.value = withSpring(0, {
            damping: 22,
            stiffness: 300,
            mass: 0.8,
          });
          progressSV.value = withTiming(0, { duration: 160 });
        }
      });

    return Gesture.Simultaneous(drag, tap);
  }, [
    dismissing,
    lastDismiss,
    dragAxis,
    heightSV,
    widthSV,
    offsetSV,
    progressSV,
    reducedSV,
    swipeXSV,
    swipeEnabledSV,
    swipePrevSV,
    swipeNextSV,
    notifyToggleChrome,
    notifyDismiss,
    notifySwipe,
    pauseForDismiss,
  ]);

  const failed = status === "error";
  const loading =
    !failed && (status === "loading" || (isPlaying && !firstFrame));
  const shownTime = scrubSeconds ?? currentTime;
  const controlsShown = !failed && (chromeVisible || !isPlaying);

  return (
    <View style={styles.root}>
      {!failed ? (
        <GestureDetector gesture={gesture}>
          <View style={styles.fill} onLayout={handleLayout}>
            {poster && !firstFrame ? (
              <Image
                source={poster}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                transition={120}
                accessibilityIgnoresInvertColors
              />
            ) : null}
            <module.VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              nativeControls={false}
              contentFit="contain"
              onFirstFrameRender={() => setFirstFrame(true)}
              accessibilityLabel={label}
            />
            {/* Let touches land on the RN view so the tap/swipe gesture always
                sees them, rather than being swallowed by the native surface. */}
            <View style={StyleSheet.absoluteFill} />
            {!isPlaying ? (
              <View style={styles.playOverlay} pointerEvents="none">
                <View style={styles.playBadge}>
                  <Icon name="play" size={24} color={colors.ground} />
                </View>
              </View>
            ) : null}
          </View>
        </GestureDetector>
      ) : (
        <View style={styles.fill} onLayout={handleLayout}>
          {poster ? (
            <Image
              source={poster}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              transition={120}
              accessibilityIgnoresInvertColors
            />
          ) : null}
        </View>
      )}

      {loading ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.text} />
        </View>
      ) : null}

      {failed ? (
        <View style={styles.failure}>
          <Icon name="video" size={24} color={colors.text} />
          <AppText variant="micro" color={colors.text} numberOfLines={3}>
            {error?.message ?? "This video could not be played."}
          </AppText>
          {onOpenExternal ? (
            <TextButton color={colors.text} onPress={onOpenExternal}>
              Open in player
            </TextButton>
          ) : null}
        </View>
      ) : null}

      {controlsShown ? (
        <View
          style={[styles.controls, { bottom: controlsBottom }]}
          accessibilityLabel="Video controls"
        >
          <Pressable
            onPress={togglePlayback}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? "Pause video" : "Play video"}
            hitSlop={8}
            style={styles.controlButton}
          >
            <Icon
              name={isPlaying ? "pause" : "play"}
              size={20}
              color={colors.text}
            />
          </Pressable>

          <AppText
            variant="micro"
            color={colors.text}
            numberOfLines={1}
            style={styles.timeText}
          >
            {formatPlaybackClock(shownTime)} / {formatPlaybackClock(duration)}
          </AppText>

          <VideoScrubber
            position={shownTime}
            duration={duration}
            label={`Seek ${label}`}
            onScrubStart={beginScrub}
            onScrubChange={setScrubSeconds}
            onSeek={seekTo}
          />

          <Pressable
            onPress={toggleMute}
            accessibilityRole="button"
            accessibilityLabel={muted ? "Unmute video" : "Mute video"}
            hitSlop={8}
            style={styles.controlButton}
          >
            <Icon
              name={muted ? "volumeOff" : "volume"}
              size={20}
              color={colors.text}
            />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A new open starts at rest, even if the previous viewer closed mid-swipe.
 * Kept as a tiny hook so the reset rules stay in one place.
 */
function useResetOpenState(
  dismissing: SharedValue<boolean>,
  lastDismiss: SharedValue<number>,
  offset: SharedValue<number>,
  progress: SharedValue<number>,
  active: boolean,
) {
  useEffect(() => {
    if (!active) return;
    dismissing.value = false;
    lastDismiss.value = 0;
    offset.value = 0;
    progress.value = 0;
  }, [active, dismissing, lastDismiss, offset, progress]);
}

function VideoScrubber({
  position,
  duration,
  label,
  onScrubStart,
  onScrubChange,
  onSeek,
}: {
  position: number;
  duration: number;
  label: string;
  onScrubStart: () => void;
  onScrubChange: (seconds: number | null) => void;
  onSeek: (seconds: number) => void;
}) {
  const [dragSeconds, setDragSeconds] = useState<number | null>(null);
  const widthRef = useRef(0);
  const dragRef = useRef<number | null>(null);
  const latest = useRef({ duration, onScrubStart, onScrubChange, onSeek });
  latest.current = { duration, onScrubStart, onScrubChange, onSeek };

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderGrant: (event) => {
        const next = scrubTimeAt(
          event.nativeEvent.locationX,
          widthRef.current,
          latest.current.duration,
        );
        dragRef.current = next;
        setDragSeconds(next);
        latest.current.onScrubStart();
        latest.current.onScrubChange(next);
      },
      onPanResponderMove: (event) => {
        const next = scrubTimeAt(
          event.nativeEvent.locationX,
          widthRef.current,
          latest.current.duration,
        );
        dragRef.current = next;
        setDragSeconds(next);
        latest.current.onScrubChange(next);
      },
      onPanResponderRelease: () => {
        const next = dragRef.current;
        dragRef.current = null;
        setDragSeconds(null);
        if (next !== null) latest.current.onSeek(next);
      },
      onPanResponderTerminate: () => {
        const next = dragRef.current;
        dragRef.current = null;
        setDragSeconds(null);
        if (next !== null) latest.current.onSeek(next);
      },
    }),
  ).current;

  const shown = dragSeconds ?? position;
  const progress = playbackProgress(shown, duration);

  function nudge(delta: number) {
    onSeek(clampPlaybackTime(position + delta, duration));
  }

  return (
    <View
      {...responder.panHandlers}
      onLayout={(event) => {
        widthRef.current = event.nativeEvent.layout.width;
      }}
      hitSlop={{ top: 14, bottom: 14, left: 4, right: 4 }}
      style={styles.scrubber}
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{
        min: 0,
        max: Math.round(duration),
        now: Math.round(shown),
        text: `${formatPlaybackClock(shown)} of ${formatPlaybackClock(duration)}`,
      }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        const action = event.nativeEvent.actionName;
        if (action === "increment") {
          nudge(ACCESSIBILITY_SEEK_SECONDS);
        } else if (action === "decrement") {
          nudge(-ACCESSIBILITY_SEEK_SECONDS);
        }
      }}
    >
      <View style={styles.scrubberTrack} pointerEvents="none">
        <View style={[styles.scrubberFill, { width: `${progress * 100}%` }]} />
        <View
          style={[styles.scrubberThumb, { left: `${progress * 100}%` }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignSelf: "stretch", backgroundColor: colors.sunk },
  fill: { flex: 1 },
  fallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 24,
  },
  loading: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  failure: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 24,
    backgroundColor: "rgba(0,0,0,0.48)",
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
    borderRadius: 28,
    backgroundColor: colors.tintSolid,
    alignItems: "center",
    justifyContent: "center",
  },
  controls: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  controlButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  timeText: {
    fontFamily: fonts.uiMedium,
    fontVariant: ["tabular-nums"],
    fontSize: 12,
  },
  scrubber: {
    flex: 1,
    minWidth: 48,
    height: 28,
    justifyContent: "center",
  },
  scrubberTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
  },
  scrubberFill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.text,
  },
  scrubberThumb: {
    position: "absolute",
    top: -4.5,
    width: 12,
    height: 12,
    marginLeft: -6,
    borderRadius: 6,
    backgroundColor: colors.text,
  },
});
