//Co-created by ai DeepSeek V4.1 Flash 1017
import type { ChatParticipant } from "@ppipac/contracts";

import { sourceHasProfilePhotos } from "./avatars";
import {
  lookupIdentityMap,
  phoneFromIdentity,
  validDisplayName,
  validPhoneNumber,
} from "./contact-names";
import { formatPhone } from "./format";
import { translate, translateCurrent } from "./i18n/locales";
import type { BetaMessage, ChatSource } from "./types";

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
export const UNKNOWN_MEMBER = translate("en", "beta.unknownMember");

const GROUP_JID = /@(g\.us|newsletter)$/i;
const PERSON_JID = /@(s\.whatsapp\.net|lid|hosted\.lid|hosted|c\.us)$/i;

/** True for a WhatsApp group or channel id. */
export function isGroupJid(value: string): boolean {
  return GROUP_JID.test(value.trim());
}

/** True when `value` can name one person. */
export function isPersonJid(value: string): boolean {
  return PERSON_JID.test(value.trim());
}

/**
 * Participant id → member name, from group metadata.
 *
 * Names only. Group metadata rarely carries a name for every member, and a
 * number used as a *name* would outrank the push name the bridge stored with
 * each message, which is the best label older messages have.
 */
export function participantLabels(
  participants: readonly ChatParticipant[],
): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  for (const participant of participants) {
    const name = validDisplayName(participant.name);
    if (name !== null) labels.set(participant.id, name);
  }
  return labels;
}

/** Participant id → readable phone number, for the last-resort label. */
export function participantPhones(
  participants: readonly ChatParticipant[],
): ReadonlyMap<string, string> {
  const phones = new Map<string, string>();
  for (const participant of participants) {
    const id = participant.id.trim();
    const phone = validPhoneNumber(participant.phone_number);
    if (phone === null) continue;
    if (/@(lid|hosted\.lid)$/i.test(id)) {
      const lid = digits(id);
      if (lid !== "" && digits(phone) === lid) continue;
    }
    phones.set(participant.id, phone);
  }
  return phones;
}

export interface SenderContext {
  /** The chat's own title; in a group it is never an author name. */
  chatTitle: string;
  /** 1:1 chats know exactly who the other side is. */
  direct: boolean;
  /** Participant/contact id or alias → valid saved or member name. */
  names?: ReadonlyMap<string, string>;
  /** Participant/contact id or alias → readable phone, after every name. */
  phones?: ReadonlyMap<string, string>;
}

/**
 * The stored name, when it can be trusted.
 *
 * A group row whose name equals the chat title is the leaked subject. An
 * outgoing row in a direct chat can carry the peer's push name, but the bubble
 * already says "You", so direction wins before this runs.
 */
function storedName(message: BetaMessage, context: SenderContext): string {
  const name = validDisplayName(message.sender_name) ?? "";
  if (name === "") return "";
  if (!context.direct && name === context.chatTitle.trim()) return "";
  const senderId = message.sender_id?.trim() ?? "";
  if (/@lid$/i.test(senderId) && digits(name) === jidUserDigits(senderId)) {
    return "";
  }
  return name;
}

/**
 * The name printed above a group bubble.
 *
 * Order: member name from metadata, the push name stored with the message, the
 * member's phone number, then an honest placeholder. The id itself is never a
 * label: a LID is unreadable and a group JID is not a person.
 */
export function senderLabel(
  message: BetaMessage,
  context: SenderContext,
): string {
  if (message.direction === "outgoing") return translateCurrent("chat.you");
  const senderId = message.sender_id?.trim() ?? "";
  const known = validDisplayName(lookupIdentityMap(context.names, senderId));
  if (known !== null) return known;
  const stored = storedName(message, context);
  if (stored !== "") return stored;
  const phone = validPhoneNumber(lookupIdentityMap(context.phones, senderId));
  if (phone !== null) return phone;
  if (context.direct) {
    const title = validDisplayName(context.chatTitle);
    if (
      title !== null &&
      title !== translateCurrent("chat.conversationFallback")
    ) {
      return title;
    }
    const derived = senderPhone(senderId);
    if (derived !== null) return derived;
    return translateCurrent("seen.someone");
  }
  return translateCurrent("beta.unknownMember");
}

