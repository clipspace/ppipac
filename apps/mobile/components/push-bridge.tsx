//Co-created by ai SubQ Savant 1.4
import { useEffect, useRef } from "react";
import { Platform, ToastAndroid } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";

import { openChatFromNotification } from "@/lib/chat-nav";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { normalizeChat } from "@/lib/beta";
import { translateCurrent } from "@/lib/i18n/locales";
import { saveDraft } from "@/lib/local-prefs";
import { upsertChatRow } from "@/lib/message-cache";
import {
  NOTIFICATION_ACTIONS,
  notificationResponseKey,
  planNotificationResponse,
  planReplySendOutcome,
  type NotificationStep,
} from "@/lib/notification-actions";
import {
  claimNotificationResponse,
  setAppUnlockedForNotifications,
} from "@/lib/notification-handled";
import { takePendingSteps } from "@/lib/notification-pending";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import type { ChatRow } from "@/lib/types";
import {
  chatIdFromNotification,
  dismissChatNotification,
  dismissMutedChatNotifications,
  getActiveChatForNotifications,
  registerPushToken,
} from "@/lib/push";

/** A short honest result, since a background action has no UI of its own. */
function notice(text: string): void {
  if (Platform.OS === "android") ToastAndroid.show(text, ToastAndroid.LONG);
}

