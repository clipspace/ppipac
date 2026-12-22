/**
 * Inline-reply outcome bridge to Android.
 *
 * The native receiver posts a neutral self-expiring placeholder to end
 * SystemUI's direct-reply spinner; once the JS send resolves, this module tells
 * native whether to replace it with a silent "sent" confirmation or just clear
 * the placeholder. Older APKs without the module fall back to dismissing the
 * chat slot.
 */

import { requireOptionalNativeModule } from "expo";

import { dismissChatNotification } from "./push";

interface ReplyNativeModule {
  finishReply(
    chatId: string,
    sent: boolean,
    title: string | null,
    text: string | null,
  ): boolean;
  takeStaleReplies(): unknown;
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

export function normalizeStaleReplies(
  raw: unknown,
): Array<{ chatId: string; text: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ chatId: string; text: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const value = item as { chatId?: unknown; text?: unknown };
    if (typeof value.chatId !== "string" || value.chatId.length === 0) continue;
    if (typeof value.text !== "string" || value.text.trim().length === 0) continue;
    out.push({ chatId: value.chatId, text: value.text });
  }
  return out;
}

export async function finishNotificationReply(input: {
  chatId: string;
  sent: boolean;
  title?: string | null;
  text?: string | null;
}): Promise<boolean> {
  const native = getNativeModule();
  if (native) {
    try {
      return Boolean(
        native.finishReply(
          input.chatId,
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

/** Stale reply texts saved natively when a PendingIntent outlived its payload. */
export async function takeStaleReplyDrafts(): Promise<
  Array<{ chatId: string; text: string }>
> {
  const native = getNativeModule();
  if (!native) return [];
  try {
    return normalizeStaleReplies(native.takeStaleReplies());
  } catch {
    return [];
  }
}

/** Test-only reset of the cached optional native module. */
export function resetReplyConfirmationForTests(): void {
  nativeModule = undefined;
}
