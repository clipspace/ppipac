//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { avatarRadius } from "@/lib/appearance-choices";
import { useAvatarShape } from "@/lib/appearance-extras";
import { canFetchSenderAvatar } from "@/lib/avatars";
import { chatAvatarKind } from "@/lib/clip-pal-avatar";
import { colorForKey, initials } from "@/lib/format";
import { queryKeys, useCachedData } from "@/lib/query";
import { colors, fonts } from "@/lib/theme";
import type { BetaChat, ChatRow } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { useAvatarViewer, type AvatarRect, type ViewHandle } from "./avatar-viewer";
import { ClipPalAvatar } from "./clip-pal-avatar";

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
  const { t } = useI18n();
  const viewer = useAvatarViewer();
  /** Circle / rounded / square, live from Appearance; circle by default. */
  const shape = useAvatarShape();
  const circleRef = useRef<ViewHandle>(null);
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

  /**
   * The circle measures itself here, where its geometry actually lives, so the
   * inbox, the chat header and the details sheet all grow the photo out of the
   * tapped avatar without each of them re-implementing the measurement.
   */
  const openPhoto = useCallback(() => {
    if (!viewer) return;
    const node = circleRef.current;
    const show = (rect?: AvatarRect) =>
      viewer.show({
        uri,
        title,
        rect,
        radius: avatarRadius(shape, size),
      });
    if (!node) {
      show();
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      // A row unmounted mid-press reports an empty rect; a plain fade is still
      // better than starting the zoom at the top-left corner.
      if (width > 0 && height > 0) show({ x, y, width, height });
      else show();
    });
  }, [shape, size, title, uri, viewer]);

  const photo = (
    <View
      ref={circleRef}
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: avatarRadius(shape, size),
          backgroundColor,
        },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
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
      accessibilityLabel={t("a11y.profilePhotoLabel", { title })}
      accessibilityHint={t("a11y.opensPhotoFullScreen")}
      onPress={openPhoto}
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
  // The header, the inbox row and the details sheet all render this avatar,
  // so the clip pal decision reads whatever the caches already know instead
  // of each caller passing the chat down.
  const cachedChat = useCachedData<BetaChat>(queryKeys.chat(chatId));
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const chat = cachedChat ?? rows?.find((row) => row.chat.id === chatId)?.chat;
  if (chatAvatarKind(chat) === "paperclip") {
    return <ClipPalAvatar size={size} />;
  }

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

/**
 * A group participant's photo, shown next to the first message of a run.
 *
 * With `onPress` the whole circle becomes the person's profile button and the
 * photo viewer stays out of the way; without it the photo keeps its own
 * full-screen behaviour (the profile sheet opens it from there).
 */
export const SenderAvatar = memo(function SenderAvatar({
  chatId,
  senderId,
  title,
  size = 28,
  enabled = true,
  enlarge = true,
  onPress,
}: {
  chatId: string;
  senderId: string;
  title: string;
  size?: number;
  enabled?: boolean;
  /** A group sender's photo opens full screen, like WhatsApp. */
  enlarge?: boolean;
  /** Tapping the avatar opens the sender's profile instead of the photo. */
  onPress?: () => void;
}) {
  const { t } = useI18n();
  const photo = (
    <Avatar
      cacheKey={`sender:${chatId}:${senderId}`}
      colorKey={senderId || title}
      uri={api.senderAvatarUri(chatId, senderId)}
      title={title}
      size={size}
      enabled={canFetchSenderAvatar(senderId, enabled)}
      enlarge={onPress ? false : enlarge}
    />
  );
  if (!onPress) return photo;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={t("a11y.openProfileLabel", { title })}
      accessibilityHint={t("a11y.opensMemberProfile")}
      onPress={onPress}
      hitSlop={4}
    >
      {photo}
    </Pressable>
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