/** Mark as Read / Mute, once the vault is open and the API can be used. */
async function applyChatAction(chatId: string, action: string): Promise<void> {
  try {
    if (action === NOTIFICATION_ACTIONS.markRead) {
      await api.markRead(chatId);
    } else if (action === NOTIFICATION_ACTIONS.mute) {
      const updated = normalizeChat(await api.updateChat(chatId, { muted: true }));
      if (updated) {
        queryClient.setQueryData(queryKeys.chat(updated.id), updated);
        queryClient.setQueryData<ChatRow[]>(queryKeys.chats, (current) =>
          current ? upsertChatRow(current, updated) : current,
        );
      }
      await dismissChatNotification(chatId);
      notice(translateCurrent("push.chatMuted"));
    }
  } catch {
    notice(
      translateCurrent(
        action === NOTIFICATION_ACTIONS.mute
          ? "push.muteFailed"
          : "push.markReadFailed",
      ),
    );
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
  /** Steps that need the vault, replayed by the unlock effect. */
  const queued = useRef<NotificationStep[]>([]);
  const chats = useCachedData<ChatRow[]>(queryKeys.chats);
  const mutedKey = (chats ?? [])
    .filter((row) => row.chat.muted)
    .map((row) => `${row.chat.id}\u0000${row.chat.title}`)
    .join("\u0001");

  useEffect(() => {
    statusRef.current = status;
    setAppUnlockedForNotifications(status === "unlocked");
  }, [status]);

  useEffect(() => {
    if (status === "unlocked") void registerPushToken();
  }, [status]);

  // A banner for a muted chat must not survive unlock or a sync: the server
  // cannot read the mute flag while the vault is locked.
  useEffect(() => {
    if (status !== "unlocked" || mutedKey === "") return;
    const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
    void dismissMutedChatNotifications(rows.map((row) => row.chat));
  }, [mutedKey, status]);

  useEffect(() => {
    const openUpdates = () => {
      router.push({
        pathname: "/(app)/settings/[section]",
        params: { section: "device" },
      });
    };

    const handle = async (response: Notifications.NotificationResponse) => {
      const identifier = response.notification.request.identifier;
      // The listener and `getLastNotificationResponseAsync` can hand the same
      // response over twice; its date, action and text identify it. The
      // headless task shares the same claim map in a live backgrounded app.
      const key = notificationResponseKey({
        identifier,
        date: response.notification.date,
        action: response.actionIdentifier,
        userText: response.userText,
      });
      if (!claimNotificationResponse(key)) return;

      const data = response.notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      const messageId =
        typeof data?.message_id === "string" && data.message_id.length > 0
          ? data.message_id
          : null;
      const steps = planNotificationResponse({
        action: response.actionIdentifier,
        isDefaultAction:
          response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER,
        chatId: chatIdFromNotification(response),
        text: response.userText ?? "",
        route: typeof data?.route === "string" ? data.route : null,
        notificationId: identifier,
        notificationDate: response.notification.date,
        messageId,
        unlocked: statusRef.current === "unlocked",
        activeChatId: getActiveChatForNotifications(),
      });

      for (const step of steps) {
        switch (step.type) {
          case "dismiss":
            // Ends the system's reply spinner. The native receiver usually
            // did this already; a failure here must not stop the rest.
            await Notifications.dismissNotificationAsync(identifier).catch(
              () => {},
            );
            break;
          case "open-chat":
            // The reader may have opened that conversation between planning
            // and running the steps; never stack a copy of it on top.
            if (getActiveChatForNotifications() === step.chatId) break;
            openChatFromNotification(router, step.chatId);
            break;
          case "open-updates":
            openUpdates();
            break;
          case "send": {
            let sent = true;
            try {
              await api.sendMessage(step.chatId, {
                text: step.text,
                client_id: step.clientId,
              });
            } catch {
              sent = false;
            }
            const outcome = planReplySendOutcome(
              step.chatId,
              step.text,
              sent,
            );
            if (outcome.draft) {
              await saveDraft(outcome.draft.chatId, outcome.draft.text);
            }
            if (sent) {
              // A summary or older banner can still be visible after the
              // native cancel; dismiss the chat's notification slot for sure.
              await dismissChatNotification(step.chatId);
            }
            notice(outcome.notice);
            break;
          }
          case "draft":
            await saveDraft(step.chatId, step.text);
            notice(translateCurrent("notifications.replyNotSent"));
            break;
          case "mark-read":
            await applyChatAction(step.chatId, NOTIFICATION_ACTIONS.markRead);
            break;
          case "mute":
            await applyChatAction(step.chatId, NOTIFICATION_ACTIONS.mute);
            break;
          case "mark-all-read":
            try {
              await api.markAllRead();
            } catch {
              notice(translateCurrent("push.markAllReadFailed"));
            }
            break;
          case "queue-open-chat":
            // Only the last chat the reader picked should open on unlock.
            queued.current = queued.current.filter(
              (item) => item.type !== "queue-open-chat",
            );
            queued.current.push(step);
            break;
          case "queue-chat-action":
          case "queue-route":
          case "queue-mark-all-read":
            queued.current.push(step);
            break;
        }
      }

      // Do not replay the same response on the next app start.
      try {
        Notifications.clearLastNotificationResponse();
      } catch {
        // Older expo-notifications: the `handled` key still covers this run.
      }
    };

    const subscription =
      Notifications.addNotificationResponseReceivedListener((response) => {
        void handle(response);
      });
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) void handle(response);
    });
    return () => subscription.remove();
  }, [router]);

  useEffect(() => {
    if (status !== "unlocked") return;
    const steps = queued.current;
    queued.current = [];
    const runQueuedStep = async (step: NotificationStep) => {
      if (step.type === "queue-open-chat") {
        if (getActiveChatForNotifications() !== step.chatId) {
          openChatFromNotification(router, step.chatId);
        }
      } else if (step.type === "queue-chat-action") {
        await applyChatAction(step.chatId, step.action);
      } else if (step.type === "queue-route") {
        router.push({
          pathname: "/(app)/settings/[section]",
          params: { section: step.route },
        });
      } else if (step.type === "queue-mark-all-read") {
        try {
          await api.markAllRead();
        } catch {
          notice(translateCurrent("push.markAllReadFailed"));
        }
      }
    };
    void (async () => {
      for (const step of steps) await runQueuedStep(step);
      // Steps saved by the headless task while the vault was killed/locked.
      const persisted = await takePendingSteps();
      for (const step of persisted) await runQueuedStep(step);
    })();
  }, [router, status]);

  return null;
}
