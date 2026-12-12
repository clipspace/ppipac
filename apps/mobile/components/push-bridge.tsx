//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useRef } from "react";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";

import { useAuth } from "@/lib/auth";
import { chatIdFromNotification, registerPushToken } from "@/lib/push";

/**
 * Registers the FCM token once the vault opens and opens the right chat when a
 * notification is tapped. Renders nothing.
 */
export function PushBridge() {
  const { status } = useAuth();
  const router = useRouter();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (status === "unlocked") void registerPushToken();
  }, [status]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse) => {
      const chatId = chatIdFromNotification(response);
      if (!chatId) return;
      const key = response.notification.request.identifier;
      if (handled.current === key) return;
      handled.current = key;
      router.push(`/(app)/chat/${chatId}`);
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener(open);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) open(response);
    });
    return () => subscription.remove();
  }, [router]);

  return null;
}
