//Co-created by ai DeepSeek V4.1 Flash 1017
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import { api } from "./api";
import { kv } from "./kv";
import { shouldNotifyUpdate, updateNoticeBody } from "./update-notice";

const TOKEN_KEY = "ppipac.push.token";

/**
 * Versioned because Android never lets a channel's sound change once it
 * exists: `messages` (0.5.0) played the system sound, `messages-v2` plays
 * `blub`. The native builder in `plugins/android/MessageNotificationService.kt`
 * posts to the same id.
 */
const CHANNEL_ID = "messages-v2";
const RETIRED_CHANNEL_ID = "messages";
/** `res/raw/blub`, copied at prebuild by `plugins/with-message-notifications`. */
const SOUND = "blub";

/**
 * The buttons the native builder attaches to a message banner. The ids are
 * shared with `plugins/android/MessageNotificationService.kt`; the category is
 * registered for locally presented notifications too.
 */
export const NOTIFICATION_ACTIONS = {
  reply: "ppipac-reply",
  markRead: "ppipac-mark-read",
  mute: "ppipac-mute",
} as const;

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
      name: "Messages",
      importance: Notifications.AndroidImportance.HIGH,
      sound: SOUND,
      vibrationPattern: [0, 180, 120, 180],
      lightColor: "#C9A227",
    });
    // The 0.5.0 channel cannot be changed in place; drop it so Settings shows
    // one message channel with the new sound.
    await Notifications.deleteNotificationChannelAsync(RETIRED_CHANNEL_ID).catch(
      () => {},
    );

    // Same three buttons the native builder attaches; a local notification
    // that names this category gets them without any Kotlin.
    await Notifications.setNotificationCategoryAsync(CATEGORY_ID, [
      {
        identifier: NOTIFICATION_ACTIONS.reply,
        buttonTitle: "Reply",
        textInput: { submitButtonTitle: "Send", placeholder: "Message" },
      },
      {
        identifier: NOTIFICATION_ACTIONS.markRead,
        buttonTitle: "Mark as Read",
      },
      { identifier: NOTIFICATION_ACTIONS.mute, buttonTitle: "Mute" },
    ]).catch(() => {});

    const token = await Notifications.getDevicePushTokenAsync();
    const value = typeof token.data === "string" ? token.data : null;
    if (!value) return;
    currentToken = value;
    await SecureStore.setItemAsync(TOKEN_KEY, value).catch(() => {});
    await api.registerPushToken(value);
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

/** A chat id from an FCM payload, if it looks like one. */
export function chatIdFromNotification(
  response: Notifications.NotificationResponse,
): string | null {
  const data = response.notification.request.content.data as
    | Record<string, unknown>
    | undefined;
  const chatId = data?.chat_id;
  return typeof chatId === "string" && chatId.length > 0 ? chatId : null;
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
      name: "Updates",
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
