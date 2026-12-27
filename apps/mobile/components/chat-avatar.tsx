//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable } from "react-native";

import { api, getApiToken, getSessionGeneration } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { avatarRadius } from "@/lib/appearance-choices";
import { useAvatarShape } from "@/lib/appearance-extras";
import {
  avatarFailureRetryAfter,
  canFetchSenderAvatar,
  chatAvatarCacheKey,
  chatAvatarVersion,
  forgetAvatarFailure,
  isAvatarMissing,
  markAvatarFailure,
  senderAvatarCacheKey,
  subscribeAvatarFailures,
} from "@/lib/avatars";
import {
  avatarLoadUri,
  beginAvatarLoad,
  peekAvatarLoad,
  recordAvatarFailure,
  recordAvatarSuccess,
  resetAvatarLoad,
  resetAvatarLoadCycle,
  type AvatarLoadPlan,
} from "@/lib/avatar-load";
import { chatAvatarKind } from "@/lib/clip-pal-avatar";
import { queryKeys, useCachedData } from "@/lib/query";
import type { BetaChat, ChatRow } from "@/lib/types";
import { useAvatarViewer, type AvatarRect, type ViewHandle } from "./avatar-viewer";
import { ClipPalAvatar } from "./clip-pal-avatar";
import { InitialsAvatar } from "./initials-avatar";

type AvatarView = {
  phase: "load" | "wait" | "exhausted";
  attempt: number;
  waitMs: number;
};

function viewFromResult(cacheKey: string, plan: AvatarLoadPlan): AvatarView {
  if (plan.action === "wait") {
    return { phase: "wait", attempt: plan.attempt, waitMs: plan.waitMs };
  }
  if (plan.action === "exhausted") {
    return {
      phase: "exhausted",
      attempt: plan.attempt,
      waitMs: avatarFailureRetryAfter(cacheKey),
    };
  }
  return { phase: "load", attempt: plan.attempt, waitMs: 0 };
}

