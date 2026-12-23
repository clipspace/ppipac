/**
 * Pure request coordination for the notification-level picker.
 *
 * The picker PATCHes asynchronously. While a PATCH is in flight the user can
 * close the sheet, open another chat, or reopen the sheet for the same chat,
 * so every request carries an epoch/token; stale responses are ignored. A
 * failed request only rolls the optimistic cache back if the cache still holds
 * this request's optimistic values (a newer realtime update wins).
 */

import type { NotificationLevel } from "@ppipac/contracts";

import {
  notificationLevelOf,
  withNotificationLevel,
} from "./notification-level";
import type { BetaChat } from "./types";

export interface MuteRequest {
  /** Monotonic id; unique per request across resets. */
  readonly token: number;
  readonly chatId: string;
  readonly epoch: number;
  readonly level: NotificationLevel;
  readonly original: BetaChat;
  readonly optimistic: BetaChat;
}

export class MuteRequestCoordinator {
  private epoch = 0;
  private lastToken = 0;
  private active: MuteRequest | null = null;

  /**
   * Invalidate any in-flight request (sheet opened/closed or chat changed).
   * The epoch bump guarantees a response started earlier is stale even if a
   * new request has not started yet.
   */
  reset(): void {
    this.epoch += 1;
    this.active = null;
  }

  /** Start a new request; any previous active request is superseded. */
  start(original: BetaChat, level: NotificationLevel): MuteRequest {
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

  /**
   * True while `request` is the active request, belongs to the current epoch
   * and still targets the sheet's active chat.
   */
  isCurrent(request: MuteRequest, activeChatId: string | null): boolean {
    return (
      this.active === request &&
      request.epoch === this.epoch &&
      request.chatId === activeChatId
    );
  }

  /**
   * Complete `request` if it is still current. Returns false when the request
   * was superseded, the sheet was reopened or the active chat changed; callers
   * must then ignore the response completely (cache, hint, error and close).
   */
  finish(request: MuteRequest, activeChatId: string | null): boolean {
    if (!this.isCurrent(request, activeChatId)) return false;
    this.active = null;
    return true;
  }
}

function sameNotificationFields(
  left: Pick<BetaChat, "notification_level" | "muted" | "muted_until">,
  right: Pick<BetaChat, "notification_level" | "muted" | "muted_until">,
): boolean {
  return (
    notificationLevelOf(left) === notificationLevelOf(right) &&
    left.muted === right.muted &&
    (left.muted_until ?? null) === (right.muted_until ?? null)
  );
}

/**
 * Roll back a failed optimistic update only when the cached chat still carries
 * this request's optimistic notification state. Returns the chat to restore,
 * or null when a newer value (e.g. a realtime `chat.updated`) must be kept.
 */
export function rollbackNotificationLevel(
  current: BetaChat | null | undefined,
  optimistic: BetaChat,
  original: BetaChat,
): BetaChat | null {
  if (!current || current.id !== optimistic.id) return null;
  if (!sameNotificationFields(current, optimistic)) return null;
  return original;
}
