//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable } from "react-native";

import { api, getApiToken, getSessionGeneration } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { avatarRadius } from "@/lib/appearance-choices";
import { useAvatarShape } from "@/lib/appearance-extras";
import {
  avatarFailureRetryAfter,
  avatarRetryUri,
  canFetchSenderAvatar,
  chatAvatarCacheKey,
  chatAvatarVersion,
  isAvatarMissing,
  markAvatarFailure,
  senderAvatarCacheKey,
  subscribeAvatarFailures,
} from "@/lib/avatars";
import { chatAvatarKind } from "@/lib/clip-pal-avatar";
import { queryKeys, useCachedData } from "@/lib/query";
import type { BetaChat, ChatRow } from "@/lib/types";
import { useAvatarViewer, type AvatarRect, type ViewHandle } from "./avatar-viewer";
import { ClipPalAvatar } from "./clip-pal-avatar";
import { InitialsAvatar } from "./initials-avatar";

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
  // Avatars are tiny essential UI (`?s=64/128`): always render them, even on
  // cellular or with auto-download off, so expo-image can show cached copies
  // and fetch the small variant when needed.
  const allowed = enabled;
  const viewer = useAvatarViewer();
  /** Circle / rounded / square, live from Appearance; circle by default. */
  const shape = useAvatarShape();
  const circleRef = useRef<ViewHandle>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(
    () => !allowed || isAvatarMissing(cacheKey),
  );
  const failedRef = useRef(failed);
  failedRef.current = failed;

  // The header renders before the chat query resolves, so `enabled` can flip
  // from false to true; a failed request for the old key must not stick. A
  // versioned URI (group membership/name/photo changed) is also a new
  // resource, so retry it immediately instead of inheriting the old failure.
  // `allowed` only reflects whether the chat/sender source supports photos
  // (or an explicit caller opt-out), never the media data-saver policy.
  const avatarIdentity = useRef({ cacheKey, uri });
  useEffect(() => {
    const previous = avatarIdentity.current;
    avatarIdentity.current = { cacheKey, uri };
    setAttempt(0);
    if (!allowed) {
      setFailed(true);
      return;
    }
    const keyChanged = previous.cacheKey !== cacheKey;
    const uriChanged = previous.uri !== uri;
    if (keyChanged || uriChanged) {
      // Only a changed key without a changed URI consults that key's TTL; a
      // new versioned URI always tries once right away.
      setFailed(keyChanged && !uriChanged && isAvatarMissing(cacheKey));
      return;
    }
    setFailed(isAvatarMissing(cacheKey));
  }, [allowed, cacheKey, uri]);

  // Foreground / realtime ready / account updates forget stale failures; only
  // avatars that were actually showing initials retry then, so healthy photos
  // do not all refetch.
  useEffect(
    () =>
      subscribeAvatarFailures(() => {
        if (!failedRef.current) return;
        setAttempt((value) => value + 1);
        setFailed(!allowed || isAvatarMissing(cacheKey));
      }),
    [allowed, cacheKey],
  );

  // Retry once the bounded failure TTL expires. The avatar stays on initials
  // meanwhile, so a missing photo never loops on `onError`.
  useEffect(() => {
    if (!failed || !allowed) return;
    const remaining = avatarFailureRetryAfter(cacheKey);
    if (remaining <= 0) {
      setAttempt((value) => value + 1);
      setFailed(false);
      return;
    }
    const timer = setTimeout(() => {
      setAttempt((value) => value + 1);
      setFailed(false);
    }, remaining);
    return () => clearTimeout(timer);
  }, [allowed, cacheKey, failed]);

  const sourceUri = avatarRetryUri(uri, attempt);
  // `mediaHeaders()` reads the module token, so a rotated credential must
  // invalidate the memo even when the avatar URL itself is unchanged.
  const authToken = getApiToken();
  const authGeneration = getSessionGeneration();
  const headers = useMemo(
    () => api.mediaHeaders(),
    [sourceUri, authToken, authGeneration],
  );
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
        uri: sourceUri,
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
  }, [shape, size, sourceUri, title, viewer]);

  const handleAvatarError = useCallback(() => {
    markAvatarFailure(cacheKey);
    failedRef.current = true;
    setFailed(true);
  }, [cacheKey]);

  const photo = (
    <InitialsAvatar
      ref={circleRef}
      title={title}
      colorKey={colorKey}
      size={size}
      radius={avatarRadius(shape, size)}
      uri={failed ? null : sourceUri}
      headers={headers}
      onError={handleAvatarError}
    />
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
  const participants = useCachedData<{ id: string; name?: string | null }[]>([
    "chat-participants",
    chatId,
  ]);
  if (chatAvatarKind(chat) === "paperclip") {
    return <ClipPalAvatar size={size} />;
  }

  const version = chatAvatarVersion(chat, participants);
  return (
    <Avatar
      cacheKey={chatAvatarCacheKey(chatId, version, size)}
      colorKey={chatId}
      uri={api.chatAvatarUri(chatId, version, size)}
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
      cacheKey={senderAvatarCacheKey(chatId, senderId, size)}
      colorKey={senderId || title}
      uri={api.senderAvatarUri(chatId, senderId, size)}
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
