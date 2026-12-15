//Co-created by ai SubQ Savant 1.4
import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";

import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { saveDraft } from "@/lib/local-prefs";
import {
  NOTIFICATION_ACTIONS,
  chatIdFromNotification,
  getActiveChatForNotifications,
  registerPushToken,
} from "@/lib/push";

/** Mark as Read / Mute, once the vault is open and the API can be used. */
async function applyChatAction(chatId: string, action: string): Promise<void> {
  try {
    if (action === NOTIFICATION_ACTIONS.markRead) {
      await api.markRead(chatId);
    } else if (action === NOTIFICATION_ACTIONS.mute) {
      await api.updateChat(chatId, { muted: true });
    }
  } catch {
    // Offline or the chat is gone: the banner is already dismissed and the
    // reader can still do it in the chat.
  }
}

/**
 * Registers the FCM token once the vault opens, opens the right chat when a
 * notification is tapped, and handles the banner's Reply / Mark as Read /
 * Mute buttons. A tap or action that arrives while the vault is locked waits
 * for the unlock screen instead of being lost. Renders nothing.
 */
export function PushBridge() {
  const { status } = useAuth();
  const router = useRouter();
  const statusRef = useRef(status);
  const handled = useRef<string | null>(null);
  const pendingChat = useRef<string | null>(null);
  const pendingRoute = useRef<string | null>(null);
  const pendingActions = useRef<{ chatId: string; action: string }[]>([]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    if (status === "unlocked") void registerPushToken();
  }, [status]);

  useEffect(() => {
    const openChat = (chatId: string) => {
      router.push({ pathname: "/(app)/chat/[id]", params: { id: chatId } });
    };
    const openUpdates = () => {
      router.push({
        pathname: "/(app)/settings/[section]",
        params: { section: "device" },
      });
    };
    const open = (response: Notifications.NotificationResponse) => {
      // The listener and `getLastNotificationResponseAsync` can hand the same
      // response over twice; an action's text is part of its identity.
      const key = [
        response.notification.request.identifier,
        response.actionIdentifier,
        response.userText ?? "",
      ].join(":");
      if (handled.current === key) return;
      handled.current = key;
      // An action button does not dismiss the banner by itself.
      void Notifications.dismissNotificationAsync(
        response.notification.request.identifier,
      ).catch(() => {});

      const data = response.notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      if (data?.route === "updates") {
        // The short update notice: tapping it belongs in Settings, not in a
        // chat. A locked vault defers it like a chat tap.
        if (statusRef.current === "unlocked") openUpdates();
        else pendingRoute.current = "updates";
        return;
      }

      const chatId = chatIdFromNotification(response);
      if (!chatId) return;

      const action = response.actionIdentifier;
      if (action === Notifications.DEFAULT_ACTION_IDENTIFIER) {
        if (statusRef.current === "unlocked") openChat(chatId);
        else pendingChat.current = chatId;
        return;
      }

      if (action === NOTIFICATION_ACTIONS.reply) {
        const text = response.userText?.trim() ?? "";
        if (!text) return;
        if (
          statusRef.current === "unlocked" &&
          getActiveChatForNotifications() === chatId
        ) {
          // The reader is already in this conversation: send it like the
          // composer would, and fall back to a draft if that fails.
          void api.sendMessage(chatId, { text }).catch(() => saveDraft(chatId, text));
          return;
        }
        // Anywhere else the vault may be locked or the chat closed, so the
        // text becomes a draft the composer seeds when the chat opens.
        void saveDraft(chatId, text);
        if (statusRef.current === "unlocked") openChat(chatId);
        else pendingChat.current = chatId;
        return;
      }

      if (statusRef.current === "unlocked") {
        void applyChatAction(chatId, action);
      } else {
        pendingActions.current.push({ chatId, action });
      }
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener(open);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) open(response);
    });
    return () => subscription.remove();
  }, [router]);

  useEffect(() => {
    if (status !== "unlocked") return;
    const queued = pendingActions.current;
    pendingActions.current = [];
    for (const item of queued) void applyChatAction(item.chatId, item.action);
    if (pendingRoute.current === "updates") {
      pendingRoute.current = null;
      router.push({
        pathname: "/(app)/settings/[section]",
        params: { section: "device" },
      });
      return;
    }
    const chatId = pendingChat.current;
    if (!chatId) return;
    pendingChat.current = null;
    router.push({ pathname: "/(app)/chat/[id]", params: { id: chatId } });
  }, [router, status]);

  return null;
}
