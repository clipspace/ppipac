/**
 * Inline-reply outcome bridge to Android.
 *
 * The native receiver posts a neutral self-expiring placeholder to end
 * SystemUI's direct-reply spinner; once the JS send resolves, this module tells
 * native whether to replace it with a silent "sent" confirmation or just clear
 * the placeholder. Every reply carries a unique token from the banner payload
 * so a delayed result can only resolve its own reply, never a newer one. Older
 * APKs without the module fall back to dismissing the chat slot.
 */

import { requireOptionalNativeModule } from "expo";

import { dismissChatNotification } from "./push";

export interface StaleReplyDraft {
  id: string;
  chatId: string;
  text: string;
}

interface ReplyNativeModule {
  finishReply(
    chatId: string,
    token: string,
    sent: boolean,
    title: string | null,
    text: string | null,
  ): boolean;
  supportsReplyTokens?: () => boolean;
  peekStaleReplies?: () => unknown;
  ackStaleReplies?: (idsJson: string) => boolean | void;
  takeStaleReplies?: () => unknown;
  /** Newer APK: full pending FCM payloads saved while the app was killed. */
  consumePendingMessages?: () => unknown;
  /** Add/promote an own outgoing message in an active notification thread. */
  appendSentMessage?: (
    chatId: string,
    text: string,
    clientId: string,
    messageId: string,
    timestamp: number | null,
  ) => boolean;
  /** Clear a chat's notification thread/banner when opened or read. */
  clearChatNotification?: (chatId: string) => boolean;
  /** Newer APK: wipe all persisted notification threads/payloads and banners. */
  clearAllNotifications?: () => boolean;
}

let nativeModule: ReplyNativeModule | null | undefined;

function getNativeModule(): ReplyNativeModule | null {
  if (nativeModule === undefined) {
    try {
      nativeModule =
        (requireOptionalNativeModule("NotificationReply") as ReplyNativeModule | null) ??
        null;
    } catch {
      nativeModule = null;
    }
  }
  return nativeModule;
}

export function normalizeStaleReplies(raw: unknown): StaleReplyDraft[] {
  let source: unknown = raw;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(source)) return [];
  const out: StaleReplyDraft[] = [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const value = item as {
      id?: unknown;
      chatId?: unknown;
      text?: unknown;
    };
    if (typeof value.chatId !== "string" || value.chatId.length === 0) continue;
    if (typeof value.text !== "string" || value.text.trim().length === 0) continue;
    const id =
      typeof value.id === "string" && value.id.length > 0
        ? value.id
        : `legacy:${value.chatId}:${value.text}`;
    out.push({ id, chatId: value.chatId, text: value.text });
  }
  return out;
}

export async function finishNotificationReply(input: {
  chatId: string;
  token?: string | null;
  sent: boolean;
  title?: string | null;
  text?: string | null;
}): Promise<boolean> {
  const native = getNativeModule();
  if (native) {
    try {
      const supportsTokens =
        typeof native.supportsReplyTokens === "function" &&
        Boolean(native.supportsReplyTokens());
      if (supportsTokens) {
        return Boolean(
          native.finishReply(
            input.chatId,
            input.token ?? "",
            input.sent,
            input.title ?? null,
            input.text ?? null,
          ),
        );
      }
      // Older APK module (4-arg finishReply): no tokens were issued, so keep
      // its confirmation path when this response has no token either.
      if (!input.token) {
        const legacy = native.finishReply as unknown as (
          chatId: string,
          sent: boolean,
          title: string | null,
          text: string | null,
        ) => boolean;
        return Boolean(
          legacy(input.chatId, input.sent, input.title ?? null, input.text ?? null),
        );
      }
      // A token-aware bridge without the capability probe: try the 5-arg call;
      // an old bridge that rejects extra args falls through to dismiss below.
      return Boolean(
        native.finishReply(
          input.chatId,
          input.token,
          input.sent,
          input.title ?? null,
          input.text ?? null,
        ),
      );
    } catch {
      // Fall through to the old dismiss path only if the bridge failed.
    }
  }
  await dismissChatNotification(input.chatId);
  return false;
}

/**
 * Read stale reply texts saved natively when a PendingIntent outlived its
 * payload. Newer native modules keep them until [ackStaleReplyDrafts].
 */
