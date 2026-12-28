/**
 * Pure contact/identity matching shared by the inbox filter, the share
 * picker, and local fallbacks in global search.
 *
 * A chat or contact matches when the trimmed query appears case-insensitively
 * in its title, a username/JID/remote id, a linked contact's name/nickname/
 * phone number, local labels/nickname preferences, a device address-book name
 * saved for one of its phone numbers, or when a phone-like query's normalized
 * digits (at least four) match any phone/JID digits regardless of formatting.
 *
 * Message previews are only searched for conversations that are not muted:
 * searching must not expose what arrived in a muted chat.
 */

import type { BetaChat, BetaMessage, ChatRow } from "./types";
import { foldSearchText } from "./search-fold";

export interface DeviceContactLike {
  name: string;
  /** Digits only; when omitted the phone fields are normalized instead. */
  phoneDigits?: string | null;
  phone_number?: string | null;
  phoneNumber?: string | null;
  phone?: string | null;
}

export interface ChatPrefsLike {
  labels?: readonly string[] | null;
  nickname?: string | null;
}

export interface ContactLike {
  id: string;
  name?: string | null;
  nickname?: string | null;
  phone_number?: string | null;
  username?: string | null;
}

/** Structural shape of a chat; real rows may also carry network ids. */
export interface ChatLike {
  id?: string;
  title?: string | null;
  muted?: boolean;
  labels?: readonly string[] | null;
  last_message_preview?: string | null;
  account_id?: string | null;
  source?: string | null;
  username?: string | null;
  remote_id?: string | null;
  remoteId?: string | null;
  jid?: string | null;
  handle?: string | null;
}

export type DeviceContactNameLookup = (
  phoneDigits: string,
  chat: ChatLike,
) => string | null | undefined;

export interface ContactSearchOptions {
  /** Linked contact records (name, nickname, phone_number, id/JID). */
  contacts?: readonly ContactLike[];
  /** Direct device-local labels for this chat. */
  labels?: readonly string[] | null;
  /** Direct device-local nickname for this chat. */
  nickname?: string | null;
  /** Per-chat preferences map, one preferences object, or a lookup fn. */
  prefs?:
    | Record<string, ChatPrefsLike | undefined>
    | ChatPrefsLike
    | ((chat: ChatLike) => ChatPrefsLike | undefined);
  /** Device address-book entries with saved names and phone digits. */
  deviceContacts?: readonly DeviceContactLike[];
  /** Resolve a saved device-contact name from phone digits (or a chat). */
  lookupDeviceContactName?: DeviceContactNameLookup;
  deviceContactLookup?: DeviceContactNameLookup;
  lookupDeviceContact?: DeviceContactNameLookup;
  findDeviceContactName?: DeviceContactNameLookup;
  deviceContactName?: DeviceContactNameLookup;
  /** Whether an unmuted chat's last-message preview may match (default true). */
  includePreview?: boolean;
}

export type ContactSearchContext = ContactSearchOptions;
export type ChatSearchTarget =
  | BetaChat
  | ChatRow
  | ChatLike
  | ContactLike;

export const MIN_PHONE_QUERY_DIGITS = 4;
const MIN_PHONE_LINK_DIGITS = 6;
const PHONE_FORMATTING = /^[\d+\-()./\s]+$/;
const UUID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizePhoneDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Digits of a query that is only a phone number plus common formatting. */
export function phoneQueryDigits(query: string): string {
  const trimmed = query.trim();
  if (!trimmed || !PHONE_FORMATTING.test(trimmed)) return "";
  const digits = normalizePhoneDigits(trimmed);
  return digits.length >= MIN_PHONE_QUERY_DIGITS ? digits : "";
}

function comparablePhones(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.length < MIN_PHONE_LINK_DIGITS || right.length < MIN_PHONE_LINK_DIGITS) {
    return false;
  }
  return left.endsWith(right) || right.endsWith(left);
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function localPart(value: string): string {
  return value.trim().replace(/^@/, "").split("@")[0] ?? "";
}

function isUuidLike(value: string): boolean {
  return UUID_SHAPE.test(value.trim());
}

function looksLikeContact(target: ChatSearchTarget): target is ContactLike {
  if (!target || typeof target !== "object") return false;
  const item = target as unknown as Record<string, unknown>;
  if ("chat" in item && item.chat && typeof item.chat === "object") return false;
  if ("title" in item) return false;
  return (
    typeof item.id === "string" &&
    ("phone_number" in item || "nickname" in item) &&
    "name" in item
  );
}

interface UnwrappedTarget {
  chat: ChatLike;
  previews: string[];
  directContact?: ContactLike;
}

