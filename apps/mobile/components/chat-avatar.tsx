//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { api } from "@/lib/api";
import { initials } from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";

/**
 * A chat photo from the server cache, with the two-letter mark as a fallback.
 * The server fetches the WhatsApp photo once and stores the bytes, so this is
 * one authenticated request instead of an expiring CDN link.
 */
export const ChatAvatar = memo(function ChatAvatar({
  chatId,
  title,
  size = 44,
}: {
  chatId: string;
  title: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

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
          onError={() => setFailed(true)}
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