/** Digits only, so `+420 606…` and `420606…` compare equal. */
function digits(value: string): string {
  return value.replace(/\D/g, "");
}

/** The digits before `@` in a JID, or the whole value when there is none. */
function jidUserDigits(value: string): string {
  const at = value.indexOf("@");
  return digits(at >= 0 ? value.slice(0, at) : value);
}

/**
 * The number a sender actually shared, formatted, or `null`.
 *
 * A LID is a privacy id, not a phone number. Contact rows for LIDs often store
 * the LID itself in `phone_number` (the sync copies whatever WhatsApp sent), so
 * that value is only used when it is not just the LID digits: printing it would
 * dress an opaque id up as a dialable number.
 */
export function senderPhone(
  senderId: string,
  participant?: ChatParticipant | null,
  contactPhone?: string | null,
): string | null {
  const id = senderId.trim();
  if (id === "") return null;
  // A phone-number JID already carries the number in its user part.
  if (/@(s\.whatsapp\.net|c\.us)$/i.test(id)) {
    const user = jidUserDigits(id);
    return user !== "" ? formatPhone(`+${user}`) : null;
  }
  if (!id.includes("@")) {
    const direct = phoneFromIdentity(id);
    if (direct !== null) return direct;
  }
  const shared = validPhoneNumber(participant?.phone_number);
  const fallback = validPhoneNumber(contactPhone);
  if (/@lid$/i.test(id)) {
    const lid = jidUserDigits(id);
    if (shared !== null && digits(shared) !== lid) return shared;
    if (fallback !== null && digits(fallback) !== lid) return fallback;
    return null;
  }
  if (shared !== null) return shared;
  return fallback;
}

export interface SenderProfile {
  /** What the contact sheet calls this sender. */
  name: string;
  /** Readable number, or `null` when the sender shared none. */
  phone: string | null;
  admin: ChatParticipant["admin"];
}

/**
 * Everything the sender profile sheet can honestly say about one author.
 *
 * Same precedence as the bubble label, with the contact book first: a saved
 * contact is the name the reader gave this person. The stored push name is
 * skipped when it is really the group's own subject or a LID echoed as a name.
 */
export function senderProfile(input: {
  senderId: string;
  senderName?: string | null;
  chatTitle: string;
  participant?: ChatParticipant | null;
  contactName?: string | null;
  contactPhone?: string | null;
}): SenderProfile {
  const senderId = input.senderId.trim();
  const phone = senderPhone(senderId, input.participant, input.contactPhone);
  const contactName = validDisplayName(input.contactName) ?? "";
  const participantName = validDisplayName(input.participant?.name) ?? "";
  let stored = validDisplayName(input.senderName) ?? "";
  if (stored !== "" && stored === input.chatTitle.trim()) stored = "";
  if (
    stored !== "" &&
    /@lid$/i.test(senderId) &&
    digits(stored) === jidUserDigits(senderId)
  ) {
    stored = "";
  }
  return {
    name:
      contactName ||
      participantName ||
      stored ||
      phone ||
      UNKNOWN_MEMBER,
    phone,
    admin: input.participant?.admin ?? null,
  };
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

/**
 * True when the row should draw a sender avatar at all.
 *
 * WhatsApp people are JIDs; Instagram identifies people by numeric user pk.
 * Only sources whose bridge delivers profile photos may use a numeric sender
 * id, and local/system/SMS/unknown sources never draw sender avatars.
 */
export function hasSenderIdentity(
  message: BetaMessage,
  source?: ChatSource | null,
): boolean {
  if (message.direction === "outgoing") return false;
  const senderId = message.sender_id?.trim() ?? "";
  if (senderId === "") return false;
  if (isPersonJid(senderId)) return true;
  const resolvedSource = source ?? message.source ?? null;
  return (
    sourceHasProfilePhotos(resolvedSource) &&
    resolvedSource !== "whatsapp" &&
    /^\d+$/.test(senderId)
  );
}
