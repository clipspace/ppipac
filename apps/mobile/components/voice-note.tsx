import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import type { BetaMessage } from "@/lib/types";
import { waveformBars } from "@/lib/beta";
import { formatDuration } from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";

/**
 * Voice-note card. The app has no audio decoding dependency, so playback,
 * seeking and speed are not simulated. The duration, filename, transcript and
 * download path are real; opening hands the file to the system audio app.
 */
export function VoiceNote({
  message,
  downloading,
  onOpen,
}: {
  message: BetaMessage;
  downloading: boolean;
  onOpen: () => void;
}) {
  const [showTranscript, setShowTranscript] = useState(false);
  const media = message.media;
  if (!media) return null;
  const bars = waveformBars(media.id, 24);
  const duration = formatDuration(media.duration_ms);
  const transcript = message.transcript?.trim();

  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Pressable
          onPress={onOpen}
          disabled={downloading}
          accessibilityRole="button"
          accessibilityLabel={`Voice message${duration ? `, ${duration}` : ""}. Opens in your audio app.`}
          style={({ pressed }) => [
            styles.play,
            pressed ? { opacity: 0.7 } : null,
          ]}
        >
          {downloading ? (
            <ActivityIndicator size="small" color={colors.accentInk} />
          ) : (
            <Icon name="play" size={15} color={colors.accentInk} />
          )}
        </Pressable>

        <View
          style={styles.wave}
          accessibilityLabel="Audio waveform preview"
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {bars.map((height, index) => (
            <View
              key={index}
              style={[
                styles.bar,
                {
                  height: Math.max(3, Math.round(height * 26)),
                  opacity: index < 6 ? 1 : 0.55,
                },
              ]}
            />
          ))}
        </View>

        <AppText variant="micro" color={colors.mutedStrong} style={styles.duration}>
          {duration || "Audio"}
        </AppText>
      </View>

      {transcript ? (
        <View style={styles.footer}>
          <TextButton
            onPress={() => setShowTranscript((value) => !value)}
            color={colors.muted}
            style={styles.transcriptToggle}
            accessibilityLabel={
              showTranscript ? "Hide transcript" : "Show transcript"
            }
          >
            {showTranscript ? "Hide transcript" : "Transcript"}
          </TextButton>
        </View>
      ) : null}

      {showTranscript && transcript ? (
        <View style={styles.transcript}>
          <AppText variant="micro" color={colors.ink} style={styles.transcriptLabel}>
            Transcript · supplied by the bridge
          </AppText>
          <AppText variant="reading" style={styles.transcriptText} selectable>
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
