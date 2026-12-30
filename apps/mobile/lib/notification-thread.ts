/**
 * Bridge between regular app sends / chat opens and Android's notification
 * thread. The native module is optional (older APKs / JS-only OTAs), so every
 * call here is best-effort and never blocks sending or navigation.
 */

import {
  notificationPreviewForMessage,
  type NotificationPreviewMessage,
} from "./notification-actions";
import { dismissChatNotification } from "./push";
import {
  appendNativeSentMessage,
  clearNativeChatNotification,
} from "./reply-confirmation";

export interface AppendSentNotificationOptions {
  chatId?: string | null;
  clientId?: string | null;
  /** Epoch milliseconds override when the saved row has no timestamp. */
  timestamp?: number | null;
  now?: number;
}

const MAX_RECENT_SENT_KEYS = 200;
/** Most-recently-used dedupe keys so retries/echoes call native once. */
const recentSentKeys = new Map<string, true>();

/** Test-only reset of the bounded sent-message dedupe memory. */
export function resetSentNotificationDedupeForTests(): void {
  recentSentKeys.clear();
}

function normalizeId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Dedupe keys for one own message: chat-scoped client id and server message
 * id. Returning both lets a retry carrying only one of them still match the
 * earlier call.
 */
export function sentNotificationDedupeKeys(input: {
  chatId?: string | null;
  clientId?: string | null;
  messageId?: string | null;
}): string[] {
  const chatId = normalizeId(input.chatId);
  if (!chatId) return [];
  const keys: string[] = [];
  const clientId = normalizeId(input.clientId);
  const messageId = normalizeId(input.messageId);
  if (clientId) keys.push(`c:${chatId}\u0000${clientId}`);
  if (messageId) keys.push(`m:${chatId}\u0000${messageId}`);
  return keys;
}

function messageTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function rememberSentKeys(keys: string[]): void {
  for (const key of keys) {
    recentSentKeys.delete(key);
    recentSentKeys.set(key, true);
  }
  while (recentSentKeys.size > MAX_RECENT_SENT_KEYS) {
    const oldest = recentSentKeys.keys().next().value;
    if (oldest === undefined) break;
    recentSentKeys.delete(oldest);
  }
}

/**
 * Append a successfully sent regular message to the chat's active native
 * notification thread (a no-op when no thread/banner exists). Preview text is
 * sanitized/localized by `notificationPreviewForMessage`; retries and echoes
 * with the same client id or server message id are skipped in JS on top of
 * native dedupe.
 */
export function appendSentNotificationForMessage(
  message: (NotificationPreviewMessage & {
    id?: string | null;
    chat_id?: string | null;
    client_id?: string | null;
    timestamp?: string | number | null;
  }) | null | undefined,
  options: AppendSentNotificationOptions = {},
): boolean {
  if (!message || typeof message !== "object") return false;
  const chatId = normalizeId(options.chatId) || normalizeId(message.chat_id);
  if (!chatId) return false;
  const clientId = normalizeId(message.client_id) || normalizeId(options.clientId);
  const messageId = normalizeId(message.id);
  if (!clientId && !messageId) return false;

  const keys = sentNotificationDedupeKeys({ chatId, clientId, messageId });
  if (keys.some((key) => recentSentKeys.has(key))) {
    // Touch the matched key so a burst of retries keeps it recent.
    const matched = keys.filter((key) => recentSentKeys.has(key));
    rememberSentKeys(matched);
    return false;
  }
  // Remember before calling native: a retry must not re-call even when the
  // first call had no active thread (false) or the old APK lacked the method.
  rememberSentKeys(keys);

  const timestamp =
    messageTimestampMs(options.timestamp) ??
    messageTimestampMs(message.timestamp) ??
    (typeof options.now === "number" && Number.isFinite(options.now)
      ? options.now
      : Date.now());
  return appendNativeSentMessage({
    chatId,
    text: notificationPreviewForMessage(message),
    clientId,
    messageId,
    timestamp,
  });
}

/**
 * Clear a chat's notification thread/banner when the user opens or reads it.
 * Calls the optional native clear and keeps the expo notification dismissal
 * fallback for older APKs. Invalid/empty chat ids are ignored.
 */
export async function clearChatNotification(
  chatId: string | null | undefined,
): Promise<void> {
  const id = normalizeId(chatId);
  if (!id) return;
  clearNativeChatNotification(id);
  await dismissChatNotification(id);
}
