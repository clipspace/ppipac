/**
 * Headless handler for notification buttons when the app is not foreground.
 *
 * expo-notifications forwards a custom action response through
 * `ExpoHandlingDelegate.handleNotificationResponse`: when the app is not
 * foreground it runs registered TaskManager "remote-notification" tasks via
 * `FirebaseMessagingDelegate.runTaskManagerTasks`. Defining and registering
 * this task with `Notifications.registerTaskAsync` therefore wakes JS
 * headlessly for Reply / Mark as Read / Mute even when the app process was
 * killed. It stays out of the UI; default body taps still go through expo's
 * NotificationForwarderActivity and open the app normally.
 *
 * `push-bridge` handles the same response in a live backgrounded app; both
 * paths share `claimNotificationResponse` so only one executes it. When the
 * headless task wins while the app process is alive, the live listener skips
 * its cache refresh / Toast for Mute and Mark as Read; the server still gets
 * the action, only the immediate in-app feedback is omitted.
 */

import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import * as Notifications from "expo-notifications";

import { bytesToBase64, zeroize } from "@ppipac/client-core";

import { api, getApiBaseUrl, setApiBaseUrl, setApiToken } from "./api";
import { translateCurrent } from "./i18n/locales";
import { flushDraftSave, saveDraft } from "./local-prefs";
import {
  claimNotificationResponse,
  isAppUnlockedForNotifications,
} from "./notification-handled";
import {
  NOTIFICATION_ACTIONS,
  notificationResponseKey,
  planNotificationResponse,
  planReplySendOutcome,
} from "./notification-actions";
import { rememberPendingStep, rememberPendingPayloads } from "./notification-pending";
import {
  backgroundPlannerInput,
  parseBackgroundNotificationResponse,
} from "./notification-task-payload";
import {
  cacheSentNotificationMessage,
  extractNotificationPayloads,
  hasNotificationMessageTarget,
  seedFromPendingNotificationPayloads,
} from "./notification-seed";
import { CHANNEL_ID, dismissChatNotification } from "./push";
import { finishNotificationReply } from "./reply-confirmation";
import { clearChatNotification } from "./notification-thread";
import { openQuickDevice } from "./quick-unlock";
import { loadServerUrl, readSession } from "./settings";
import type { BetaMessage } from "./types";

export const BACKGROUND_NOTIFICATION_TASK = "ppipac-notification-response";

/**
 * Configure the API for a cold headless run and report whether the vault can
 * be treated as open. A live unlocked app sets the in-memory flag itself; a
 * cold start can only open a device-sealed quick-unlock key automatically.
 */
async function prepareHeadlessVault(): Promise<boolean> {
  try {
    const session = await readSession();
    const server = (await loadServerUrl()) ?? session?.serverUrl ?? null;
    if (!session || !server) return false;
    setApiBaseUrl(server);
    setApiToken(session.token);
    if (session.user.storage_mode !== "encrypted") return false;

    const vault = session.vault;
    if (!vault || vault.mode !== "encrypted") return false;
    const dek = await openQuickDevice(session.user.username, vault).catch(
      () => null,
    );
    if (!dek) return false;
    try {
      await api.unlock(bytesToBase64(dek));
      return true;
    } catch {
      return false;
    } finally {
      zeroize(dek);
    }
  } catch {
    return false;
  }
}

async function notifyReplyFailure(chatId: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "ppipac",
        body: translateCurrent("notifications.replyNotSent"),
        // Tapping the failure notice opens the chat, where the draft waits.
        data: { chat_id: chatId },
      },
      trigger: { channelId: CHANNEL_ID },
    });
  } catch {
    // No permission/channel: the draft is still saved for the next open.
  }
}

