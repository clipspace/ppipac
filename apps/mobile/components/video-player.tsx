/**
 * Inline video playback built on `expo-video`.
 *
 * `expo-video` is a native module: an APK built before it was added has no
 * `ExpoVideo` and `require("expo-video")` throws at import time. The module is
 * loaded defensively so that build keeps working through the system-player
 * fallback in `media-view.tsx`, and this component simply renders nothing.
 *
 * On top of the native ExoPlayer / AVPlayer surface we draw ppipac's own
 * controls instead of the platform chrome: tap to play or pause, a scrub bar
 * with elapsed/total time, a mute toggle, a poster until the first frame, and
 * automatic looping for short clips. Playback stops when another clip starts,
 * when the row scrolls out of the list, when the screen loses focus, or when
 * the app goes to the background.
 */

import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useEvent, useEventListener } from "expo";
import { useIsFocused } from "expo-router";

import { colors, fonts } from "@/lib/theme";
import {
  clampPlaybackTime,
  createPlaybackArbiter,
  formatPlaybackClock,
  playbackProgress,
  playbackToggle,
  scrubTimeAt,
  shouldLoopClip,
} from "@/lib/video-playback";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { useVideoInViewport } from "./video-visibility";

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

/** Shared across the thread, so only one clip plays at a time. */
const playback = createPlaybackArbiter();

/** How long the bottom controls stay up while a clip is playing. */
const CONTROLS_HIDE_MS = 2600;
/** Keyboard/accessibility seek step on the scrub bar. */
const ACCESSIBILITY_SEEK_SECONDS = 5;

export interface InlineVideoProps {
  /** Stable key for playback arbitration (the message id). */
  id: string;
  /** A local file URI or blob URL: the bytes are already downloaded. */
  uri: string;
  width: number;
  height: number;
  /** The poster frame drawn until the first video frame is ready. */
  poster?: { uri: string; headers?: Record<string, string> } | null;
  /** Player label for screen readers. */
  label: string;
  /** Hand the file to the system player instead. */
  onOpenExternal?: () => void;
}

export function InlineVideo({ poster, ...props }: InlineVideoProps) {
  if (!videoModule) return null;
  return <InlineVideoBody module={videoModule} poster={poster} {...props} />;
}

function InlineVideoBody({
  module,
  id,
  uri,
  width,
  height,
  poster,
  label,
  onOpenExternal,
}: InlineVideoProps & { module: VideoModule }) {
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
  const [controlsVisible, setControlsVisible] = useState(true);
  const [controlsTick, setControlsTick] = useState(0);

  // Pause when the row leaves the list, the screen loses focus, or the app
  // goes to the background. Resuming is always an explicit tap.
  const isFocused = useIsFocused();
  const inViewport = useVideoInViewport(id);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === "active" || AppState.currentState === null,
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);
  const active = isFocused && inViewport && appActive;

  // Register with the single-player arbiter and give the slot back on unmount:
  // a recycled row must not leave a clip running behind the list.
  useEffect(() => {
    playback.register(id, () => player.pause());
    return () => {
      player.pause();
      playback.unregister(id);
    };
  }, [id, player]);

  useEffect(() => {
    if (active) return;
    player.pause();
    playback.requestPause(id);
  }, [active, id, player]);

  // Native side can start or stop the clip without going through the badge;
  // keep the arbiter in step so only one clip ever plays.
  useEventListener(player, "playingChange", ({ isPlaying: nowPlaying }) => {
    if (nowPlaying) playback.requestPlay(id);
    else playback.requestPause(id);
  });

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

  // Controls fade out while playing and return on any interaction.
  useEffect(() => {
    if (!isPlaying || !controlsVisible) return;
    const timer = setTimeout(() => setControlsVisible(false), CONTROLS_HIDE_MS);
    return () => clearTimeout(timer);
  }, [controlsTick, controlsVisible, isPlaying]);

  function touchControls() {
    setControlsVisible(true);
    setControlsTick((tick) => tick + 1);
  }

  function togglePlayback() {
    if (failed) return;
    touchControls();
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
    // Claim the slot first: another video's pause runs before this play.
    playback.requestPlay(id);
    player.play();
  }

  function toggleMute() {
    touchControls();
    player.muted = !muted;
  }

  function beginScrub() {
    touchControls();
    scrubbingRef.current = true;
  }

  function seekTo(seconds: number) {
    const next = clampPlaybackTime(seconds, duration);
    scrubbingRef.current = false;
    setScrubSeconds(null);
    setCurrentTime(next);
    player.currentTime = next;
  }

  const failed = status === "error";
  const loading =
    !failed && (status === "loading" || (isPlaying && !firstFrame));
  const shownTime = scrubSeconds ?? currentTime;
  const controlsShown = !failed && (controlsVisible || !isPlaying);

  return (
    <View style={[styles.frame, { width, height }]}>
      {poster && (!firstFrame || failed) ? (
        <Image
          source={poster}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={120}
          accessibilityIgnoresInvertColors
        />
      ) : null}

      {failed ? null : (
        <>
          <module.VideoView
            player={player}
            style={StyleSheet.absoluteFill}
            nativeControls={false}
            // The box already has the clip's ratio; contain can only letterbox,
            // never stretch.
            contentFit="contain"
            onFirstFrameRender={() => setFirstFrame(true)}
            accessibilityLabel={label}
          />

          <Pressable
            onPress={togglePlayback}
            accessibilityRole="button"
            accessibilityLabel={
              isPlaying
                ? `Pause ${label}`
                : `Play ${label}`
            }
            style={StyleSheet.absoluteFill}
          />

          {!isPlaying ? (
            <View style={styles.playOverlay} pointerEvents="none">
              <View style={styles.playBadge}>
                <Icon name="play" size={20} color={colors.ground} />
              </View>
            </View>
          ) : null}

          {controlsShown ? (
            <View style={styles.controls}>
              <Pressable
                onPress={togglePlayback}
                accessibilityRole="button"
                accessibilityLabel={isPlaying ? "Pause video" : "Play video"}
                hitSlop={6}
                style={styles.controlButton}
              >
                <Icon
                  name={isPlaying ? "pause" : "play"}
                  size={16}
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
                hitSlop={6}
                style={styles.controlButton}
              >
                <Icon
                  name={muted ? "volumeOff" : "volume"}
                  size={16}
                  color={colors.text}
                />
              </Pressable>
            </View>
          ) : null}
        </>
      )}

      {loading ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.text} />
        </View>
      ) : null}

      {failed ? (
        <View style={styles.failure}>
          <Icon name="video" size={20} color={colors.text} />
          <AppText variant="micro" color={colors.text} numberOfLines={2}>
            {error?.message ?? "This video could not be played."}
          </AppText>
          {onOpenExternal ? (
            <TextButton color={colors.text} onPress={onOpenExternal}>
              Open in player
            </TextButton>
          ) : null}
        </View>
      ) : null}
    </View>
  );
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
      hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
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
  frame: {
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: colors.sunk,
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
    gap: 6,
    paddingHorizontal: 16,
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
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.tintSolid,
    alignItems: "center",
    justifyContent: "center",
  },
  controls: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: "rgba(0,0,0,0.52)",
  },
  controlButton: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  timeText: {
    fontFamily: fonts.uiMedium,
    fontVariant: ["tabular-nums"],
    fontSize: 10,
  },
  scrubber: {
    flex: 1,
    minWidth: 36,
    height: 22,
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
    top: -3.5,
    width: 10,
    height: 10,
    marginLeft: -5,
    borderRadius: 5,
    backgroundColor: colors.text,
  },
});