export async function peekStaleReplyDrafts(): Promise<StaleReplyDraft[]> {
  const native = getNativeModule();
  if (!native) return [];
  try {
    if (typeof native.peekStaleReplies === "function") {
      return normalizeStaleReplies(native.peekStaleReplies());
    }
    if (typeof native.takeStaleReplies === "function") {
      return normalizeStaleReplies(native.takeStaleReplies());
    }
    return [];
  } catch {
    return [];
  }
}

/** Remove only the stale entries whose drafts JS has already persisted. */
export async function ackStaleReplyDrafts(ids: string[]): Promise<void> {
  const valid = ids.filter(
    (id) => typeof id === "string" && id.length > 0,
  );
  if (valid.length === 0) return;
  const native = getNativeModule();
  if (!native || typeof native.ackStaleReplies !== "function") return;
  try {
    native.ackStaleReplies(JSON.stringify(valid));
  } catch {
    // The entry stays in native storage and is retried on the next launch.
  }
}

/**
 * Read pending notification message payloads saved natively while the app was
 * killed. Optional-safe: an older APK without the method (or a JS-only OTA on
 * an older APK) simply returns an empty result.
 */
export function takeNativePendingNotificationMessages(): unknown {
  const native = getNativeModule();
  if (!native) return [];
  try {
    const method = native.consumePendingMessages;
    if (typeof method !== "function") return [];
    return method.call(native);
  } catch {
    return [];
  }
}

export interface NativeSentMessageInput {
  chatId: string;
  text: string;
  clientId?: string | null;
  messageId?: string | null;
  /** Epoch milliseconds; null lets native use its clock. */
  timestamp?: number | null;
}

/**
 * Append (or promote) an own message in the active native notification
 * thread. Optional-safe: an older APK without the method (or a JS OTA on an
 * older APK) returns false and the app still sends normally.
 */
export function appendNativeSentMessage(input: NativeSentMessageInput): boolean {
  const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!chatId || !text) return false;
  const native = getNativeModule();
  if (!native) return false;
  try {
    const method = native.appendSentMessage;
    if (typeof method !== "function") return false;
    const timestamp =
      typeof input.timestamp === "number" &&
      Number.isFinite(input.timestamp) &&
      input.timestamp > 0
        ? input.timestamp
        : null;
    return Boolean(
      method.call(
        native,
        chatId,
        text,
        input.clientId ?? "",
        input.messageId ?? "",
        timestamp,
      ),
    );
  } catch {
    return false;
  }
}

/**
 * Clear a chat's native notification thread/banner. Optional-safe for older
 * APKs; JavaScript also dismisses the expo banner separately as a fallback.
 */
export function clearNativeChatNotification(chatId: string): boolean {
  const id = typeof chatId === "string" ? chatId.trim() : "";
  if (!id) return false;
  const native = getNativeModule();
  if (!native) return false;
  try {
    const method = native.clearChatNotification;
    if (typeof method !== "function") return false;
    return Boolean(method.call(native, id));
  } catch {
    return false;
  }
}

/**
 * Wipe every persisted notification thread, pending push payload, banner state
 * and inline-reply draft, and cancel shown banners. Optional-safe: an older
 * APK without the method drains its pending plaintext payloads via
 * `consumePendingMessages` instead and returns false without throwing.
 */
export function clearNativeAllNotifications(): boolean {
  const native = getNativeModule();
  if (!native) return false;
  try {
    const clearAll = native.clearAllNotifications;
    if (typeof clearAll === "function") {
      return Boolean(clearAll.call(native));
    }
    if (typeof native.consumePendingMessages === "function") {
      native.consumePendingMessages.call(native);
    }
    return false;
  } catch {
    return false;
  }
}

/** Compatibility wrapper: legacy callers that only peek (or old native take). */
export async function takeStaleReplyDrafts(): Promise<StaleReplyDraft[]> {
  return peekStaleReplyDrafts();
}

/**
 * Merge a stale inline reply into an existing draft without overwriting what
 * the user already typed: the existing draft wins order and the stale reply is
 * appended on a new line. Repeating the merge after a crash before ack is
 * idempotent (an already-appended stale text is not duplicated).
 */
export function mergeStaleReplyDraft(existing: string, stale: string): string {
  const current = existing ?? "";
  const incoming = stale ?? "";
  if (incoming.trim().length === 0) return current;
  if (current.trim().length === 0) return incoming;
  if (current === incoming || current.endsWith(`\n${incoming}`)) return current;
  return current.endsWith("\n")
    ? `${current}${incoming}`
    : `${current}\n${incoming}`;
}

/** Test-only reset of the cached optional native module. */
export function resetReplyConfirmationForTests(): void {
  nativeModule = undefined;
}
