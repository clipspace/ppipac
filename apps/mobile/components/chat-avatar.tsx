//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { api } from "@/lib/api";
import { colorForKey, initials } from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { useAvatarViewer } from "./avatar-viewer";

// A source without profile-photo support would otherwise retry on every mount.
const knownMissing = new Set<string>();

/**
 * A photo with coloured initials as the fallback. The server fetches the
 * WhatsApp photo once and stores the bytes, so this is one authenticated
 * request instead of an expiring CDN link.
 */
function Avatar({
  cacheKey,
  colorKey,
  uri,
  title,
  size,
  enabled,
  enlarge = false,
}: {
  cacheKey: string;
  colorKey: string;
  uri: string;
  title: string;
  size: number;
  enabled: boolean;
  enlarge?: boolean;
}) {
  const viewer = useAvatarViewer();
  const [failed, setFailed] = useState(
    () => !enabled || knownMissing.has(cacheKey),
  );

  // The header renders before the chat query resolves, so `enabled` can flip
  // from false to true; a failed request for the old key must not stick.
  useEffect(() => {
    setFailed(!enabled || knownMissing.has(cacheKey));
  }, [cacheKey, enabled]);

  const backgroundColor = failed ? colorForKey(colorKey) : colors.raised;
  const canEnlarge = enlarge && !failed && viewer !== null;

  const photo = (
    <View
      style={[
        styles.wrap,
        { width: size, height: size, borderRadius: size / 2, backgroundColor },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      {failed ? (
        <AppText
          style={[
            styles.initials,
            { fontSize: size * 0.36, lineHeight: size * 0.44 },
          ]}
        >
          {initials(title)}
        </AppText>
      ) : (
        <Image
          source={{ uri, headers: api.mediaHeaders() }}
          style={{ width: size, height: size }}
          contentFit="cover"
          transition={120}
          onError={() => {
            knownMissing.add(cacheKey);
            setFailed(true);
          }}
          accessibilityIgnoresInvertColors
        />
      )}
    </View>
  );

  // Initials are drawn from a colour, not a photo, so there is nothing to
  // enlarge and the avatar stays as quiet as before.
  if (!canEnlarge) return photo;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`${title}. Profile photo`}
      accessibilityHint="Opens the photo full screen"
      onPress={() => viewer?.show({ uri, title })}
      hitSlop={4}
    >
      {photo}
    </Pressable>
  );
}

/** A chat's photo, used by the inbox and the open conversation header. */
export const ChatAvatar = memo(function ChatAvatar({
  chatId,
  title,
  size = 44,
  enabled = true,
  enlarge = false,
}: {
  chatId: string;
  title: string;
  size?: number;
  /** Sources without photo support draw initials without a request. */
  enabled?: boolean;
  /** Tapping the photo opens it full screen. */
  enlarge?: boolean;
}) {
  return (
    <Avatar
      cacheKey={`chat:${chatId}`}
      colorKey={chatId}
      uri={api.chatAvatarUri(chatId)}
      title={title}
      size={size}
      enabled={enabled}
      enlarge={enlarge}
    />
  );
});

/** A group participant's photo, shown next to the first message of a run. */
export const SenderAvatar = memo(function SenderAvatar({
  chatId,
  senderId,
  title,
  size = 28,
  enabled = true,
  enlarge = true,
}: {
  chatId: string;
  senderId: string;
  title: string;
  size?: number;
  enabled?: boolean;
  /** A group sender's photo opens full screen, like WhatsApp. */
  enlarge?: boolean;
}) {
  return (
    <Avatar
      cacheKey={`sender:${chatId}:${senderId}`}
      colorKey={senderId || title}
      uri={api.senderAvatarUri(chatId, senderId)}
      title={title}
      size={size}
      enabled={enabled && senderId.includes("@")}
      enlarge={enlarge}
    />
  );
});

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  initials: {
    fontFamily: fonts.uiMedium,
    color: colors.ground,
  },
});
