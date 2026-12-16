/**
 * Inline video playback.
 *
 * `expo-video` is a native module: an APK built before it was added (43) has no
 * `ExpoVideo` and `require("expo-video")` throws at import time. The module is
 * loaded defensively so that build keeps working through the system-player
 * fallback in `media-view.tsx`, and this component simply renders nothing.
 *
 * At most one clip plays at a time. Every mounted player registers with the
 * module-level arbiter, so starting another video pauses this one, and a row
 * that scrolls out of the list gives the slot back on unmount.
 */

import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useEvent, useEventListener } from "expo";

import { colors } from "@/lib/theme";
import { createPlaybackArbiter, playbackToggle } from "@/lib/video-playback";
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

/** Shared across the thread, so only one clip plays at a time. */
const playback = createPlaybackArbiter();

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
  });
  const { isPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const { status, error } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const [firstFrame, setFirstFrame] = useState(false);

  // Register with the single-player arbiter and give the slot back on unmount:
  // a recycled row must not leave a clip running behind the list.
  useEffect(() => {
    playback.register(id, () => player.pause());
    return () => {
      player.pause();
      playback.unregister(id);
    };
  }, [id, player]);

  // Native controls can start or stop the clip without going through the
  // badge; keep the arbiter in step so only one clip ever plays.
  useEventListener(player, "playingChange", ({ isPlaying: nowPlaying }) => {
    if (nowPlaying) playback.requestPlay(id);
    else playback.requestPause(id);
  });

  function toggle() {
    if (playbackToggle(isPlaying) === "pause") {
      player.pause();
      playback.requestPause(id);
    } else {
      // Claim the slot first: another video's pause runs before this play.
      playback.requestPlay(id);
      player.play();
    }
  }

  const failed = status === "error";
  const loading = !failed && (status === "loading" || !firstFrame);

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
        <module.VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          nativeControls
          // The box already has the clip's ratio; contain can only letterbox,
          // never stretch.
          contentFit="contain"
          onFirstFrameRender={() => setFirstFrame(true)}
          accessibilityLabel={label}
        />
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

      {!isPlaying && !failed ? (
        <View style={styles.playOverlay} pointerEvents="box-none">
          <Pressable
            onPress={toggle}
            accessibilityRole="button"
            accessibilityLabel={`Play ${label}`}
            style={styles.playBadge}
          >
            <Icon name="play" size={20} color={colors.ground} />
          </Pressable>
        </View>
      ) : null}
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
});
