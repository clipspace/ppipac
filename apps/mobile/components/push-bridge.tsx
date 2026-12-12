//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";

import { useAuth } from "@/lib/auth";
import { chatIdFromNotification, registerPushToken } from "@/lib/push";

/**
 * Registers the FCM token once the vault opens and opens the right chat when a
 * notification is tapped. A tap that arrives while the vault is locked waits
 * for the unlock screen instead of being lost. Renders nothing.
 */
export function PushBridge() {
  const { status } = useAuth();
  const router = useRouter();
  const statusRef = useRef(status);
  const handled = useRef<string | null>(null);
  const pendingChat = useRef<string | null>(null);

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
    const open = (response: Notifications.NotificationResponse) => {
      const chatId = chatIdFromNotification(response);
      if (!chatId) return;
      const key = response.notification.request.identifier;
      if (handled.current === key) return;
      handled.current = key;
      if (statusRef.current === "unlocked") {
        openChat(chatId);
      } else {
        pendingChat.current = chatId;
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
    const chatId = pendingChat.current;
    if (status !== "unlocked" || !chatId) return;
    pendingChat.current = null;
    router.push({ pathname: "/(app)/chat/[id]", params: { id: chatId } });
  }, [router, status]);

  return null;
}