function unwrapTarget(target: ChatSearchTarget): UnwrappedTarget {
  if (looksLikeContact(target)) {
    const contact = target;
    const chat: ChatLike = {
      id: contact.id,
      title: "",
      username: contact.username ?? contact.id,
      remote_id: contact.id,
      muted: false,
    };
    return { chat, previews: [], directContact: contact };
  }
  const item = target as unknown as Partial<ChatRow> & ChatLike;
  if (item.chat && typeof item.chat === "object") {
    const chat = item.chat as ChatLike;
    const previews: string[] = [];
    const chatPreview = trimmed(chat.last_message_preview);
    if (chatPreview) previews.push(chatPreview);
    const message = item.last_message as Partial<BetaMessage> | null | undefined;
    const messageText = trimmed(message?.text);
    if (messageText) previews.push(messageText);
    return { chat, previews };
  }
  const chat = target as unknown as ChatLike;
  const preview = trimmed(chat.last_message_preview);
  return { chat, previews: preview ? [preview] : [] };
}

function chatIdentityStrings(chat: ChatLike): string[] {
  const values = [
    trimmed(chat.username),
    trimmed(chat.remote_id),
    trimmed(chat.remoteId),
    trimmed(chat.jid),
    trimmed(chat.handle),
    trimmed(chat.id),
  ];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value || isUuidLike(value)) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
    const local = localPart(value);
    if (local && local.toLowerCase() !== key) {
      const localKey = local.toLowerCase();
      if (!seen.has(localKey)) {
        seen.add(localKey);
        result.push(local);
      }
    }
  }
  return result;
}

function linkedContacts(
  chat: ChatLike,
  identities: readonly string[],
  contacts: readonly ContactLike[],
): ContactLike[] {
  if (contacts.length === 0) return [];
  const identityKeys = new Set(identities.map((value) => value.toLowerCase()));
  const title = trimmed(chat.title).toLowerCase();
  const phoneTargets = new Set<string>();
  const addPhoneTarget = (value: string | null | undefined) => {
    const digits = normalizePhoneDigits(value);
    if (digits.length >= MIN_PHONE_LINK_DIGITS) phoneTargets.add(digits);
  };
  addPhoneTarget(chat.title);
  for (const identity of identities) addPhoneTarget(identity);

  const matches: ContactLike[] = [];
  for (const contact of contacts) {
    const id = trimmed(contact.id);
    const idLower = id.toLowerCase();
    const idLocal = localPart(id).toLowerCase();
    const name = trimmed(contact.name).toLowerCase();
    const nickname = trimmed(contact.nickname).toLowerCase();
    const username = trimmed(contact.username).toLowerCase();
    const phoneDigits = normalizePhoneDigits(contact.phone_number);
    const idDigits = normalizePhoneDigits(id);
    const linkedById =
      idLower !== "" &&
      (identityKeys.has(idLower) ||
        (idLocal !== "" && identityKeys.has(idLocal)));
    const linkedByTitle =
      title !== "" &&
      ((name !== "" && title === name) ||
        (nickname !== "" && title === nickname) ||
        (idLower !== "" && title === idLower) ||
        (idLocal !== "" && title === idLocal) ||
        (username !== "" && title === username));
    let linkedByPhone = false;
    if (phoneDigits || idDigits) {
      for (const target of phoneTargets) {
        if (
          comparablePhones(target, phoneDigits) ||
          comparablePhones(target, idDigits)
        ) {
          linkedByPhone = true;
          break;
        }
      }
    }
    if (linkedById || linkedByTitle || linkedByPhone) matches.push(contact);
  }
  return matches;
}

function resolvePrefs(
  chat: ChatLike,
  options: ContactSearchOptions,
): ChatPrefsLike {
  const merged: { labels: string[]; nickname: string | null } = {
    labels: [],
    nickname: null,
  };
  const merge = (entry: ChatPrefsLike | null | undefined) => {
    if (!entry || typeof entry !== "object") return;
    for (const label of entry.labels ?? []) {
      const value = trimmed(label);
      if (value) merged.labels.push(value);
    }
    const nickname = trimmed(entry.nickname);
    if (nickname) merged.nickname = nickname;
  };
  merge({ labels: options.labels, nickname: options.nickname });
  const prefs = options.prefs;
  if (typeof prefs === "function") {
    merge(prefs(chat));
  } else if (prefs && typeof prefs === "object") {
    const record = prefs as Record<string, unknown> & ChatPrefsLike;
    if (Array.isArray(record.labels) || typeof record.nickname === "string") {
      merge(record);
    }
    const chatId = trimmed(chat.id);
    if (chatId) {
      const entry = (prefs as Record<string, unknown>)[chatId];
      if (entry && typeof entry === "object") merge(entry as ChatPrefsLike);
    }
  }
  return merged;
}

function deviceContactDigits(contact: DeviceContactLike): string {
  return normalizePhoneDigits(
    contact.phoneDigits ??
      contact.phone_number ??
      contact.phoneNumber ??
      contact.phone ??
      "",
  );
}

