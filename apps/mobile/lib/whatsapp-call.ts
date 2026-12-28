import { Linking } from "react-native";
import type { ChatParticipant, Contact } from "@ppipac/contracts";

import { callMessageInfo } from "./call-message";
import {
  buildContactDirectory,
  contactDisplayName,
  isBareLidPhone,
  isMaskedPlaceholder,
  validDisplayName,
  validPhoneNumber,
} from "./contact-names";
import { senderPhone } from "./sender-label";
import type { BetaChat, BetaMessage } from "./types";

/** Shortest digit string we are willing to treat as a phone number. */
const MIN_DIALABLE_DIGITS = 6;

/** A chat title that is just a phone number (call-only chats are titled so). */
const PHONE_TITLE = /^\+?\d[\d\s()-]{6,}$/;

/**
 * Digits ready for `wa.me` / `tel:`. Keeps every digit, including leading
 * zeros (some countries need them for local dialing), and rejects anything too
 * short to be a number rather than opening a broken link.
 */
export function dialablePhone(phone: string | null | undefined): string | null {
  if (typeof phone !== "string") return null;
  if (isMaskedPlaceholder(phone) || isBareLidPhone(phone)) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= MIN_DIALABLE_DIGITS ? digits : null;
}

export function whatsappCallUrl(digits: string): string {
  return `https://wa.me/${digits}`;
}

export function telUrl(digits: string): string {
  return `tel:${digits}`;
}

/**
 * Open a WhatsApp call/chat with this number, falling back to the phone dialer
 * when no handler accepts `wa.me`. Same try-next-URI approach as the pairing
 * deeplink; returns whether anything opened.
 */
export async function openWhatsAppCall(
  phone: string | null | undefined,
): Promise<boolean> {
  const digits = dialablePhone(phone);
  if (!digits) return false;
  try {
    await Linking.openURL(whatsappCallUrl(digits));
    return true;
  } catch {
    // No WhatsApp or browser handler for wa.me; try the dialer instead.
  }
  try {
    await Linking.openURL(telUrl(digits));
    return true;
  } catch {
    return false;
  }
}

export interface WhatsAppCallPhoneInput {
  chat:
    | (Pick<BetaChat, "source" | "kind" | "title"> &
        Partial<Pick<BetaChat, "id" | "remote_id">>)
    | null
    | undefined;
  participants?: readonly ChatParticipant[];
  contacts?: readonly Contact[];
  messages?: readonly BetaMessage[];
}

function acceptedPhone(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  return dialablePhone(value) === null ? null : value.trim();
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * The number a 1:1 WhatsApp chat can call, or `null`.
 *
 * The chat contract has no remote id, so the peer's number is resolved from
 * the direct participants the server returns (network id + shared phone), a
 * phone-shaped title, loaded incoming senders/call metadata, and finally the
 * contact book. Groups and non-WhatsApp chats never expose a call action.
 */
export function whatsappCallPhone(
  input: WhatsAppCallPhoneInput,
): string | null {
  const { chat, participants = [], contacts = [], messages = [] } = input;
  if (
    !chat ||
    chat.source !== "whatsapp" ||
    (chat.kind ?? "direct") !== "direct"
  ) {
    return null;
  }
  const title = chat.title?.trim() ?? "";
  const titleDigits = digitsOnly(title);
  const titlePhone =
    validPhoneNumber(title) !== null &&
    titleDigits.length >= MIN_DIALABLE_DIGITS &&
    PHONE_TITLE.test(title);
  const directory = buildContactDirectory(contacts, participants);
  const titleName = validDisplayName(title);
  const identityContact =
    directory.contactFor(chat.remote_id ?? null) ??
    directory.contactFor(chat.id ?? null) ??
    directory.contactFor(title);
  const titlePhoneContact = titlePhone
    ? (directory.contactFor(title) ??
      contacts.find((contact) => {
        const phone = validPhoneNumber(contact.phone_number);
        return phone !== null && digitsOnly(phone) === titleDigits;
      }))
    : undefined;
  const matchedByName =
    titleName !== null
      ? contacts.find((contact) => contactDisplayName(contact) === titleName)
      : undefined;
  const matchedContact =
    titlePhoneContact ?? matchedByName ?? identityContact;
  const participantById = (id: string) =>
    participants.find((participant) => participant.id === id);
  const selfIds = new Set(
    messages
      .filter((message) => message.direction === "outgoing")
      .map((message) => message.sender_id?.trim() ?? "")
      .filter((id) => id !== ""),
  );

  // 1. The server's direct participants: the peer carries their network id
  // (and often the shared phone) even when no message history is loaded yet.
  for (const participant of participants) {
    if (selfIds.has(participant.id)) continue;
    const contactPhone =
      directory.phoneFor(participant.id) ??
      matchedContact?.phone_number ??
      null;
    const resolved = acceptedPhone(
      senderPhone(participant.id, participant, contactPhone),
    );
    if (resolved) return resolved;
  }

  // 2. A call-only chat is titled by the caller's real phone number.
  if (titlePhone) {
    const resolved = acceptedPhone(title);
    if (resolved) return resolved;
  }

  // 3. Loaded messages: call metadata names the caller explicitly; other
  // incoming senders resolve through the same JID/LID rules as bubbles.
  for (const message of messages) {
    if (message.direction === "outgoing") continue;
    if (message.kind === "call") {
      const caller = acceptedPhone(callMessageInfo(message).callerPhoneNumber);
      if (caller) return caller;
    }
    const senderId = message.sender_id?.trim() ?? "";
    if (senderId === "") continue;
    const resolved = acceptedPhone(
      senderPhone(
        senderId,
        participantById(senderId),
        directory.phoneFor(senderId) ??
          matchedContact?.phone_number ??
          null,
      ),
    );
    if (resolved) return resolved;
  }

  // 4. The contact book row matched by title/identity or phone digits.
  if (matchedContact) {
    const resolved = acceptedPhone(
      senderPhone(
        matchedContact.id,
        participantById(matchedContact.id),
        directory.phoneFor(matchedContact.id) ??
          matchedContact.phone_number,
      ),
    );
    if (resolved) return resolved;
  }

  if (titlePhone) {
    const resolved = acceptedPhone(
      senderPhone(
        chat.remote_id ?? title,
        null,
        directory.phoneFor(chat.remote_id ?? title) ?? title,
      ),
    );
    if (resolved) return resolved;
  }

  return null;
}
