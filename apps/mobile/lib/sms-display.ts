/**
 * How an SMS chat is named on screen.
 *
 * The server titles an SMS chat by its E.164 phone (or whatever the device
 * contact was called when the chat was created). The phone's own address book
 * is the freshest name for that number, so rows and the chat header overlay it
 * when the contacts cache knows the number. Pure and React Native free so the
 * matching rules can be tested.
 */

import type { ChatSource } from "./types";
import { validDisplayName } from "./contact-names";

export interface SmsContactLike {
  name: string;
  /** Digits only, as `lib/device-contacts.ts` stores them. */
  phoneDigits: string;
}

export interface SmsChatLike {
  source?: ChatSource | null;
  title?: string | null;
  /** The server's peer id when exposed: the E.164 phone for SMS. */
  remote_id?: string | null;
}

/** Same normalisation as device contacts: keep digits, drop formatting. */
export function smsDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/**
 * A saved name matches when the digits are equal or one ends with the other
 * (contacts often omit the country code). Six digits is the floor, the same as
 * the device-contact lookup, so a short local number cannot match everyone.
 */
const MIN_MATCH_DIGITS = 6;

function matches(left: string, right: string): boolean {
  if (left.length < MIN_MATCH_DIGITS || right.length < MIN_MATCH_DIGITS) {
    return false;
  }
  return left === right || left.endsWith(right) || right.endsWith(left);
}

/** The saved device-contact name for an SMS chat, or null. */
export function smsContactName(
  chat: SmsChatLike | null | undefined,
  contacts: readonly SmsContactLike[],
): string | null {
  if (!chat || chat.source !== "sms") return null;
  const phone = smsDigits(chat.remote_id ?? chat.title);
  if (phone.length < MIN_MATCH_DIGITS) return null;
  let best: SmsContactLike | null = null;
  for (const contact of contacts) {
    const saved = smsDigits(contact.phoneDigits);
    if (!matches(saved, phone)) continue;
    // Prefer the longest saved number: an exact country-code match beats a
    // short local one when both end with the same subscriber digits.
    if (!best || saved.length > smsDigits(best.phoneDigits).length) {
      best = contact;
    }
  }
  return best ? validDisplayName(best.name) : null;
}

/**
 * The title a chat row/header should render: the device-contact name for SMS
 * when known, otherwise the server title untouched. Non-SMS chats are never
 * rewritten.
 */
export function displayChatTitle(
  chat: SmsChatLike | null | undefined,
  contacts: readonly SmsContactLike[],
): string | null {
  if (!chat) return null;
  return smsContactName(chat, contacts) ?? chat.title ?? null;
}
