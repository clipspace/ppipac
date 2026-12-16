/**
 * What a notification button should do, as data.
 *
 * Android hands the response to JS after the user taps Reply / Mark as Read /
 * Mute (or the banner itself). The decision - send, save a draft, open the
 * chat, queue until the vault is unlocked - is pure so the whole matrix can be
 * tested without a device; `push-bridge` only executes the steps.
 *
 * Every plan starts with `dismiss`. On Android the inline reply leaves a
 * progress spinner in the notification until the app cancels or updates it,
 * so even an empty reply or an unknown action must dismiss the banner. The
 * native receiver already cancels it in most cases; this is the JS half.
 */

/** Action ids shared with `plugins/android/MessageNotificationService.kt`. */
export const NOTIFICATION_ACTIONS = {
  reply: "ppipac-reply",
  markRead: "ppipac-mark-read",
  mute: "ppipac-mute",
  markAllRead: "ppipac-mark-all-read",
} as const;

export type NotificationAction =
  (typeof NOTIFICATION_ACTIONS)[keyof typeof NOTIFICATION_ACTIONS];

export type NotificationStep =
  | { type: "dismiss" }
  | { type: "open-chat"; chatId: string }
  | { type: "open-updates" }
  | { type: "send"; chatId: string; text: string }
  | { type: "draft"; chatId: string; text: string }
  | { type: "mark-read"; chatId: string }
  | { type: "mute"; chatId: string }
  | { type: "mark-all-read" }
  | { type: "queue-open-chat"; chatId: string }
  | { type: "queue-chat-action"; chatId: string; action: string }
  | { type: "queue-route"; route: "updates" }
  | { type: "queue-mark-all-read" };

export interface NotificationResponseInput {
  /** `actionIdentifier` from expo, or `ppipac-reply` / `ppipac-mark-read` / ... */
  action: string;
  /** The tap on the banner body, as opposed to a button. */
  isDefaultAction: boolean;
  chatId: string | null;
  /** Inline reply text; ignored for every other action. */
  text?: string;
  /** `data.route` from the notification payload (the update notice). */
  route?: string | null;
  /** The vault is open, so the API can be called now. */
  unlocked: boolean;
  /** The chat currently on screen, if any. */
  activeChatId: string | null;
}

/** The steps to run, in order. The first is always `dismiss`. */
export function planNotificationResponse(
  input: NotificationResponseInput,
): NotificationStep[] {
  const steps: NotificationStep[] = [{ type: "dismiss" }];
  const chatId = input.chatId;
  const text = input.text?.trim() ?? "";

  // The summary's action is about the whole stack, not one chat.
  if (input.action === NOTIFICATION_ACTIONS.markAllRead) {
    steps.push(
      input.unlocked
        ? { type: "mark-all-read" }
        : { type: "queue-mark-all-read" },
    );
    return steps;
  }

  // The short update notice: a tap belongs in Settings, not in a chat.
  if (input.route === "updates") {
    if (input.isDefaultAction) {
      steps.push(
        input.unlocked
          ? { type: "open-updates" }
          : { type: "queue-route", route: "updates" },
      );
    }
    return steps;
  }

  if (!chatId) return steps;

  if (input.isDefaultAction) {
    steps.push(
      input.unlocked
        ? { type: "open-chat", chatId }
        : { type: "queue-open-chat", chatId },
    );
    return steps;
  }

  if (input.action === NOTIFICATION_ACTIONS.reply) {
    // An empty reply still dismisses, but there is nothing to send or save.
    if (!text) return steps;
    if (input.unlocked && input.activeChatId === chatId) {
      // The reader is already in this conversation: send it like the composer.
      steps.push({ type: "send", chatId, text });
    } else {
      // Locked or another screen: the text becomes a draft the composer seeds
      // when the chat opens.
      steps.push({ type: "draft", chatId, text });
      steps.push(
        input.unlocked
          ? { type: "open-chat", chatId }
          : { type: "queue-open-chat", chatId },
      );
    }
    return steps;
  }

  if (
    input.action === NOTIFICATION_ACTIONS.markRead ||
    input.action === NOTIFICATION_ACTIONS.mute
  ) {
    if (input.unlocked) {
      steps.push(
        input.action === NOTIFICATION_ACTIONS.markRead
          ? { type: "mark-read", chatId }
          : { type: "mute", chatId },
      );
    } else {
      steps.push({
        type: "queue-chat-action",
        chatId,
        action: input.action,
      });
    }
  }

  return steps;
}
