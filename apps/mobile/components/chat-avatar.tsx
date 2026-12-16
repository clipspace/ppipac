//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";

import { api } from "@/lib/api";
import { avatarRadius } from "@/lib/appearance-choices";
import { useAvatarShape } from "@/lib/appearance-extras";
import { chatAvatarKind } from "@/lib/clip-pal-avatar";
import { colorForKey, initials } from "@/lib/format";
import { queryKeys, useCachedData } from "@/lib/query";
import { colors, fonts } from "@/lib/theme";
import type { BetaChat, ChatRow } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { useAvatarViewer, type AvatarRect, type ViewHandle } from "./avatar-viewer";

// A source without profile-photo support would otherwise retry on every mount.
const knownMissing = new Set<string>();

// Bundled at build time, so clip pal's picture needs no network or auth.
const CLIP_PAL_AVATAR = require("../assets/clip-pal.png");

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
  localImage,
  enlarge = false,
}: {
  cacheKey: string;
  colorKey: string;
  uri: string;
  title: string;
  size: number;
  enabled: boolean;
  /** A bundled picture (clip pal) that overrides the remote photo. */
  localImage?: number;
  enlarge?: boolean;
}) {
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

  const hasLocalImage = localImage !== undefined;
  const backgroundColor =
    failed && !hasLocalImage ? colorForKey(colorKey) : colors.raised;
  // A bundled asset has no full-screen uri to zoom into.
  const canEnlarge = enlarge && !failed && !hasLocalImage && viewer !== null;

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
      {hasLocalImage ? (
        <Image
          source={localImage}
          style={{ width: size, height: size }}
          contentFit="cover"
          accessibilityIgnoresInvertColors
        />
      ) : failed ? (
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
  const localImage =
    chatAvatarKind(chat) === "clipPal" ? CLIP_PAL_AVATAR : undefined;

  return (
    <Avatar
      cacheKey={`chat:${chatId}`}
      colorKey={chatId}
      uri={api.chatAvatarUri(chatId)}
      title={title}
      size={size}
      enabled={enabled}
      localImage={localImage}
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
  const photo = (
    <Avatar
      cacheKey={`sender:${chatId}:${senderId}`}
      colorKey={senderId || title}
      uri={api.senderAvatarUri(chatId, senderId)}
      title={title}
      size={size}
      enabled={enabled && senderId.includes("@")}
      enlarge={onPress ? false : enlarge}
    />
  );
  if (!onPress) return photo;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`${title}. Open profile`}
      accessibilityHint="Opens this member's profile and number"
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
