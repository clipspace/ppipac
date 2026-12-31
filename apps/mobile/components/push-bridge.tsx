//Co-created by ai SubQ Savant 1.4
import { useEffect, useRef } from "react";
import { AppState, Platform, ToastAndroid } from "react-native";
import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";

import { openChatFromNotification, type ChatNavRouter } from "@/lib/chat-nav";
import { api, getApiBaseUrl, isLocked } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { normalizeChat } from "@/lib/beta";
import { translateCurrent } from "@/lib/i18n/locales";
import { flushDraftSave, readDraft, saveDraft } from "@/lib/local-prefs";
import { upsertChatRow } from "@/lib/message-cache";
import {
  NOTIFICATION_ACTIONS,
  notificationResponseKey,
  planNotificationResponse,
  planReplySendOutcome,
  type LockedChatTarget,
  type NotificationStep,
} from "@/lib/notification-actions";
import {
  claimNotificationResponse,
  setAppUnlockedForNotifications,
} from "@/lib/notification-handled";
import { takePendingSteps, rememberPendingPayloads } from "@/lib/notification-pending";
import {
  extractNotificationPayloads,
  hasNotificationMessageTarget,
  seedFromNotificationPayloads,
  seedFromPendingNotificationPayloads,
  seedLockedNotificationPayloads,
  cacheSentNotificationMessage,
} from "@/lib/notification-seed";
import {
  lockedChatFromData,
  REPLY_TOKEN_DATA_KEY,
} from "@/lib/notification-task-payload";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import {
  ackStaleReplyDrafts,
  finishNotificationReply,
  mergeStaleReplyDraft,
  peekStaleReplyDrafts,
  takeNativePendingNotificationMessages,
} from "@/lib/reply-confirmation";
import { clearChatNotification } from "@/lib/notification-thread";
import { syncDelta, updateChat } from "@/lib/sync";
import type { BetaMessage, ChatRow } from "@/lib/types";
import {
  chatIdFromNotification,
  dismissChatNotification,
  dismissLockedChatNotifications,
  dismissMutedChatNotifications,
  getActiveChatForNotifications,
  notificationPayloadsFromResponse,
  registerPushToken,
} from "@/lib/push";

/** A short honest result, since a background action has no UI of its own. */
function notice(text: string): void {
  if (Platform.OS === "android") ToastAndroid.show(text, ToastAndroid.LONG);
}

/** Full FCM payloads saved by the native receiver while the app was killed. */
function extractNativePendingPayloads() {
  return extractNotificationPayloads(
    takeNativePendingNotificationMessages(),
  ).filter(hasNotificationMessageTarget);
}

/**
 * Merge the native receiver's pending push payloads into the query cache.
 * Runs on unlock and when the app returns to the foreground; idempotent by
 * server message id, and locked-only entries stay queued for resolution.
 */
async function seedNativePendingMessages(): Promise<void> {
  try {
    const nativePayloads = extractNativePendingPayloads();
    if (nativePayloads.length === 0) return;
    const withChat = nativePayloads.filter((payload) => {
      const id = payload.chat_id;
      return typeof id === "string" && id.length > 0;
    });
    const unresolved = nativePayloads.filter((payload) => {
      const id = payload.chat_id;
      return !(typeof id === "string" && id.length > 0);
    });
    if (unresolved.length > 0) {
      await rememberPendingPayloads(unresolved);
    }
    if (withChat.length > 0) {
      await seedFromNotificationPayloads(withChat, {
        activeChatId: getActiveChatForNotifications(),
        apiBaseUrl: getApiBaseUrl(),
      });
    }
  } catch {
    // Missing native module or bad payload: unlock/foreground must still work.
  }
}

