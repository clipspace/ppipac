//Co-created by ai DeepSeek V4.1 Flash 1017
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import { api } from "./api";
import { getActiveLocale, translateCurrent } from "./i18n/locales";
import { kv } from "./kv";
import {
  NOTIFICATION_ACTIONS,
  type LockedChatTarget,
} from "./notification-actions";
import {
  extractNotificationPayloads,
  type NotificationPayload,
} from "./notification-seed";
import { lockedChatFromData } from "./notification-task-payload";
import { shouldNotifyUpdate, updateNoticeBody } from "./update-notice";

const TOKEN_KEY = "ppipac.push.token";

/**
 * Versioned because Android never lets a channel's sound change once it
 * exists: `messages` (0.5.0) and `messages-v2` (the custom `blub` sound) are
 * retired in favour of a channel with the normal system notification sound.
 * The native builder in `plugins/android/MessageNotificationService.kt` posts
 * to the same id.
 */
const CHANNEL_ID = "messages-v3";
const RETIRED_CHANNEL_IDS = ["messages", "messages-v2"];

/**
 * The buttons the native builder attaches to a message banner. The ids live in
 * `notification-actions.ts` (shared with `MessageNotificationService.kt`); the
 * category below is registered for locally presented notifications too.
 */
export { NOTIFICATION_ACTIONS };

const CATEGORY_ID = "ppipac-message";

let currentToken: string | null = null;
let activeChatId: string | null = null;

/** Remember which chat is on screen so its own notifications stay quiet. */
export function setActiveChatForNotifications(chatId: string | null): void {
  activeChatId = chatId;
}

/** The chat the reader is looking at, for inline replies. */
export function getActiveChatForNotifications(): string | null {
  return activeChatId;
}

/** Show ppipac banners while the app is open, except for the open chat. */
export function configureNotificationHandling(): void {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      const visible =
        typeof data?.chat_id === "string" && data.chat_id === activeChatId;
      return {
        shouldShowBanner: !visible,
        shouldShowList: !visible,
        shouldPlaySound: !visible,
        shouldSetBadge: false,
      };
    },
  });
}

async function readStoredToken(): Promise<string | null> {
  if (currentToken) return currentToken;
  try {
    currentToken = await SecureStore.getItemAsync(TOKEN_KEY);
    return currentToken;
  } catch {
    return null;
  }
}

/**
 * Ask for permission, fetch the FCM registration token and register it with
 * the signed-in account. Safe to call on every unlock; the server upserts.
 */
export async function registerPushToken(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const permission = await Notifications.getPermissionsAsync();
    let status = permission.status;
    if (status !== "granted") {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== "granted") return;

    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: translateCurrent("push.channelMessages"),
      importance: Notifications.AndroidImportance.HIGH,
      // No `sound`: omitting it keeps the system default notification sound.
      // `sound: null` would make the channel silent.
      vibrationPattern: [0, 180, 120, 180],
      lightColor: "#C9A227",
    });
    // The old channels cannot be changed in place; drop them so Settings shows
    // one message channel with the normal system sound.
    for (const id of RETIRED_CHANNEL_IDS) {
      await Notifications.deleteNotificationChannelAsync(id).catch(() => {});
    }

    // Same three buttons the native builder attaches; a local notification
    // that names this category gets them without any Kotlin.
    await Notifications.setNotificationCategoryAsync(CATEGORY_ID, [
      {
        identifier: NOTIFICATION_ACTIONS.reply,
        buttonTitle: translateCurrent("push.actionReply"),
        textInput: {
          submitButtonTitle: translateCurrent("push.actionSend"),
          placeholder: translateCurrent("push.placeholderMessage"),
        },
      },
      {
        identifier: NOTIFICATION_ACTIONS.markRead,
        buttonTitle: translateCurrent("push.actionMarkRead"),
      },
      {
        identifier: NOTIFICATION_ACTIONS.mute,
        buttonTitle: translateCurrent("push.actionMute"),
      },
    ]).catch(() => {});

    const token = await Notifications.getDevicePushTokenAsync();
    const value = typeof token.data === "string" ? token.data : null;
    if (!value) return;
    currentToken = value;
    await SecureStore.setItemAsync(TOKEN_KEY, value).catch(() => {});
    await api.registerPushToken(value, getActiveLocale());
  } catch {
    // No Play services, a dev client, or push disabled on the server: the app
    // still works, it just does not get native notifications.
  }
}

/** Remove this phone from the account on sign-out. Best effort. */
export async function unregisterPushToken(): Promise<void> {
  const token = await readStoredToken();
  if (!token) return;
  try {
    await api.unregisterPushToken(token);
  } catch {
    // The session may already be gone; the server prunes dead tokens anyway.
  }
  currentToken = null;
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
}

/**
 * Full FCM data carried by a notification response (including a native
 * `expoNotification.data` wrapper when present). Extracted before the response
 * is cleared so the chat/message cache can show the message immediately.
 */
export function notificationPayloadsFromResponse(
  response: Notifications.NotificationResponse,
): NotificationPayload[] {
  return extractNotificationPayloads(response);
}

/** A chat id from an FCM payload, if it looks like one. */
export function chatIdFromNotification(
  response: Notifications.NotificationResponse,
): string | null {
  for (const payload of notificationPayloadsFromResponse(response)) {
    const chatId = payload.chat_id;
    if (typeof chatId === "string" && chatId.length > 0) return chatId;
  }
  return null;
}

