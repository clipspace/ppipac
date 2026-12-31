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

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { type SharedValue } from "react-native-reanimated";
import { useEvent, useEventListener } from "expo";
import { useIsFocused } from "expo-router";

import { colors, fonts } from "@/lib/theme";
import { useI18n } from "@/lib/i18n";
import {
  classifyPlaybackError,
  logPlaybackFailure,
  playbackErrorMessageKey,
} from "@/lib/media-playback";
import { type ViewerDirection } from "@/lib/media-viewer-queue";
import {
  clampPlaybackTime,
  formatPlaybackClock,
  isStaleSeekTimeUpdate,
  playbackToggle,
  shouldEmitLiveSeek,
  sharedPlaybackArbiter,
  shouldLoopClip,
} from "@/lib/video-playback";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";
import { VideoScrubber } from "./ui/video-scrubber";
import { ViewerSwipeSurface } from "./ui/viewer-swipe-surface";

type VideoModule = typeof import("expo-video");
type VideoPlayerInstance = ReturnType<VideoModule["useVideoPlayer"]>;

/**
 * expo-video's scrubbing mode suppresses Android playback during rapid seeks
 * and asks iOS to pause; older native builds may lack the property, so keep a
 * failure from breaking ordinary pausing/seeking.
 */
function setScrubbingMode(player: VideoPlayerInstance, enabled: boolean) {
  try {
    player.scrubbingModeOptions = {
      ...(player.scrubbingModeOptions ?? {}),
      scrubbingModeEnabled: enabled,
    };
  } catch {
    // Native build without scrubbing mode: pause + seek still works.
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

/** `false` on a build without the native module: keep the system player. */
export const inlineVideoAvailable = videoModule !== null;

/** Shared across the app, so only one clip plays at a time. */
const playback = sharedPlaybackArbiter;

export interface FullscreenVideoProps {
  /** Stable key for playback arbitration (the message id). */
  id: string;
  /** A local file URI, blob URL or remote stream URL. */
  uri: string;
  /** Optional HTTP headers for an authenticated same-origin stream proxy. */
  headers?: Record<string, string>;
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
  /** Refetch a fresh stream URL before the retry remount, when available. */
  onRetry?: () => void | Promise<void>;
}

export function FullscreenVideo(props: FullscreenVideoProps) {
  const { t } = useI18n();
  const [retryNonce, setRetryNonce] = useState(0);
  const retryPendingRef = useRef(false);
  const onRetryRef = useRef(props.onRetry);
  onRetryRef.current = props.onRetry;
  const triggerRetry = useCallback(() => {
    if (retryPendingRef.current) return;
    retryPendingRef.current = true;
    const bump = () => {
      retryPendingRef.current = false;
      setRetryNonce((value) => value + 1);
    };
    const retry = onRetryRef.current;
    if (!retry) {
      bump();
      return;
    }
    void Promise.resolve()
      .then(() => retry())
      .catch(() => undefined)
      .finally(bump);
  }, []);
  if (!videoModule) {
    return (
      <ViewerSwipeSurface
        active={props.active}
        dismissOffset={props.dismissOffset}
        dismissProgress={props.dismissProgress}
        swipeOffset={props.swipeOffset}
        swipeEnabled={props.swipeEnabled}
        swipeHasPrevious={props.swipeHasPrevious}
        swipeHasNext={props.swipeHasNext}
        onSwipe={props.onSwipe}
        onDismiss={props.onDismiss}
        onTap={props.onToggleChrome}
      >
        <View style={styles.fallback}>
          <Icon name="video" size={24} color={colors.text} />
          <AppText variant="body" color={colors.text}>
            {t("a11y.noVideoPlayer")}
          </AppText>
          {props.onOpenExternal ? (
            <TextButton color={colors.text} onPress={props.onOpenExternal}>
              {t("a11y.openExternalPlayer")}
            </TextButton>
          ) : null}
        </View>
      </ViewerSwipeSurface>
    );
  }
  return (
    <FullscreenVideoBody
      key={retryNonce}
      module={videoModule}
      {...props}
      onRetryTrigger={triggerRetry}
    />
  );
}

function FullscreenVideoBody({
  module,
  id,
  uri,
  headers,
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
  onRetryTrigger,
}: FullscreenVideoProps & {
  module: VideoModule;
  onRetryTrigger: () => void;
}) {
  const { t } = useI18n();
  const source =
    headers && Object.keys(headers).length > 0 ? { uri, headers } : uri;
  const player = module.useVideoPlayer(source, (instance) => {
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
  const scrubWasPlayingRef = useRef(false);
  const liveSeekAtRef = useRef(Number.NEGATIVE_INFINITY);
  const pendingSeekRef = useRef<number | null>(null);
  const pendingResumeRef = useRef(false);
  const seekGuardRef = useRef<{ target: number; at: number } | null>(null);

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
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  // Register with the single-player arbiter and give the slot back on unmount.
  useEffect(() => {
    playback.register(id, () => {
      // Another player took over: a scrub in progress must not resume us.
      scrubWasPlayingRef.current = false;
      player.pause();
    });
    return () => {
      player.pause();
      playback.unregister(id);
      scrubbingRef.current = false;
      scrubWasPlayingRef.current = false;
      pendingSeekRef.current = null;
      pendingResumeRef.current = false;
      seekGuardRef.current = null;
      setScrubbingMode(player, false);
    };
  }, [id, player]);

  useEffect(() => {
    if (enabled) return;
    pendingResumeRef.current = false;
    player.pause();
    playback.requestPause(id);
    if (scrubbingRef.current) {
      scrubbingRef.current = false;
      scrubWasPlayingRef.current = false;
      setScrubSeconds(null);
      setScrubbingMode(player, false);
    }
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
    if (Number.isFinite(loaded) && loaded > 0 && loaded !== duration) {
      setDuration(loaded);
      player.loop = shouldLoopClip(loaded);
    }
    // A scrub that finished before the clip was ready is applied now.
    const pending = pendingSeekRef.current;
    if (pending !== null) {
      pendingSeekRef.current = null;
      const next = clampPlaybackTime(pending, loaded || duration);
      seekGuardRef.current = { target: next, at: Date.now() };
      player.currentTime = next;
      setCurrentTime(next);
      const resume = pendingResumeRef.current;
      pendingResumeRef.current = false;
      if (resume && enabledRef.current) {
        playback.requestPlay(id);
        player.play();
      }
    }
  }, [duration, id, player, status]);

  useEventListener(player, "timeUpdate", ({ currentTime: next }) => {
    if (scrubbingRef.current || pendingSeekRef.current !== null) return;
    const guard = seekGuardRef.current;
    if (guard) {
      if (isStaleSeekTimeUpdate(next, guard.target, Date.now() - guard.at)) {
        return;
      }
      seekGuardRef.current = null;
    }
    setCurrentTime(clampPlaybackTime(next, player.duration || duration));
  });

  function togglePlayback() {
    if (status === "error") return;
    if (playbackToggle(isPlaying) === "pause") {
      pendingResumeRef.current = false;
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
    if (scrubbingRef.current) return;
    scrubbingRef.current = true;
    scrubWasPlayingRef.current =
      player.playing || (isPlaying && playback.activeId() === id);
    liveSeekAtRef.current = Number.NEGATIVE_INFINITY;
    setScrubbingMode(player, true);
    if (player.playing || isPlaying) {
      player.pause();
      playback.requestPause(id);
    }
  }

  function handleScrubChange(seconds: number | null) {
    if (seconds === null) {
      setScrubSeconds(null);
      return;
    }
    setScrubSeconds(seconds);
    // Live preview while the finger drags, throttled so rapid seeks do not
    // queue up behind each other on the decoder.
    if (status === "readyToPlay" && duration > 0) {
      const now = Date.now();
      if (shouldEmitLiveSeek(now, liveSeekAtRef.current)) {
        liveSeekAtRef.current = now;
        player.currentTime = seconds;
      }
    }
  }

  function seekTo(seconds: number) {
    const next = clampPlaybackTime(seconds, duration);
    const wasScrubbing = scrubbingRef.current;
    scrubbingRef.current = false;
    setScrubSeconds(null);
    setCurrentTime(next);
    seekGuardRef.current = { target: next, at: Date.now() };
    if (status === "readyToPlay") {
      pendingSeekRef.current = null;
      player.currentTime = next;
    } else {
      pendingSeekRef.current = next;
    }
    if (wasScrubbing) {
      const resume = scrubWasPlayingRef.current;
      scrubWasPlayingRef.current = false;
      setScrubbingMode(player, false);
      // Resume only the playback the scrub interrupted: a manual pause before
      // the drag stays paused, and leaving the viewer never resumes. If the
      // clip is not ready yet, wait for the ready effect to apply the seek
      // before starting playback.
      if (resume && enabledRef.current) {
        if (status === "readyToPlay") {
          pendingResumeRef.current = false;
          playback.requestPlay(id);
          player.play();
        } else {
          pendingResumeRef.current = true;
        }
      }
    }
  }

  const onPauseForDismissRef = useRef<() => void>(() => {});
  onPauseForDismissRef.current = () => {
    pendingResumeRef.current = false;
    player.pause();
    playback.requestPause(id);
  };
  const pauseForDismiss = useCallback(() => {
    onPauseForDismissRef.current?.();
  }, []);

  // A committed horizontal swipe means this slide is leaving: stop playback
  // right away instead of letting it run through the fly-out animation.
  const handleSwipeCommit = useCallback(() => {
    onPauseForDismissRef.current?.();
  }, []);

  const failed = status === "error";
  const loading =
    !failed && (status === "loading" || (isPlaying && !firstFrame));
  const errorKind = failed ? classifyPlaybackError(error) : null;
  const errorText = errorKind
    ? t(playbackErrorMessageKey(errorKind, "video"))
    : null;
  useEffect(() => {
    if (!failed) return;
    logPlaybackFailure("video", error);
  }, [error, failed]);
  const shownTime = scrubSeconds ?? currentTime;
  // While the clip loads there is nothing to scrub or pause yet; keep the
  // controls out of the way so a swipe starting near the bottom still pages.
  // A scrub in progress keeps them mounted even if the player briefly reports
  // loading, so the bar cannot vanish mid-drag and strand the scrub state.
  const controlsShown =
    !failed &&
    (scrubSeconds !== null || (!loading && (chromeVisible || !isPlaying)));

  // A playback failure mid-drag unmounts the controls; release the scrub so a
  // later reopen/retry starts from a clean state.
  useEffect(() => {
    if (!failed || !scrubbingRef.current) return;
    scrubbingRef.current = false;
    scrubWasPlayingRef.current = false;
    setScrubSeconds(null);
    setScrubbingMode(player, false);
  }, [failed, player]);

  return (
    <View style={styles.root}>
      {/*
        The swipe surface wraps the poster/failed frame too: horizontal paging
        and swipe-down must work while the clip is still loading or has
        failed, not only once the native view is ready.
      */}
      <ViewerSwipeSurface
        active={active}
        dismissOffset={dismissOffset}
        dismissProgress={dismissProgress}
        swipeOffset={swipeOffset}
        swipeEnabled={swipeEnabled}
        swipeHasPrevious={swipeHasPrevious}
        swipeHasNext={swipeHasNext}
        onSwipe={onSwipe}
        onSwipeCommit={handleSwipeCommit}
        onDismiss={onDismiss}
        onDismissStart={pauseForDismiss}
        onTap={onToggleChrome}
      >
        {poster && (failed || !firstFrame) ? (
          <Image
            source={poster}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={120}
            accessibilityIgnoresInvertColors
          />
        ) : null}
        {!failed ? (
          <>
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
            <View collapsable={false} style={StyleSheet.absoluteFill} />
            {!isPlaying ? (
              <View style={styles.playOverlay} pointerEvents="none">
                <View style={styles.playBadge}>
                  <Icon name="play" size={24} color={colors.ground} />
                </View>
              </View>
            ) : null}
          </>
        ) : null}
      </ViewerSwipeSurface>

      {loading ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.text} />
        </View>
      ) : null}

      {failed ? (
        <View style={styles.failure} pointerEvents="box-none">
          <View style={styles.failureBody} pointerEvents="none">
            <Icon name="video" size={24} color={colors.text} />
            <AppText variant="micro" color={colors.text} numberOfLines={3}>
              {errorText ?? t("a11y.videoCouldNotPlay")}
            </AppText>
          </View>
          <TextButton
            color={colors.text}
            accessibilityLabel={t("common.retry")}
            onPress={onRetryTrigger}
          >
            {t("common.retry")}
          </TextButton>
          {onOpenExternal ? (
            <TextButton color={colors.text} onPress={onOpenExternal}>
              {t("a11y.openExternalPlayer")}
            </TextButton>
          ) : null}
        </View>
      ) : null}

      {controlsShown ? (
        <View
          style={[styles.controls, { bottom: controlsBottom }]}
          pointerEvents="box-none"
          accessibilityLabel={t("a11y.videoControls")}
        >
          <Pressable
            onPress={togglePlayback}
            accessibilityRole="button"
            accessibilityLabel={
              isPlaying ? t("a11y.pauseVideo") : t("a11y.playVideoButton")
            }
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
            label={t("a11y.seekLabel", { label })}
            onScrubStart={beginScrub}
            onScrubChange={handleScrubChange}
            onSeek={seekTo}
            variant="viewer"
            disabled={player.isLive}
          />

          <Pressable
            onPress={toggleMute}
            accessibilityRole="button"
            accessibilityLabel={muted ? t("a11y.unmuteVideo") : t("a11y.muteVideo")}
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

const styles = StyleSheet.create({
  root: { flex: 1, alignSelf: "stretch", backgroundColor: colors.sunk },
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
  failureBody: {
    alignItems: "center",
    gap: 8,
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
    paddingVertical: 4,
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
});
