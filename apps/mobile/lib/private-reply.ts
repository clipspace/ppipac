/**
 * Opening a private 1:1 chat with the sender of a group message.
 *
 * The server owns the actual "open or reuse" decision
 * (`POST /api/v1/chats/direct/from-message`). This module only answers the
 * question the actions sheet needs before offering the row, and maps a server
 * refusal to honest copy instead of printing the raw error message.
 */

import { isApiError } from "@ppipac/client-core";

import type { TranslationKey } from "./i18n";
import { isPersonJid } from "./sender-label";
import type { Capabilities, ChatSource } from "./types";

export type PrivateReplyUnavailableReason =
  | "not_group"
  | "not_incoming"
  | "self"
  | "missing_sender"
  | "not_person"
  | "deleted"
  | "unsupported_source"
  | "capability_disabled";

export interface PrivateReplyContext {
  chatKind?: string | null;
  direction?: string | null;
  senderId?: string | null;
  selfId?: string | null;
  source?: ChatSource | string | null;
  capabilities?: Partial<Capabilities> | null;
  deleted?: boolean;
  /**
   * View-once messages can still start a private chat, but their content is
   * never copied into the draft as a quote.
   */
  viewOnce?: boolean;
}

/**
 * Why the "Reply privately" action cannot be offered, or `null` when it can.
 *
 * Mirrors the server gate: only a group chat, an incoming message from another
 * person, a live (non-deleted) message, and a source that advertises
 * `private_reply` (WhatsApp today; the server also hard-codes WhatsApp).
 */
export function privateReplyUnavailableReason(
  input: PrivateReplyContext,
): PrivateReplyUnavailableReason | null {
  if (input.chatKind !== "group") return "not_group";
  if (input.deleted) return "deleted";
  if (input.direction !== "incoming") return "not_incoming";
  const sender = input.senderId?.trim() ?? "";
  if (sender === "") return "missing_sender";
  const self = input.selfId?.trim() ?? "";
  if (self !== "" && sender === self) return "self";
  if (input.source !== "whatsapp") return "unsupported_source";
  if (input.capabilities?.private_reply !== true) return "capability_disabled";
  if (!isPersonJid(sender)) return "not_person";
  return null;
}

export function canReplyPrivately(input: PrivateReplyContext): boolean {
  return privateReplyUnavailableReason(input) === null;
}

/** Translation key for a failed private-reply request. */
export function privateReplyErrorKey(cause: unknown): TranslationKey {
  if (isApiError(cause)) {
    if (cause.code === "unsupported_capability" || cause.status === 409) {
      return "chat.replyPrivatelyUnsupported";
    }
    if (
      cause.code === "cannot_open_direct" ||
      cause.status === 400 ||
      cause.status === 404
    ) {
      return "chat.replyPrivatelyUnavailable";
    }
  }
  return "chat.replyPrivatelyFailed";
}

/**
 * Plain-text context prefix for the private chat's draft.
 *
 * Cross-chat `reply_to` quoting is rejected by the server, so this never fakes
 * a reply quote: it is ordinary quoted text in the draft. View-once and deleted
 * messages contribute nothing.
 */
export function quoteForPrivateReply(input: {
  text?: string | null;
  senderName?: string | null;
  viewOnce?: boolean;
  deleted?: boolean;
}): string {
  if (input.viewOnce || input.deleted) return "";
  const text = input.text?.trim() ?? "";
  if (text === "") return "";
  const sender = input.senderName?.trim() || "Unknown member";
  const quoted = text.replace(/\r\n/g, "\n").replace(/\n/g, "\n> ");
  return `> ${sender}: ${quoted}\n\n`;
}
