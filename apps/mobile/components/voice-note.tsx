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
  const bars = waveformBars(media.id, 32);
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
            <ActivityIndicator size="small" color={colors.paper} />
          ) : (
            <Icon name="play" size={15} color={colors.paper} />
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

        <AppText variant="micro" color={colors.ink} style={styles.duration}>
          {duration || "audio"}
        </AppText>
      </View>

      <View style={styles.footer}>
        <AppText variant="micro" numberOfLines={1}>
          {message.direction === "outgoing" ? "Voice note" : "Voice message"} · open
          in your audio app
        </AppText>
        {transcript ? (
          <TextButton
            onPress={() => setShowTranscript((value) => !value)}
            color={colors.moss}
            style={styles.transcriptToggle}
            accessibilityLabel={
              showTranscript ? "Hide transcript" : "Show transcript"
            }
          >
            {showTranscript ? "Hide transcript" : "Transcript"}
          </TextButton>
        ) : null}
      </View>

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
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    paddingHorizontal: 9,
    paddingVertical: 7,
    maxWidth: 300,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  play: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  wave: {
    flex: 1,
    minWidth: 80,
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  bar: { width: 2, borderRadius: 1, backgroundColor: colors.moss },
  duration: { fontFamily: fonts.uiMedium, minWidth: 34, textAlign: "right" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    minHeight: 20,
  },
  transcriptToggle: { minHeight: 28, paddingLeft: 6 },
  transcript: { gap: 2, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.rule },
  transcriptLabel: { fontFamily: fonts.uiMedium },
  transcriptText: { fontSize: 15, lineHeight: 22 },
});
