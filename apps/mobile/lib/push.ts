//Co-created by ai DeepSeek V4.1 Flash 1017
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import { api } from "./api";

const TOKEN_KEY = "ppipac.push.token";
const CHANNEL_ID = "messages";

let currentToken: string | null = null;

/** Show ppipac banners while the app is open, not only in the background. */
export function configureNotificationHandling(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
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
      vibrationPattern: [0, 180, 120, 180],
      lightColor: "#C9A227",
    });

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
