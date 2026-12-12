//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { api } from "@/lib/api";
import { initials } from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";

// A source without profile-photo support would otherwise retry on every mount.
const knownMissing = new Set<string>();

/**
 * A chat photo from the server cache, with the two-letter mark as a fallback.
 * The server fetches the WhatsApp photo once and stores the bytes, so this is
 * one authenticated request instead of an expiring CDN link.
 */
export const ChatAvatar = memo(function ChatAvatar({
  chatId,
  title,
  size = 44,
  enabled = true,
}: {
  chatId: string;
  title: string;
  size?: number;
  /** Sources without photo support draw initials without a request. */
  enabled?: boolean;
}) {
  const [failed, setFailed] = useState(() => !enabled || knownMissing.has(chatId));

  return (
    <View
      style={[
        styles.wrap,
        { width: size, height: size, borderRadius: size / 2 },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      {failed ? (
        <AppText style={[styles.initials, { fontSize: size * 0.32 }]}>
          {initials(title)}
        </AppText>
      ) : (
        <Image
          source={{
            uri: api.chatAvatarUri(chatId),
            headers: api.mediaHeaders(),
          }}
          style={{ width: size, height: size }}
          contentFit="cover"
          transition={120}
          onError={() => {
            knownMissing.add(chatId);
            setFailed(true);
          }}
          accessibilityIgnoresInvertColors
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  initials: {
    fontFamily: fonts.uiMedium,
    lineHeight: 20,
    color: colors.mutedStrong,
  },
});
