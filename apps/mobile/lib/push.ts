//Co-created by ai DeepSeek V4.1 Flash 1017
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import { api } from "./api";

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

let currentToken: string | null = null;
let activeChatId: string | null = null;

/** Remember which chat is on screen so its own notifications stay quiet. */
export function setActiveChatForNotifications(chatId: string | null): void {
  activeChatId = chatId;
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

export { CHANNEL_ID };