/**
 * Remove a chat's banner from the shade (best effort).
 *
 * The Android builder tags each conversation's child with `tag = chat_id`, so
 * `dismissNotificationAsync(chat_id)` matches it. A second pass by data
 * `chat_id` catches any banner expo stored under another identifier.
 */
export async function dismissChatNotification(chatId: string): Promise<void> {
  if (!chatId) return;
  await Notifications.dismissNotificationAsync(chatId).catch(() => {});
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const notification of presented) {
      const data = notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      if (data?.chat_id !== chatId) continue;
      await Notifications.dismissNotificationAsync(
        notification.request.identifier,
      ).catch(() => {});
    }
  } catch {
    // No permission or unsupported platform: dismissal is best effort.
  }
}

/** Remove every "unlock to read" banner of a chat that is now open. */
export async function dismissLockedChatNotifications(
  target: LockedChatTarget,
): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const notification of presented) {
      const found = lockedChatFromData(notification.request.content.data);
      if (
        found?.remoteId !== target.remoteId ||
        found.accountId !== target.accountId
      ) {
        continue;
      }
      await Notifications.dismissNotificationAsync(
        notification.request.identifier,
      ).catch(() => {});
    }
  } catch {
    // No permission or unsupported platform: dismissal is best effort.
  }
}

/**
 * Dismiss any banner belonging to a muted chat. Called after unlock and when
 * the chat list changes, because a banner posted while the vault was locked
 * could not be checked against the mute flag on the server. A banner without
 * a `chat_id` (the locked-vault path) falls back to matching the chat title.
 */
export async function dismissMutedChatNotifications(
  chats: ReadonlyArray<{
    id: string;
    title: string;
    muted?: boolean | null;
  }>,
): Promise<void> {
  const muted = chats.filter((chat) => chat.muted);
  if (muted.length === 0) return;
  const ids = new Set(muted.map((chat) => chat.id));
  const titles = new Set(
    muted
      .map((chat) => chat.title.trim().toLowerCase())
      .filter((title) => title.length > 0),
  );
  for (const id of ids) {
    await Notifications.dismissNotificationAsync(id).catch(() => {});
  }
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const notification of presented) {
      const data = notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      const chatId = typeof data?.chat_id === "string" ? data.chat_id : null;
      const title =
        typeof notification.request.content.title === "string"
          ? notification.request.content.title.trim().toLowerCase()
          : "";
      const matches = chatId
        ? ids.has(chatId)
        : title.length > 0 && titles.has(title);
      if (!matches) continue;
      await Notifications.dismissNotificationAsync(
        notification.request.identifier,
      ).catch(() => {});
    }
  } catch {
    // No permission or unsupported platform: dismissal is best effort.
  }
}

/* ---------------------------------------------------------------- updates */

/** Quiet channel for update notices; never the message channel. */
const UPDATE_CHANNEL_ID = "updates";
/** The last announced update id, so a dismissal is not re-posted. */
const UPDATE_NOTIFIED_KEY = "ppipac.update.notified";

let lastNotified: string | null | undefined;
let noticeQueue: Promise<void> = Promise.resolve();

/**
 * Post one short local notice for an update, at most once per update id.
 *
 * `autoUpdate` mirrors the "Automatic updates" preference: when it is off
 * nothing is posted, and the in-app sheet still shows the state. The id is
 * persisted in the key-value store, so neither a restart nor a dismissed
 * banner brings the same notice back; a newer update has a new id.
 */
export function notifyUpdate(
  kind: "available" | "ready",
  id: string | null,
  autoUpdate: boolean,
): Promise<void> {
  // Serialized: the APK check and the OTA check can finish in the same tick,
  // and both read-modify-write the same remembered id.
  noticeQueue = noticeQueue.then(
    () => postUpdateNotice(kind, id, autoUpdate),
    () => postUpdateNotice(kind, id, autoUpdate),
  );
  return noticeQueue;
}

async function postUpdateNotice(
  kind: "available" | "ready",
  id: string | null,
  autoUpdate: boolean,
): Promise<void> {
  try {
    if (lastNotified === undefined) lastNotified = await kv.getItem(UPDATE_NOTIFIED_KEY);
    if (!shouldNotifyUpdate({ autoUpdate, id, lastNotified })) return;
    await Notifications.setNotificationChannelAsync(UPDATE_CHANNEL_ID, {
      name: translateCurrent("push.channelUpdates"),
      importance: Notifications.AndroidImportance.LOW,
      sound: null,
      enableVibrate: false,
      vibrationPattern: null,
      lightColor: "#C9A227",
    });
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "ppipac",
        body: updateNoticeBody(kind),
        // The response listener opens Settings → This device on a tap.
        data: { route: "updates" },
      },
      // Channel-aware trigger: deliver immediately on the quiet channel.
      trigger: { channelId: UPDATE_CHANNEL_ID },
    });
    if (id) {
      lastNotified = id;
      await kv.setItem(UPDATE_NOTIFIED_KEY, id).catch(() => {});
    }
  } catch {
    // No permission or no storage: the update check itself must keep working.
  }
}

export { CHANNEL_ID };
