/**
 * Extract the response fields from the raw payload expo's TaskManager hands a
 * background notification task. The payload is the native `NotificationResponse`
 * bundle: `{ actionIdentifier, userText?, notification: { date, request: { identifier, content: { data } } } }`.
 */

import type {
  LockedChatTarget,
  NotificationResponseInput,
} from "./notification-actions";

const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT";
/** Data key carrying the native reply token (mirrors MessageNotificationService.kt). */
export const REPLY_TOKEN_DATA_KEY = "ppipac_reply_token";

export interface BackgroundNotificationResponse {
  action: string;
  isDefaultAction: boolean;
  chatId: string | null;
  text: string;
  route: string | null;
  notificationId: string;
  notificationDate: number | string | null;
  messageId: string | null;
  title: string | null;
  replyToken: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The chat a locked-vault banner names, from its FCM data. */
export function lockedChatFromData(value: unknown): LockedChatTarget | null {
  const data = asRecord(value);
  const remoteId = nonEmptyString(data?.chat_ref);
  if (!remoteId) return null;
  return { remoteId, accountId: nonEmptyString(data?.chat_ref_account) };
}

export function parseBackgroundNotificationResponse(
  payload: unknown,
): BackgroundNotificationResponse | null {
  const root = asRecord(payload);
  if (!root) return null;
  // A remote-message payload has no actionIdentifier; only responses are ours.
  const action = nonEmptyString(root.actionIdentifier);
  if (!action) return null;

  const notification = asRecord(root.notification);
  const request = asRecord(notification?.request);
  const content = asRecord(request?.content);
  const data = asRecord(content?.data);

  const date = notification?.date;
  return {
    action,
    isDefaultAction: action === DEFAULT_ACTION,
    chatId: nonEmptyString(data?.chat_id),
    text: typeof root.userText === "string" ? root.userText : "",
    route: nonEmptyString(data?.route),
    notificationId: nonEmptyString(request?.identifier) ?? "",
    notificationDate:
      typeof date === "number" || typeof date === "string" ? date : null,
    messageId: nonEmptyString(data?.message_id),
    title: nonEmptyString(content?.title),
    replyToken: nonEmptyString(data?.[REPLY_TOKEN_DATA_KEY]),
  };
}

/** Build the planner input the same way `push-bridge` does for a live tap. */
export function backgroundPlannerInput(
  response: BackgroundNotificationResponse,
  unlocked: boolean,
): NotificationResponseInput {
  return {
    action: response.action,
    isDefaultAction: response.isDefaultAction,
    chatId: response.chatId,
    text: response.text,
    route: response.route,
    notificationId: response.notificationId,
    notificationDate: response.notificationDate,
    messageId: response.messageId,
    replyToken: response.replyToken,
    unlocked,
    // A headless action has no foreground chat screen; only the unlocked app
    // path needs the active chat and that comes through the live listener.
    activeChatId: null,
  };
}
