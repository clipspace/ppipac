import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";

import { useI18n } from "@/lib/i18n";
import { decodeOutboxLocalMediaMarker } from "@/lib/outbox";
import { stagedGlyph } from "@/lib/share-intent";
import type { BetaMessage } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { TextButton } from "./ui/button";
import { Icon } from "./ui/icons";

/**
 * The attachment of a message that was sent before its upload finished: what is
 * going out, that it still waits, and a way to call it off. Once the file is on
 * the server the message is leaving, so cancelling is no longer offered.
 */
export function QueuedAttachment({
  message,
  color,
  onCancel,
}: {
  message: BetaMessage;
  color: string;
  onCancel?: (message: BetaMessage) => void;
}) {
  const { t } = useI18n();
  const file = decodeOutboxLocalMediaMarker(message.pending_media_id);
  if (!file) return null;
  return (
    <View style={styles.card}>
      {file.kind === "image" && !message.view_once ? (
        <Image
          source={{ uri: file.uri }}
          style={styles.photo}
          contentFit="cover"
          cachePolicy="memory"
          recyclingKey={file.uri}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View style={styles.file}>
          <Icon name={stagedGlyph(file.kind)} size={18} color={color} />
          <AppText
            variant="micro"
            color={color}
            numberOfLines={1}
            style={styles.name}
          >
            {file.name}
          </AppText>
        </View>
      )}
      <View style={styles.file} accessibilityLiveRegion="polite">
        <Icon name="clock" size={12} color={color} />
        <AppText variant="micro" color={color} style={styles.name}>
          {t("message.waitsForUpload")}
        </AppText>
      </View>
      {onCancel ? (
        <TextButton onPress={() => onCancel(message)} color={color}>
          {t("message.cancelSending")}
        </TextButton>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 6, minWidth: 180 },
  photo: { width: 200, height: 200, borderRadius: 12 },
  file: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { flexShrink: 1 },
});
