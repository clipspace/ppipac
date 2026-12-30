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

/** Where a locked-vault banner leads; the server finds the chat after unlock. */
export interface LockedChatTarget {
  remoteId: string;
  accountId: string | null;
}

export type NotificationStep =
  | { type: "dismiss" }
  | { type: "open-chat"; chatId: string }
  /** A locked-vault banner: the chat is known only by its network id. */
  | ({ type: "resolve-chat" } & LockedChatTarget)
  | ({ type: "queue-resolve-chat" } & LockedChatTarget)
  | { type: "open-updates" }
  | { type: "send"; chatId: string; text: string; clientId: string }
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
  /** Set instead of `chatId` when the vault was locked on arrival. */
  lockedChat?: LockedChatTarget | null;
  /** Inline reply text; ignored for every other action. */
  text?: string;
  /** `data.route` from the notification payload (the update notice). */
  route?: string | null;
  /** Identity of the notification request, for stable inline-reply dedupe. */
  notificationId?: string | null;
  /** Notification request date (ms) — part of the replayed response identity. */
  notificationDate?: number | string | null;
  /** `data.message_id` from the FCM payload, when present. */
  messageId?: string | null;
  /** Native per-reply nonce (reply token) for this reply action. */
  replyToken?: string | null;
  /** The vault is open, so the API can be called now. */
  unlocked: boolean;
  /**
   * The chat on screen right now, or null. A banner tap for it only dismisses
   * the banner - but only while the vault is open: a locked screen shows no
   * chat, so the tap still has to open (or queue) it. A reply no longer
   * depends on it.
   */
  activeChatId: string | null;
}

/** What an inline reply leaves behind once its send attempt resolves. */
import { translateCurrent } from "./i18n/locales";
import type { ChatRow } from "./types";

/**
 * Remember a notification response key as the most recently seen one.
 *
 * A response can be replayed by the listener and by the last-response getter,
 * and a burst of banners must not grow the memory without bound. The map is a
 * bounded most-recently-seen list: re-adding a key moves it to the end, so the
 * eviction never drops a key that is still arriving.
 */
export function rememberHandledResponse(
  handled: Map<string, true>,
  key: string,
  limit = 50,
): void {
  handled.delete(key);
  handled.set(key, true);
  while (handled.size > limit) {
    const oldest = handled.keys().next().value;
    if (oldest === undefined) break;
    handled.delete(oldest);
  }
}

export interface ReplySendOutcome {
  /** Text to keep as a draft, or null when the message went out. */
  draft: { chatId: string; text: string } | null;
  /** The short toast to show - a background action has no UI of its own. */
  notice: string;
}

/**
 * The result of sending an inline reply: a "Sent" toast on success, and on
 * failure the text kept as a draft plus an honest toast, so nothing is lost.
 */
export function planReplySendOutcome(
  chatId: string,
  text: string,
  sent: boolean,
): ReplySendOutcome {
  return sent
    ? { draft: null, notice: translateCurrent("format.sent") }
    : {
        draft: { chatId, text },
        notice: translateCurrent("notifications.replyNotSent"),
      };
}

/**
 * Stable identity for one notification response. Shared by the live listener
 * and the headless background task so the same response is never handled twice.
 */
export function notificationResponseKey(input: {
  identifier?: string | null;
  date?: number | string | null;
  action?: string | null;
  userText?: string | null;
  /** Per-reply nonce: separates a new identical reply from a replay of it. */
  replyToken?: string | null;
}): string {
  const parts = [
    input.identifier ?? "",
    input.date ?? "",
    input.action ?? "",
    input.userText ?? "",
  ];
  const token = (input.replyToken ?? "").trim();
  if (token) parts.push(token);
  return parts.join(":");
}