function initialAvatarView(cacheKey: string, allowed: boolean): AvatarView {
  if (!allowed) return { phase: "exhausted", attempt: 0, waitMs: 0 };
  const plan = peekAvatarLoad(cacheKey);
  if (isAvatarMissing(cacheKey)) {
    return {
      phase: "exhausted",
      attempt: plan.attempt,
      waitMs: avatarFailureRetryAfter(cacheKey),
    };
  }
  return viewFromResult(cacheKey, plan);
}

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
  const [view, setView] = useState<AvatarView>(() =>
    initialAvatarView(cacheKey, allowed),
  );
  const failed = !allowed || view.phase !== "load";
  const failedRef = useRef(failed);
  failedRef.current = failed;

  // The header renders before the chat query resolves, so `enabled` can flip
  // from false to true; a failed request for the old key must not stick. A
  // versioned URI (group membership/name/photo changed) is also a new
  // resource, so retry it immediately instead of inheriting the old failure.
  // `allowed` only reflects whether the chat/sender source supports photos
  // (or an explicit caller opt-out), never the media data-saver policy.
  const avatarIdentity = useRef({ cacheKey, uri, allowed });
  useEffect(() => {
    const previous = avatarIdentity.current;
    avatarIdentity.current = { cacheKey, uri, allowed };
    const keyChanged = previous.cacheKey !== cacheKey;
    const uriChanged = previous.uri !== uri;
    const allowedChanged = previous.allowed !== allowed;
    if (!keyChanged && !uriChanged && !allowedChanged) return;
    if (!allowed) {
      setView({ phase: "exhausted", attempt: 0, waitMs: 0 });
      return;
    }
    const freshlyEnabled = allowedChanged && !previous.allowed;
    if ((uriChanged && !keyChanged) || freshlyEnabled) {
      resetAvatarLoad(cacheKey);
    }
    if (freshlyEnabled) {
      forgetAvatarFailure(cacheKey);
    }
    const plan = peekAvatarLoad(cacheKey);
    const freshResource = uriChanged || freshlyEnabled;
    if (!freshResource && plan.action === "load" && isAvatarMissing(cacheKey)) {
      // Known missing key: wait on the durable failure TTL instead of
      // restarting a quick burst just because the component remounted.
      setView({
        phase: "exhausted",
        attempt: plan.attempt,
        waitMs: avatarFailureRetryAfter(cacheKey),
      });
      return;
    }
    setView(viewFromResult(cacheKey, plan));
  }, [allowed, cacheKey, uri]);

  // Foreground / realtime ready / account updates forget stale failures; only
  // avatars that were actually showing initials retry then, so healthy photos
  // do not all refetch. `clearAvatarFailures` already reset waiting module
  // state, so start the next cache-busted attempt immediately.
  useEffect(
    () =>
      subscribeAvatarFailures(() => {
        if (!failedRef.current || !allowed) return;
        failedRef.current = true;
        const result = beginAvatarLoad(cacheKey, Date.now());
        setView(viewFromResult(cacheKey, result));
      }),
    [allowed, cacheKey],
  );

  // Drive the module-level tracker. Attempts and backoff survive remounts and
  // list scrolls (only one cache-busted URL per attempt, shared across mounted
  // copies), the avatar keeps showing initials while waiting, and exhausted
  // quick retries rest on the durable failure TTL before starting a fresh
  // bounded cycle.
  useEffect(() => {
    if (!allowed) return;
    const now = Date.now();

    if (view.phase === "load") {
      // Idempotent once this attempt is in flight; joins a request another
      // mounted avatar started for the same URL.
      const result = beginAvatarLoad(cacheKey, now);
      if (result.action !== "load" || result.attempt !== view.attempt) {
        setView(viewFromResult(cacheKey, result));
      }
      return;
    }

    if (view.phase === "wait") {
      if (view.waitMs <= 0) {
        const result = beginAvatarLoad(cacheKey, now);
        setView(viewFromResult(cacheKey, result));
        return;
      }
      const timer = setTimeout(() => {
        const result = beginAvatarLoad(cacheKey, Date.now());
        setView(viewFromResult(cacheKey, result));
      }, view.waitMs);
      return () => clearTimeout(timer);
    }

    const remaining = avatarFailureRetryAfter(cacheKey);
    if (remaining <= 0) {
      // The remembered failure expired/was cleared: start a fresh bounded
      // cycle with the next cache-busting attempt counter.
      resetAvatarLoadCycle(cacheKey);
      const result = beginAvatarLoad(cacheKey, now);
      setView(viewFromResult(cacheKey, result));
      return;
    }
    const timer = setTimeout(() => {
      if (avatarFailureRetryAfter(cacheKey) > 0) {
        // A duplicate error refreshed the failure window; keep waiting.
        setView({
          phase: "exhausted",
          attempt: peekAvatarLoad(cacheKey).attempt,
          waitMs: avatarFailureRetryAfter(cacheKey),
        });
        return;
      }
      resetAvatarLoadCycle(cacheKey);
      const result = beginAvatarLoad(cacheKey, Date.now());
      setView(viewFromResult(cacheKey, result));
    }, remaining);
    return () => clearTimeout(timer);
  }, [allowed, cacheKey, view.phase, view.attempt, view.waitMs]);

  const sourceUri = avatarLoadUri(uri, view.attempt);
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

  const handleAvatarLoad = useCallback(() => {
    recordAvatarSuccess(cacheKey, view.attempt);
    forgetAvatarFailure(cacheKey);
    failedRef.current = false;
  }, [cacheKey, view.attempt]);

  const handleAvatarError = useCallback(() => {
    const now = Date.now();
    const outcome = recordAvatarFailure(cacheKey, view.attempt, now);
    if (outcome.final && !outcome.ignored) {
      markAvatarFailure(cacheKey, now);
    }
    failedRef.current = true;
    const plan = peekAvatarLoad(cacheKey, now);
    setView(viewFromResult(cacheKey, plan));
  }, [cacheKey, view.attempt]);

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
      onLoad={handleAvatarLoad}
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
  const cacheKey = chatAvatarCacheKey(chatId, version, size);
  return (
    <Avatar
      key={cacheKey}
      cacheKey={cacheKey}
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
  const cacheKey = senderAvatarCacheKey(chatId, senderId, size);
  const photo = (
    <Avatar
      key={cacheKey}
      cacheKey={cacheKey}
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