/** Mark as Read / Mute, once the vault is open and the API can be used. */
async function applyChatAction(chatId: string, action: string): Promise<void> {
  try {
    if (action === NOTIFICATION_ACTIONS.markRead) {
      await api.markRead(chatId);
      await clearChatNotification(chatId);
    } else if (action === NOTIFICATION_ACTIONS.mute) {
      const updated = normalizeChat(
        await api.updateChat(chatId, { notification_level: "none" }),
      );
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
 * Open the chat of a banner that arrived while the vault was locked. The
 * server stores the waiting messages before it answers, so the chat exists
 * even when this was the first message from that person. Returns false when the
 * server is still locked and the tap has to wait for the unlock.
 */
async function openLockedChat(
  router: ChatNavRouter,
  target: LockedChatTarget,
): Promise<boolean> {
  try {
    const chat = normalizeChat(
      await api.resolveChat(target.remoteId, target.accountId),
    );
    if (!chat) return true;
    updateChat(chat);
    try {
      // A locked-vault banner had no chat/message id; seed its remembered
      // payload against the resolved chat id before opening the thread.
      await seedLockedNotificationPayloads(chat.id, target, {
        activeChatId: getActiveChatForNotifications(),
        apiBaseUrl: getApiBaseUrl(),
      });
    } catch {
      // The seed is an optimisation; opening the chat still works.
    }
    if (getActiveChatForNotifications() !== chat.id) {
      openChatFromNotification(router, chat.id);
    }
    void dismissLockedChatNotifications(target);
  } catch (cause) {
    if (isLocked(cause)) return false;
    // Unknown chat, or a server without this route: the inbox still catches up.
    void syncDelta().catch(() => undefined);
  }
  return true;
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

    /** Only the last chat the reader picked should open on unlock. */
    const queueOpen = (step: NotificationStep) => {
      queued.current = queued.current.filter(
        (item) =>
          item.type !== "queue-open-chat" && item.type !== "queue-resolve-chat",
      );
      queued.current.push(step);
    };

    const handle = async (response: Notifications.NotificationResponse) => {
      const identifier = response.notification.request.identifier;
      const data = response.notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      const extractedPayloads = notificationPayloadsFromResponse(response);
      const payloadData = extractedPayloads[0] ?? data;
      const messageId =
        typeof payloadData?.message_id === "string" &&
        payloadData.message_id.length > 0
          ? payloadData.message_id
          : null;
      const chatId =
        typeof payloadData?.chat_id === "string" && payloadData.chat_id.length > 0
          ? payloadData.chat_id
          : chatIdFromNotification(response);
      const title =
        typeof response.notification.request.content.title === "string"
          ? response.notification.request.content.title
          : typeof payloadData?.title === "string"
            ? payloadData.title
            : null;
      const isReply = response.actionIdentifier === NOTIFICATION_ACTIONS.reply;
      const replyTokenValue = payloadData?.[REPLY_TOKEN_DATA_KEY] ?? data?.[REPLY_TOKEN_DATA_KEY];
      const replyToken =
        typeof replyTokenValue === "string" && replyTokenValue.length > 0
          ? replyTokenValue
          : null;
      // The listener and `getLastNotificationResponseAsync` can hand the same
      // response over twice; its date, action, text and per-reply token
      // identify it. The headless task shares the same claim map in a live
      // backgrounded app. Including the token keeps two new identical replies
      // on one rebuilt banner distinct while replaying one still dedupes.
      const key = notificationResponseKey({
        identifier,
        date: response.notification.date,
        action: response.actionIdentifier,
        userText: response.userText,
        replyToken,
      });
      if (!claimNotificationResponse(key)) return;

      const unlockedNow = statusRef.current === "unlocked";
      const steps = planNotificationResponse({
        action: response.actionIdentifier,
        isDefaultAction:
          response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER,
        chatId,
        lockedChat: lockedChatFromData(payloadData),
        text: response.userText ?? "",
        route: typeof payloadData?.route === "string" ? payloadData.route : null,
        notificationId: identifier,
        notificationDate: response.notification.date,
        messageId,
        replyToken,
        unlocked: unlockedNow,
        activeChatId: getActiveChatForNotifications(),
      });

      // Extract and retain/seed the full FCM payload before clearing the
      // native response. The chat screen then paints the notification's
      // message immediately instead of waiting for `/messages` or `/sync`.
      try {
        const payloads = extractedPayloads.filter(
          hasNotificationMessageTarget,
        );
        if (payloads.length > 0) {
          if (unlockedNow) {
            await seedFromNotificationPayloads(payloads, {
              activeChatId: getActiveChatForNotifications(),
              apiBaseUrl: getApiBaseUrl(),
            });
            // Locked-vault banners have no chat_id yet: keep them until
            // `openLockedChat` resolves the conversation after unlock.
            const unresolved = payloads.filter((payload) => {
              const id = payload.chat_id;
              return !(typeof id === "string" && id.length > 0);
            });
            if (unresolved.length > 0) {
              await rememberPendingPayloads(unresolved);
            }
          } else {
            await rememberPendingPayloads(payloads);
          }
        }
      } catch {
        // Seeding is best effort; notification actions still have to run.
      }

      // Clear after extracting/seeding so a process kill during the network
      // send cannot replay this response on the next launch.
      try {
        Notifications.clearLastNotificationResponse();
      } catch {
        // Older expo-notifications: the `handled` key still covers this run.
      }

      if (
        isReply &&
        chatId &&
        !steps.some((step) => step.type === "send" || step.type === "draft")
      ) {
        // Empty reply: clear the neutral placeholder, never claim success.
        await finishNotificationReply({
          chatId,
          token: replyToken,
          sent: false,
          title,
        });
      }

      for (const step of steps) {
        switch (step.type) {
          case "dismiss":
            // The native receiver already owns the reply slot; dismissing by
            // identifier here could cancel the placeholder or a newer banner.
            if (!isReply) {
              await Notifications.dismissNotificationAsync(identifier).catch(
                () => {},
              );
            }
            break;
          case "open-chat":
            // The reader may have opened that conversation between planning
            // and running the steps; never stack a copy of it on top.
            if (getActiveChatForNotifications() === step.chatId) break;
            openChatFromNotification(router, step.chatId);
            break;
          case "resolve-chat":
            // The app can believe it is open after a server restart; the
            // refusal shows the unlock screen and the tap waits behind it.
            if (!(await openLockedChat(router, step))) {
              queueOpen({ ...step, type: "queue-resolve-chat" });
            }
            break;
          case "open-updates":
            openUpdates();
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
                await cacheSentNotificationMessage(saved, {
                  chatId: step.chatId,
                  clientId: step.clientId,
                  title,
                  activeChatId: getActiveChatForNotifications(),
                });
              } catch {
                // Cache seeding is best effort; the send itself succeeded.
              }
            }
            const outcome = planReplySendOutcome(
              step.chatId,
              step.text,
              sent,
            );
            if (outcome.draft) {
              await saveDraft(outcome.draft.chatId, outcome.draft.text);
              await flushDraftSave();
            }
            await finishNotificationReply({
              chatId: step.chatId,
              token: replyToken,
              sent,
              title,
              text: sent ? outcome.notice : null,
            });
            notice(outcome.notice);
            break;
          }
          case "draft":
            await saveDraft(step.chatId, step.text);
            await flushDraftSave();
            await finishNotificationReply({
              chatId: step.chatId,
              token: replyToken,
              sent: false,
              title,
            });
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
          case "queue-resolve-chat":
            queueOpen(step);
            break;
          case "queue-chat-action":
          case "queue-route":
          case "queue-mark-all-read":
            queued.current.push(step);
            break;
        }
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

  // Recover inline replies whose cached PendingIntent lost its notification
  // payload: native saved the text and keeps it until we acknowledge it after
  // the draft is persisted. Never overwrite an existing user draft; append the
  // stale text on a new line (idempotent across a crash before ack).
  useEffect(() => {
    if (status !== "unlocked") return;
    const reconcile = async () => {
      const stale = await peekStaleReplyDrafts();
      if (stale.length === 0) return;
      const persisted: typeof stale = [];
      for (const item of stale) {
        try {
          const existing = await readDraft(item.chatId);
          await saveDraft(item.chatId, mergeStaleReplyDraft(existing, item.text));
          await flushDraftSave();
          persisted.push(item);
        } catch {
          // Leave the native entry pending so the next reconcile retries it.
        }
      }
      if (persisted.length === 0) return;
      await ackStaleReplyDrafts(persisted.map((item) => item.id));
      for (const item of persisted) {
        if (getActiveChatForNotifications() !== item.chatId) {
          openChatFromNotification(router, item.chatId);
        }
      }
    };
    void reconcile();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void reconcile();
        void seedNativePendingMessages();
      }
    });
    return () => subscription.remove();
  }, [router, status]);

  useEffect(() => {
    if (status !== "unlocked") return;
    const steps = queued.current;
    queued.current = [];
    const runQueuedStep = async (step: NotificationStep) => {
      if (step.type === "queue-open-chat") {
        if (getActiveChatForNotifications() !== step.chatId) {
          openChatFromNotification(router, step.chatId);
        }
      } else if (step.type === "queue-resolve-chat") {
        if (!(await openLockedChat(router, step))) queued.current.push(step);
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
      // Payloads saved natively while the app process was killed (optional
      // newer APK). Older APKs return an empty list.
      await seedNativePendingMessages();
      // Seed any payload remembered while the vault was locked before queued
      // open steps navigate to the chat.
      try {
        await seedFromPendingNotificationPayloads({
          activeChatId: getActiveChatForNotifications(),
          apiBaseUrl: getApiBaseUrl(),
        });
      } catch {
        // Best effort.
      }
      for (const step of steps) await runQueuedStep(step);
      // Steps saved by the headless task while the vault was killed/locked.
      const persisted = await takePendingSteps();
      for (const step of persisted) await runQueuedStep(step);
      try {
        await seedFromPendingNotificationPayloads({
          activeChatId: getActiveChatForNotifications(),
          apiBaseUrl: getApiBaseUrl(),
        });
      } catch {
        // Best effort.
      }
    })();
  }, [router, status]);

  return null;
}