/** Deterministic 32-bit FNV-1a mix, used to derive an idempotency key. */
function replyHash(value: string, offset: number): string {
  let hash = (0x811c9dc5 ^ offset) >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Stable idempotency key for an inline reply.
 *
 * Android can replay the same notification response (listener + last-response
 * getter, or a process restart), so the reply must carry a deterministic
 * `client_id` derived from the response's identity instead of a random one.
 * The text and message id are part of the seed so two different replies to
 * the same banner never collapse into one.
 */
export function inlineReplyClientId(input: {
  notificationId?: string | null;
  notificationDate?: number | string | null;
  messageId?: string | null;
  action?: string | null;
  chatId: string;
  text: string;
  /**
   * Per-reply-action nonce from the native banner. Android rotates it after
   * each reply, so two identical replies get distinct client ids while a
   * replay of one response keeps the same nonce/client id.
   */
  replyToken?: string | null;
}): string {
  const fields = [
    input.notificationId ?? "",
    input.notificationDate === null || input.notificationDate === undefined
      ? ""
      : String(input.notificationDate),
    input.messageId ?? "",
    input.action ?? "",
    input.chatId,
    input.text,
  ];
  const replyToken = (input.replyToken ?? "").trim();
  if (replyToken) fields.push(replyToken);
  const seed = fields.join("\u0000");
  return [
    "reply",
    replyHash(seed, 0x00000000),
    replyHash(seed, 0x9e3779b9),
    replyHash(seed, 0x85ebca6b),
    replyHash(seed, 0xc2b2ae35),
  ].join("-");
}

export const NOTIFICATION_PREVIEW_MAX_CHARS = 200;

export interface SentMessageNotificationPreviewInput {
  text?: string | null;
  kind?: string | null;
  mediaKind?: string | null;
  voiceNote?: boolean | null;
  viewOnce?: boolean | null;
  pollQuestion?: string | null;
  deleted?: boolean | null;
}

function sanitizePreviewText(value: string): string {
  return value
    // Control characters would break the one-line notification row.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncatePreviewText(value: string): string {
  const max = NOTIFICATION_PREVIEW_MAX_CHARS;
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

function notificationMediaLabel(input: {
  kind?: string | null;
  mediaKind?: string | null;
  voiceNote?: boolean | null;
}): string | null {
  const kind = (input.kind ?? "").trim().toLowerCase();
  const mediaKind = (input.mediaKind ?? "").trim().toLowerCase();
  if (input.voiceNote === true || kind === "voice") {
    return translateCurrent("composer.voiceNote");
  }
  switch (mediaKind || kind) {
    case "image":
    case "photo":
      return translateCurrent("format.mediaPhoto");
    case "video":
      return translateCurrent("format.mediaVideo");
    case "audio":
      return translateCurrent("format.mediaAudio");
    case "document":
    case "file":
      return translateCurrent("format.mediaDocument");
    case "sticker":
      return translateCurrent("format.mediaSticker");
    case "media":
      return translateCurrent("format.mediaMedia");
    default:
      return null;
  }
}

/**
 * One-line preview for an own message appended to the active notification
 * thread. Uses the message text (sanitised and capped), or a localized media
 * kind label when there is no caption. View-once content never leaks into the
 * shade; it gets a neutral view-once label instead.
 */
export function sentMessageNotificationPreview(
  input: SentMessageNotificationPreviewInput,
): string {
  if (input.deleted === true) {
    return translateCurrent("format.messageDeleted");
  }
  const media = notificationMediaLabel(input);
  if (input.viewOnce === true) {
    return media
      ? translateCurrent("format.viewOnceMedia", {
          kind: media.toLowerCase(),
        })
      : translateCurrent("format.viewOnceGeneric");
  }
  const text = sanitizePreviewText(input.text ?? "");
  if (text) return truncatePreviewText(text);
  if (media) return media;
  if ((input.kind ?? "").trim().toLowerCase() === "poll") {
    const question = sanitizePreviewText(input.pollQuestion ?? "");
    if (question) {
      return truncatePreviewText(
        translateCurrent("format.pollPrefix", { question }),
      );
    }
    return translateCurrent("composer.poll");
  }
  return translateCurrent("format.messageFallback");
}

export interface NotificationPreviewMessage {
  text?: string | null;
  kind?: string | null;
  media?: {
    kind?: string | null;
    voice_note?: boolean | null;
  } | null;
  view_once?: boolean | null;
  poll?: { question?: string | null } | null;
  deleted?: boolean | null;
}

/** Build the notification-thread preview from a saved `BetaMessage`-like row. */
export function notificationPreviewForMessage(
  message: NotificationPreviewMessage | null | undefined,
): string {
  if (!message) return translateCurrent("format.messageFallback");
  return sentMessageNotificationPreview({
    text: message.text,
    kind: message.kind,
    mediaKind: message.media?.kind,
    voiceNote:
      message.media?.voice_note === true ||
      (message.kind ?? "").toLowerCase() === "voice",
    viewOnce: message.view_once === true,
    pollQuestion: message.poll?.question,
    deleted: message.deleted === true,
  });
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

  if (!chatId) {
    if (input.isDefaultAction && input.lockedChat) {
      steps.push({
        type: input.unlocked ? "resolve-chat" : "queue-resolve-chat",
        ...input.lockedChat,
      });
    }
    return steps;
  }

  if (input.isDefaultAction) {
    // Tapping a banner for the conversation already on screen must not push
    // another copy of that chat; the banner just goes away. Only the unlocked
    // app can show it: while locked there is no visible chat to suppress.
    if (input.unlocked && input.activeChatId === chatId) return steps;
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
    if (input.unlocked) {
      // The DEK is in memory, so the message can go to the target chat even
      // when its screen is not open - no need to navigate first.
      steps.push({
        type: "send",
        chatId,
        text,
        clientId: inlineReplyClientId({
          notificationId: input.notificationId,
          notificationDate: input.notificationDate,
          messageId: input.messageId,
          action: input.action,
          chatId,
          text,
          replyToken: input.replyToken,
        }),
      });
    } else {
      // Locked: the text becomes a draft and the chat opens after unlock,
      // with the composer seeded from it.
      steps.push({ type: "draft", chatId, text });
      steps.push({ type: "queue-open-chat", chatId });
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
