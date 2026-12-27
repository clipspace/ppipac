import type { NotificationLevel } from "@ppipac/contracts";
import type { Chat } from "@ppipac/contracts";

import {
  notificationLevelOf,
  withNotificationLevel,
} from "@/lib/notification-level";

export interface MuteRequest {
  readonly token: number;
  readonly chatId: string;
  readonly epoch: number;
  readonly level: NotificationLevel;
  readonly original: Chat;
  readonly optimistic: Chat;
}

/** Per-request epochs so a stale PATCH response can never touch newer state. */
export class MuteRequestCoordinator {
  private epoch = 0;
  private lastToken = 0;
  private active: MuteRequest | null = null;

  reset(): void {
    this.epoch += 1;
    this.active = null;
  }

  start(original: Chat, level: NotificationLevel): MuteRequest {
    this.lastToken += 1;
    const request: MuteRequest = {
      token: this.lastToken,
      chatId: original.id,
      epoch: this.epoch,
      level,
      original,
      optimistic: withNotificationLevel(original, level),
    };
    this.active = request;
    return request;
  }

  isCurrent(request: MuteRequest, activeChatId: string | null): boolean {
    return (
      this.active === request &&
      request.epoch === this.epoch &&
      request.chatId === activeChatId
    );
  }

  finish(request: MuteRequest, activeChatId: string | null): boolean {
    if (!this.isCurrent(request, activeChatId)) return false;
    this.active = null;
    return true;
  }
}

function sameNotificationFields(
  left: Pick<Chat, "notification_level" | "muted" | "muted_until">,
  right: Pick<Chat, "notification_level" | "muted" | "muted_until">,
): boolean {
  return (
    notificationLevelOf(left) === notificationLevelOf(right) &&
    left.muted === right.muted &&
    (left.muted_until ?? null) === (right.muted_until ?? null)
  );
}

/**
 * Roll back a failed optimistic update only while the cached chat still holds
 * this request's optimistic notification fields; a newer realtime mute change
 * wins. Restore only the notification fields so unread count, snooze, preview
 * or last-message updates that landed during the failed PATCH are preserved.
 */
export function rollbackNotificationLevel(
  current: Chat | null | undefined,
  optimistic: Chat,
  original: Chat,
): Chat | null {
  if (!current || current.id !== optimistic.id) return null;
  if (!sameNotificationFields(current, optimistic)) return null;
  return {
    ...current,
    notification_level: original.notification_level,
    muted: original.muted,
    muted_until: original.muted_until ?? null,
  };
}
