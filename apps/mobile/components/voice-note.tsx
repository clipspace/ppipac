import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";

import type { BetaMessage } from "@/lib/types";
import { voiceNoteBars } from "@/lib/beta";
import { formatDuration } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { seekSecondsFromTap } from "@/lib/recording";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";

/**
 * Voice-note card.
 *
 * `expo-audio` is a real dependency (the composer records with it), so an
 * ordinary voice note plays inline: the first tap downloads the authenticated
 * bytes through `onPrepare`, hands them to a local player, and the waveform
 * becomes the progress track. A view-once clip has no `onPrepare` on purpose
 * (playing it would spend the one view behind the confirmation) and keeps the
 * honest external card instead of a play button that does nothing.
 */
export function VoiceNote({
  message,
  downloading,
  onOpen,
  onLongPress,
  onPrepare,
  retrySignal = 0,
}: {
  message: BetaMessage;
  downloading: boolean;
  onOpen: () => void;
  /** Forward the bubble's long-press so actions still open on the play button. */
  onLongPress?: () => void;
  /** Downloads the clip and returns its local URI; absent for view-once. */
  onPrepare?: () => Promise<string | null>;
  /** A new value starts a failed clip again, like another tap on play. */
  retrySignal?: number;
}) {
  const { t } = useI18n();
  const [showTranscript, setShowTranscript] = useState(false);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [waveWidth, setWaveWidth] = useState(0);
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    if (!status.didJustFinish) return;
    player.pause();
    void player.seekTo(0);
  }, [player, status.didJustFinish]);

  const toggleRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (retrySignal > 0) void toggleRef.current?.();
  }, [retrySignal]);

  const media = message.media;
  if (!media) return null;
  // Real peaks from the server when the note has them; older notes fall back
  // to the deterministic rhythm derived from the media id.
  const bars = voiceNoteBars(media.waveform, media.id, 24);
  const duration = formatDuration(media.duration_ms);
  const transcript = message.transcript?.trim();
  const inline = Boolean(onPrepare);
  const busy = downloading || preparing;
  const progress =
    status.duration > 0
      ? Math.min(1, Math.max(0, status.currentTime / status.duration))
      : 0;
  const playedBars = Math.round(progress * bars.length);
  const elapsed = formatDuration(Math.round(status.currentTime * 1000));
  const timeLabel =
    status.currentTime > 0 ? elapsed : duration || t("media.kind.audio");

  async function toggle() {
    if (!onPrepare) {
      onOpen();
      return;
    }
    if (status.playing) {
      player.pause();
      return;
    }
    if (localUri) {
      player.play();
      return;
    }
    if (busy) return;
    setPreparing(true);
    const uri = await onPrepare();
    setPreparing(false);
    if (!uri) return;
    setLocalUri(uri);
    player.replace({ uri });
    player.play();
  }
  toggleRef.current = toggle;

  function seekAt(locationX: number) {
    if (!inline || busy || status.duration <= 0 || waveWidth <= 0) return;
    const target = seekSecondsFromTap(locationX, waveWidth, status.duration);
    void player.seekTo(target);
  }

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Pressable
          onPress={() => void toggle()}
          onLongPress={onLongPress}
          delayLongPress={350}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={
            inline
              ? t("voice.messagePlaying", {
                  duration: duration ? `, ${duration}` : "",
                  action: status.playing ? t("voice.playing") : t("voice.tapToPlay"),
                })
              : t("voice.messageOpens", {
                  duration: duration ? `, ${duration}` : "",
                })
          }
          style={({ pressed }) => [
            styles.play,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.accentInk} />
          ) : status.playing ? (
            <View style={styles.pauseGlyph}>
              <View style={styles.pauseBar} />
              <View style={styles.pauseBar} />
            </View>
          ) : (
            // A play triangle promises playback; without a player the tap
            // hands the file to the audio app, so show the audio glyph.
            <Icon
              name={inline ? "play" : "audio"}
              size={15}
              color={colors.accentInk}
            />
          )}
        </Pressable>

        {inline ? (
          <Pressable
            onPress={(event) => seekAt(event.nativeEvent.locationX)}
            onLongPress={onLongPress}
            delayLongPress={350}
            disabled={busy}
            onLayout={(event: LayoutChangeEvent) =>
              setWaveWidth(event.nativeEvent.layout.width)
            }
            style={styles.wave}
            accessibilityLabel={t("a11y.playbackProgress")}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {bars.map((height, index) => {
              const played = index < playedBars;
              return (
                <View
                  key={index}
                  style={[
                    styles.bar,
                    {
                      height: Math.max(3, Math.round(height * 26)),
                      backgroundColor: played ? colors.accent : colors.muted,
                      opacity: played ? 1 : 0.45,
                    },
                  ]}
                />
              );
            })}
          </Pressable>
        ) : (
          // No player: say what the tap actually does instead of drawing a
          // waveform and a play triangle that never play anything.
          <View style={styles.openBody}>
            <AppText variant="body" color={colors.text} numberOfLines={1}>
              Voice message
            </AppText>
            <AppText variant="micro">
              Open in audio app{duration ? ` · ${duration}` : ""}
            </AppText>
          </View>
        )}

        <AppText variant="micro" color={colors.mutedStrong} style={styles.duration}>
          {timeLabel}
        </AppText>
      </View>

      {transcript ? (
        <View style={styles.footer}>
          <TextButton
            onPress={() => setShowTranscript((value) => !value)}
            color={colors.muted}
            style={styles.transcriptToggle}
            accessibilityLabel={
              showTranscript
                ? t("voice.hideTranscript")
                : t("voice.showTranscript")
            }
          >
            {showTranscript ? t("voice.hideTranscript") : t("voice.transcript")}
          </TextButton>
        </View>
      ) : null}

      {showTranscript && transcript ? (
        <View style={styles.transcript}>
          <AppText variant="micro" color={colors.ink} style={styles.transcriptLabel}>
            Transcript · supplied by the bridge
          </AppText>
          <AppText variant="reading" style={styles.transcriptText}>
            {transcript}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 4,
    paddingHorizontal: 2,
    paddingVertical: 1,
    maxWidth: 280,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  play: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  pauseGlyph: { flexDirection: "row", gap: 3 },
  pauseBar: {
    width: 3,
    height: 12,
    borderRadius: 1,
    backgroundColor: colors.accentInk,
  },
  wave: {
    flex: 1,
    minWidth: 60,
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    overflow: "hidden",
  },
  bar: { width: 2, borderRadius: 1, backgroundColor: colors.muted },
  openBody: { flex: 1, minWidth: 60, gap: 1 },
  duration: {
    fontFamily: fonts.uiMedium,
    minWidth: 34,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 20,
  },
  transcriptToggle: { minHeight: 28, paddingLeft: 2 },
  transcript: { gap: 2, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.rule },
  transcriptLabel: { fontFamily: fonts.uiMedium },
  transcriptText: { fontSize: 15, lineHeight: 22 },
});