function deviceSavedNames(
  phoneCandidates: readonly string[],
  chat: ChatLike,
  options: ContactSearchOptions,
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const addName = (value: unknown) => {
    const name = trimmed(value);
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  const lookup =
    options.lookupDeviceContactName ??
    options.deviceContactLookup ??
    options.lookupDeviceContact ??
    options.findDeviceContactName ??
    options.deviceContactName;
  const searches = new Set<string>();
  for (const digits of phoneCandidates) {
    if (digits.length < MIN_PHONE_LINK_DIGITS) continue;
    searches.add(digits);
    if (digits.length > 9) searches.add(digits.slice(-9));
    if (digits.length > 10) searches.add(digits.slice(-10));
  }
  if (lookup) {
    for (const digits of searches) {
      try {
        addName(lookup(digits, chat));
      } catch {
        // A lookup failure must not break typing in the search field.
      }
    }
  }
  if (options.deviceContacts?.length) {
    for (const contact of options.deviceContacts) {
      const digits = deviceContactDigits(contact);
      if (digits.length < MIN_PHONE_LINK_DIGITS) continue;
      for (const candidate of searches) {
        if (comparablePhones(candidate, digits)) {
          addName(contact.name);
          break;
        }
      }
    }
  }
  return names;
}

export interface ContactSearchFields {
  texts: string[];
  digits: string[];
}

export function contactSearchFields(
  target: ChatSearchTarget,
  options: ContactSearchOptions = {},
): ContactSearchFields {
  const { chat, previews, directContact } = unwrapTarget(target);
  const texts: string[] = [];
  const digits = new Set<string>();
  const seenTexts = new Set<string>();
  const addText = (value: unknown) => {
    const text = trimmed(value);
    if (!text) return;
    const key = text.toLowerCase();
    if (seenTexts.has(key)) return;
    seenTexts.add(key);
    texts.push(text);
  };
  const addDigits = (value: string | null | undefined) => {
    const normalized = normalizePhoneDigits(value);
    if (normalized.length >= MIN_PHONE_QUERY_DIGITS) digits.add(normalized);
  };

  const title = trimmed(chat.title);
  addText(title);
  addDigits(title);

  const identities = chatIdentityStrings(chat);
  for (const identity of identities) {
    addText(identity);
    addDigits(identity);
  }

  for (const label of chat.labels ?? []) addText(label);
  const prefs = resolvePrefs(chat, options);
  for (const label of prefs.labels ?? []) addText(label);
  addText(prefs.nickname);

  const contacts = directContact
    ? [directContact]
    : linkedContacts(chat, identities, options.contacts ?? []);
  const phoneCandidates = new Set<string>();
  const addCandidate = (value: string | null | undefined) => {
    const normalized = normalizePhoneDigits(value);
    if (normalized.length >= MIN_PHONE_LINK_DIGITS) phoneCandidates.add(normalized);
  };
  addCandidate(title);
  for (const identity of identities) addCandidate(identity);

  for (const contact of contacts) {
    addText(contact.name);
    addText(contact.nickname);
    addText(contact.username);
    const id = trimmed(contact.id);
    if (id) {
      addText(id);
      const local = localPart(id);
      if (local) addText(local);
      addDigits(id);
      addCandidate(id);
    }
    // Phone numbers are matched digit-normalized below, not as raw text, so
    // a too-short (<4 digit) query cannot hit a formatted number by accident.
    addDigits(contact.phone_number);
    addCandidate(contact.phone_number);
  }

  for (const name of deviceSavedNames([...phoneCandidates], chat, options)) {
    addText(name);
  }

  if (!chat.muted && options.includePreview !== false) {
    for (const preview of previews) {
      addText(preview);
      addDigits(preview);
    }
  }

  return { texts, digits: [...digits] };
}

function matchesText(texts: readonly string[], needle: string): boolean {
  return texts.some((text) => foldSearchText(text).includes(needle));
}

export function chatMatchesQuery(
  target: ChatSearchTarget,
  query: string,
  options: ContactSearchOptions = {},
): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const needle = foldSearchText(raw);
  const { texts, digits } = contactSearchFields(target, options);
  if (matchesText(texts, needle)) return true;
  const queryDigits = phoneQueryDigits(raw);
  return queryDigits !== "" && digits.some((value) => value.includes(queryDigits));
}

export function contactMatchesQuery(
  contact: ContactLike,
  query: string,
  options: ContactSearchOptions = {},
): boolean {
  return chatMatchesQuery(contact, query, options);
}

export function filterChatsByQuery<T extends ChatSearchTarget>(
  chats: readonly T[],
  query: string,
  options: ContactSearchOptions = {},
): T[] {
  const needle = query.trim();
  if (!needle) return [...chats];
  return chats.filter((chat) => chatMatchesQuery(chat, needle, options));
}

/** Backwards-compatible ChatRow wrapper used by `chat-search.ts`. */
export function chatMatchesContactSearch(
  row: ChatRow,
  query: string,
  context: ContactSearchContext = {},
): boolean {
  return chatMatchesQuery(row, query, context);
}

export function filterChatRowsByContact(
  rows: readonly ChatRow[],
  query: string,
  context: ContactSearchContext = {},
): ChatRow[] {
  return filterChatsByQuery(rows, query, context);
}