/** Execute one notification response without mounting React or navigating. */
export async function runBackgroundNotificationResponse(
  payload: unknown,
): Promise<void> {
  const response = parseBackgroundNotificationResponse(payload);
  if (!response || response.isDefaultAction) return;

  const key = notificationResponseKey({
    identifier: response.notificationId,
    date: response.notificationDate,
    action: response.action,
    userText: response.text,
    replyToken: response.replyToken,
  });
  if (!claimNotificationResponse(key)) return;

  // Clear the stored response right after claiming it: a network send can be
  // slow and a cold process restart would otherwise replay it with an empty
  // claim map. The deterministic reply client_id still protects a resend.
  const incomingPayloads = extractNotificationPayloads(payload).filter(
    hasNotificationMessageTarget,
  );
  try {
    if (incomingPayloads.length > 0) {
      // Persist before clearing so a locked/killed follow-up can seed the
      // incoming bubble as soon as the vault opens.
      await rememberPendingPayloads(incomingPayloads);
    }
  } catch {
    // Storage gone; the live response flow still handles an open app.
  }
  try {
    Notifications.clearLastNotificationResponse();
  } catch {
    // Older expo-notifications or no emitter module: nothing to clear.
  }

  const isReply = response.action === NOTIFICATION_ACTIONS.reply;
  try {
    const unlocked =
      isAppUnlockedForNotifications() || (await prepareHeadlessVault());
    if (unlocked && incomingPayloads.length > 0) {
      try {
        await seedFromPendingNotificationPayloads({
          activeChatId: null,
          apiBaseUrl: getApiBaseUrl(),
        });
      } catch {
        // Seed is best effort; the action below must still run.
      }
    }
    const steps = planNotificationResponse(
      backgroundPlannerInput(response, unlocked),
    );
    if (
      isReply &&
      response.chatId &&
      !steps.some((step) => step.type === "send" || step.type === "draft")
    ) {
      // Empty reply: clear the neutral placeholder, never claim success.
      await finishNotificationReply({
        chatId: response.chatId,
        token: response.replyToken,
        sent: false,
        title: response.title,
      });
    }
    for (const step of steps) {
      switch (step.type) {
        case "dismiss":
          // The native receiver already owns the reply slot; dismissing here
          // could cancel the neutral placeholder or a newer message banner.
          if (!isReply && response.notificationId) {
            await Notifications.dismissNotificationAsync(
              response.notificationId,
            ).catch(() => {});
          }
          break;
        case "send": {
          let sent = true;
          let saved: BetaMessage | null = null;
          try {
            saved = await api.sendMessage(step.chatId, {
              text: step.text,
              client_id: step.clientId,
            });
          } catch {
            sent = false;
          }
          if (sent && saved) {
            try {
              // Show my own reply instantly when the app is next opened,
              // reconciled with the later WS/sync echo by id/client_id.
              await cacheSentNotificationMessage(saved, {
                chatId: step.chatId,
                clientId: step.clientId,
                title: response.title,
                activeChatId: null,
              });
            } catch {
              // Cache seeding is best effort; the send itself succeeded.
            }
          }
          const outcome = planReplySendOutcome(step.chatId, step.text, sent);
          if (outcome.draft) {
            await saveDraft(outcome.draft.chatId, outcome.draft.text);
            await flushDraftSave();
          }
          await finishNotificationReply({
            chatId: step.chatId,
            token: response.replyToken,
            sent,
            title: response.title,
            text: sent ? outcome.notice : null,
          });
          if (!sent) {
            // Keep the chat reachable with its draft once the user unlocks.
            await rememberPendingStep({
              type: "queue-open-chat",
              chatId: step.chatId,
            });
            await notifyReplyFailure(step.chatId);
          }
          break;
        }
        case "draft":
          await saveDraft(step.chatId, step.text);
          await flushDraftSave();
          await finishNotificationReply({
            chatId: step.chatId,
            token: response.replyToken,
            sent: false,
            title: response.title,
          });
          await notifyReplyFailure(step.chatId);
          break;
        case "mark-read":
          await api.markRead(step.chatId).catch(() => {});
          await clearChatNotification(step.chatId);
          break;
        case "mute":
          try {
            await api.updateChat(step.chatId, { notification_level: "none" });
            await dismissChatNotification(step.chatId);
          } catch {
            // Locked/offline: nothing was changed.
          }
          break;
        case "mark-all-read":
          await api.markAllRead().catch(() => {});
          break;
        case "queue-open-chat":
        case "queue-chat-action":
        case "queue-route":
        case "queue-mark-all-read":
          await rememberPendingStep(step);
          break;
        case "open-chat":
        case "open-updates":
          // Headless actions never bring UI forward; opening is handled by
          // the next foreground launch or queued step above.
          break;
      }
    }
  } catch {
    // A headless run must never reject back into expo's task bridge.
  }
}

const taskAvailable =
  Platform.OS === "android" &&
  Boolean(requireOptionalNativeModule("ExpoTaskManager"));

if (taskAvailable) {
  // Defined at bundle scope because a killed-app headless run mounts no
  // components; `index.js` imports this module before expo-router.
  const TaskManager =
    require("expo-task-manager") as typeof import("expo-task-manager");
  TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async ({ data }) => {
    await runBackgroundNotificationResponse(data);
  });
  // Registration persists in TaskManager across launches and is idempotent.
  void Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch(
    () => {},
  );
}
