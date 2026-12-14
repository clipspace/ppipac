//Co-created by ai DeepSeek V4.1 Flash 1017
import type { ChatParticipant } from "@ppipac/contracts";

import { formatPhone } from "./format";
import type { BetaMessage } from "./types";

/**
 * Who wrote a bubble.
 *
 * A group JID is a chat, never a person. Older bridge builds fell back to the
 * chat id when a payload carried no `key.participant`, and because a history
 * sync registers every conversation under `contacts` with its own subject as
 * the name, those rows were stored with the *group* as both sender id and
 * sender name. The row alone cannot say who really wrote it, so the client
 * shows an honest placeholder instead of repeating the group title on every
 * bubble and stacking unrelated people into one sender block.
 */
export const UNKNOWN_MEMBER = "Unknown member";

const GROUP_JID = /@(g\.us|newsletter)$/i;
const PERSON_JID = /@(s\.whatsapp\.net|lid|c\.us)$/i;

/** True for a WhatsApp group or channel id. */
export function isGroupJid(value: string): boolean {
  return GROUP_JID.test(value.trim());
}

/** True when `value` can name one person. */
export function isPersonJid(value: string): boolean {
  return PERSON_JID.test(value.trim());
}

/** Participant id → the best label group metadata offers, name first. */
export function participantLabels(
  participants: readonly ChatParticipant[],
): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  for (const participant of participants) {
    const name = participant.name?.trim() ?? "";
    const phone = participant.phone_number?.trim() ?? "";
    const label = name !== "" ? name : phone !== "" ? formatPhone(phone) : "";
    if (label !== "") labels.set(participant.id, label);
  }
  return labels;
}

export interface SenderContext {
  /** The chat's own title; in a group it is never an author name. */
  chatTitle: string;
  /** 1:1 chats know exactly who the other side is. */
  direct: boolean;
  /** Participant id → label, from group metadata. */
  names?: ReadonlyMap<string, string>;
}

/**
 * The stored name, when it can be trusted.
 *
 * A group row whose name equals the chat title is the leaked subject. An
 * outgoing row in a direct chat can carry the peer's push name, but the bubble
 * already says "You", so direction wins before this runs.
 */
function storedName(message: BetaMessage, context: SenderContext): string {
  const name = message.sender_name?.trim() ?? "";
  if (name === "") return "";
  if (!context.direct && name === context.chatTitle.trim()) return "";
  return name;
}

/** The name printed above a group bubble. */
export function senderLabel(
  message: BetaMessage,
  context: SenderContext,
): string {
  if (message.direction === "outgoing") return "You";
  const senderId = message.sender_id?.trim() ?? "";
  const known = context.names?.get(senderId)?.trim() ?? "";
  if (known !== "") return known;
  const stored = storedName(message, context);
  if (stored !== "") return stored;
  if (!isPersonJid(senderId)) return context.direct ? context.chatTitle : UNKNOWN_MEMBER;
  // A person id with no name at all: the id is still a better answer than a
  // group title, but it is unreadable, so stay generic.
  return context.direct ? context.chatTitle : UNKNOWN_MEMBER;
}

/**
 * Identity used to decide when consecutive bubbles share one sender block.
 *
 * Keyed by the resolved label, not the stored id: rows written by the older
 * bridge share the group JID, so the id alone would merge every member of the
 * group into a single block. A direct chat keeps its id, because two unrelated
 * people can never share one.
 */
export function senderKey(
  message: BetaMessage,
  context: SenderContext,
): string {
  if (context.direct) return message.sender_id?.trim() ?? "";
  return senderLabel(message, context);
}

/** True when the row should draw a sender avatar at all. */
export function hasSenderIdentity(message: BetaMessage): boolean {
  if (message.direction === "outgoing") return false;
  return isPersonJid(message.sender_id ?? "");
}
