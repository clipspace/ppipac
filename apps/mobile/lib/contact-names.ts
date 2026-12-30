/**
 * Shared contact-name validation and lookup for the mobile client.
 *
 * Network payloads contain several kinds of non-names that must never reach a
 * bare, avatar or sheet: masked phone placeholders (`+420∙∙∙∙∙∙∙66`), raw JIDs
 * and LIDs, phone numbers dressed up as names, and generic "Unknown member" /
 * "Someone" fallbacks. Saved contact names, including their LID aliases, are
 * the best label; a push name is only used when no real contact name exists.
 *
 * Everything here is pure and React Native free so it can be tested directly.
 */

export interface ContactNameLike {
  /** Network id (JID/LID/username) or contact row id. */
  id: string;
  name?: string | null;
  nickname?: string | null;
  phone_number?: string | null;
  /** Optional bridge aliases (e.g. a PN/LID twin) when the API exposes them. */
  aliases?: readonly string[] | null;
  alias_ids?: readonly string[] | null;
}

export interface ParticipantNameLike {
  id: string;
  name?: string | null;
  phone_number?: string | null;
}

export interface DeviceNameLike {
  name: string;
  /** Digits only, as `lib/device-contacts.ts` stores them. */
  phoneDigits: string;
}

export interface ChatTitleLike {
  id?: string | null;
  source?: string | null;
  kind?: string | null;
  title?: string | null;
  remote_id?: string | null;
  remoteId?: string | null;
  jid?: string | null;
  username?: string | null;
}

export interface ContactDirectory {
  /** Identity key -> best valid name. Keys include raw ids and phone digits. */
  readonly names: ReadonlyMap<string, string>;
  /** Identity key -> readable phone. */
  readonly phones: ReadonlyMap<string, string>;
  nameFor(id: string | null | undefined): string | null;
  phoneFor(id: string | null | undefined): string | null;
  contactFor(id: string | null | undefined): ContactNameLike | null;
}

const MASK_CHARS = /[\u2219\u2022*●▪…]/u;
const PHONE_ONLY = /^[\d+\-()./\s]+$/u;
const PHONE_INPUT = /^[\d+\-()./\s]+$/u;
const PHONE_JID = /@(s\.whatsapp\.net|c\.us)$/i;
const LID_JID = /@(lid|hosted\.lid)$/i;
const ANY_JID =
  /@(s\.whatsapp\.net|lid|hosted\.lid|hosted|c\.us|g\.us|broadcast|newsletter)$/i;
const UUID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_LIKE = /^\S+@\S+$/u;
// A real display name carries a letter or an emoji/pictograph. Emoji-only
// names such as "🥔" or "🌸" are legitimate group member names.
const NAME_SIGNAL = /\p{L}|\p{Extended_Pictographic}|\p{Emoji_Presentation}/u;

/** Local copy of `formatPhone` so this shared helper has no module cycles. */
function formatPhone(value: string): string {
  const compact = value.replace(/[\s().-]/g, "");
  if (!/^\+\d{8,15}$/.test(compact)) return value;
  const digits = compact.slice(1);
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 12 && digits.startsWith("44")) {
    return `+44 ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  if (digits.length === 12 && digits.startsWith("49")) {
    return `+49 ${digits.slice(2, 5)} ${digits.slice(5)}`;
  }
  const countryLength = Math.min(3, Math.max(1, digits.length - 9));
  const rest = digits.slice(countryLength);
  return `+${digits.slice(0, countryLength)} ${(rest.match(/.{1,3}/g) ?? [rest]).join(" ")}`;
}
const MIN_DIGITS = 6;
const MAX_PHONE_DIGITS = 15;

/** Generic fallbacks that are placeholders, not names people chose. */
const FALLBACK_NAMES = new Set([
  "unknown",
  "unknown member",
  "unknown user",
  "unknown contact",
  "unknown person",
  "contact",
  "contact name",
  "whatsapp",
  "whatsapp user",
  "user",
  "unnamed",
  "no name",
  "null",
  "undefined",
  "none",
  "n/a",
  "na",
  "pending",
  "deleted",
  "someone",
  "somebody",
  "anonymous",
  "nobody",
  "you",
  "member",
  "neznamy",
  "neznamy clen",
  "neznámý",
  "neznámý člen",
  "neznámá",
  "neznámé",
  "nekdo",
  "někdo",
  "neznámy",
  "neznámy člen",
  "niekto",
  "unbekannt",
  "unbekanntes mitglied",
  "jemand",
  "membre inconnu",
  "quelqu'un",
  "desconocido",
  "miembro desconocido",
  "alguien",
  "sconosciuto",
  "membro sconosciuto",
  "qualcuno",
  "nieznany",
  "nieznany czlonek",
  "ktoś",
  "desconhecido",
  "membro desconhecido",
  "alguém",
  "неизвестный",
  "неизвестный участник",
  "кто-то",
  "невідомий",
  "невідомий учасник",
  "хтось",
  "onbekend",
  "onbekend lid",
  "iemand",
  "bilinmeyen",
  "bilinmeyen üye",
  "biri",
  "不明",
  "不明なメンバー",
  "誰か",
  "알 수 없음",
  "알 수 없는 멤버",
  "누군가",
  "未知",
  "未知成员",
  "某人",
  "tidak dikenal",
  "anggota tidak dikenal",
  "seseorang",
  "không rõ",
  "thành viên không rõ",
  "một người",
]);

/**
 * True for an opaque username/contact handle (`d5ifzkzfxtjnzas5yrrzslrzs`)
 * that must never be displayed as a person's name. Mirrors the bridge/server
 * rule: reject long single-token lowercase alphanumeric ids.
 */
export function looksLikeOpaqueHandle(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "" || /\s/u.test(trimmed)) return false;
  if (!/^[a-z0-9._-]+$/u.test(trimmed)) return false;
  const length = trimmed.length;
  if (length < 12) return false;
  if (/\d/.test(trimmed)) return true;
  const hasVowel = /[aeiouy]/.test(trimmed);
  return (length >= 18 && !hasVowel) || length >= 24;
}

/** True when a string carries masked phone glyphs instead of a real name. */
export function isMaskedPlaceholder(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed !== "" && MASK_CHARS.test(trimmed);
}

/**
 * A display-ready, human name — or `null` for any placeholder, raw id, phone
 * number, email/JID, UUID or generic fallback. Emoji names and names with
 * diacritics are allowed; pure digits are not.
 */
export function validDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (name === "" || name.length > 200) return null;
  if (MASK_CHARS.test(name)) return null;
  if (PHONE_ONLY.test(name)) return null;
  if (UUID_SHAPE.test(name)) return null;
  if (ANY_JID.test(name)) return null;
  if (EMAIL_LIKE.test(name)) return null;
  if (looksLikeOpaqueHandle(name)) return null;
  if (!NAME_SIGNAL.test(name)) return null;
  if (FALLBACK_NAMES.has(name.toLowerCase())) return null;
  return name;
}

/**
 * Merge incoming contacts into the cached directory list by id (bootstrap
 * replaces the whole list; `/sync` deltas and `contact.updated` events merge).
 * Returns the same array when nothing changed.
 */
export function mergeContactList<T extends ContactNameLike>(
  current: readonly T[] | undefined,
  incoming: readonly T[],
): T[] {
  const base = current ? [...current] : [];
  const indexById = new Map<string, number>();
  for (let index = 0; index < base.length; index += 1) {
    const id = base[index]?.id;
    if (typeof id === "string" && id !== "") indexById.set(id, index);
  }
  let changed = current === undefined && incoming.length === 0 ? false : incoming.length > 0;
  for (const contact of incoming) {
    const id = typeof contact.id === "string" ? contact.id.trim() : "";
    if (id === "") continue;
    const existingIndex = indexById.get(id);
    if (existingIndex === undefined) {
      indexById.set(id, base.length);
      base.push(contact);
    } else {
      base[existingIndex] = contact;
    }
  }
  return changed || base.length > 0 ? base : [...base];
}

/** True when the value is not a usable human name. */
export function isPlaceholderName(value: unknown): boolean {
  return validDisplayName(value) === null;
}

/**
 * True when a bare numeric string is a WhatsApp LID (14–15 digits) rather
 * than a real E.164 phone number. A leading `+`/`00` or a phone JID user part
 * is still a real phone; bare long digit blobs are never dialable.
 */
export function isBareLidPhone(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const raw = value.trim();
  if (raw === "" || MASK_CHARS.test(raw)) return false;
  if (raw.startsWith("+") || raw.startsWith("00")) return false;
  if (!/^[\d\s().-]+$/u.test(raw)) return false;
  const digits = digitsOf(raw);
  return digits.length >= 14;
}

/**
 * A formatted phone number from a contact/participant row, or `null` when the
 * value is masked, too short/long, a bare LID digit blob, or contains
 * non-phone characters.
 */
export function validPhoneNumber(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "" || MASK_CHARS.test(raw)) return null;
  if (!PHONE_INPUT.test(raw)) return null;
  if (isBareLidPhone(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < MIN_DIGITS || digits.length > MAX_PHONE_DIGITS) {
    return null;
  }
  const normalized = raw.startsWith("+")
    ? raw
    : raw.startsWith("00")
      ? `+${raw.slice(2)}`
      : `+${digits}`;
  return formatPhone(normalized);
}

/** Phone validation that also rejects a LID echoed as its own phone number. */
export function validPhoneNumberForIdentity(
  identity: string | null | undefined,
  value: unknown,
): string | null {
  const phone = validPhoneNumber(value);
  if (phone === null) return null;
  const id = typeof identity === "string" ? identity.trim() : "";
  if (LID_JID.test(id)) {
    const local = digitsOf(localPart(id));
    if (local !== "" && digitsOf(phone) === local) return null;
  }
  return phone;
}

function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

function localPart(value: string): string {
  const noDevice = value.trim().replace(/:\d+@/, "@");
  const at = noDevice.indexOf("@");
  const user = at >= 0 ? noDevice.slice(0, at) : noDevice;
  return user.split(":")[0] ?? user;
}

/**
 * Keys an identity can be looked up under: the raw id (case-insensitive), the
 * JID user part, and — only for phone-like ids — the bare digits. A username
 * containing digits can never masquerade as a phone number.
 */
export function identityLookupKeys(value: string | null | undefined): string[] {
  const raw = typeof value === "string" ? value.trim() : "";
  if (raw === "") return [];
  const keys: string[] = [];
  const add = (candidate: string) => {
    const key = candidate.trim().toLowerCase();
    if (key !== "" && !keys.includes(key)) keys.push(key);
  };
  const noDevice = raw.replace(/:\d+@/, "@");
  add(raw);
  add(noDevice);
  const user = localPart(noDevice);
  add(user);
  const digits = digitsOf(user);
  const numericJid =
    (PHONE_JID.test(noDevice) || LID_JID.test(noDevice)) &&
    /^\d+$/.test(user);
  const phoneInput = PHONE_INPUT.test(noDevice) || PHONE_INPUT.test(user);
  if ((numericJid || phoneInput) && digits.length >= MIN_DIGITS) {
    add(digits);
  }
  if (!UUID_SHAPE.test(raw) && PHONE_INPUT.test(raw)) {
    const rawDigits = digitsOf(raw);
    if (rawDigits.length >= MIN_DIGITS) add(rawDigits);
  }
  return keys;
}

/** Look up an identity in a map keyed by raw ids or their normalized aliases. */
export function lookupIdentityMap<T>(
  map: ReadonlyMap<string, T> | null | undefined,
  id: string | null | undefined,
): T | undefined {
  if (!map || typeof id !== "string") return undefined;
  const raw = id.trim();
  if (raw === "") return undefined;
  const direct = map.get(raw) ?? map.get(raw.toLowerCase());
  if (direct !== undefined) return direct;
  for (const key of identityLookupKeys(raw)) {
    const value = map.get(key) ?? map.get(key.toLowerCase());
    if (value !== undefined) return value;
  }
  return undefined;
}

function lidEcho(id: string, phone: string): boolean {
  if (!LID_JID.test(id)) return false;
  const local = digitsOf(localPart(id));
  return local !== "" && digitsOf(phone) === local;
}

function phoneFromIdentity(value: string | null | undefined): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (raw === "" || MASK_CHARS.test(raw)) return null;
  if (PHONE_JID.test(raw)) {
    const digits = digitsOf(localPart(raw));
    if (digits.length >= MIN_DIGITS && digits.length <= MAX_PHONE_DIGITS) {
      return formatPhone(`+${digits}`);
    }
    return null;
  }
  if (PHONE_INPUT.test(raw)) {
    // Bare 14–15 digit blobs are raw LIDs, not dialable numbers; prefixed
    // E.164 numbers (and 00 international prefixes) still format normally.
    return validPhoneNumber(raw);
  }
  return null;
}

export { phoneFromIdentity };

/** Resolve one sender's display label: contact map, stored push name, phone. */
export function senderDisplayName(
  id: string | null | undefined,
  storedName: string | null | undefined,
  directory?: Pick<ContactDirectory, "nameFor" | "phoneFor"> | null,
): string | null {
  const fromDirectory = validDisplayName(directory?.nameFor(id));
  if (fromDirectory !== null) return fromDirectory;
  const stored = validDisplayName(storedName);
  if (stored !== null) return stored;
  const phone = validPhoneNumberForIdentity(id, directory?.phoneFor(id));
  if (phone !== null) return phone;
  return phoneFromIdentity(id);
}

/** The best display name on a contact row: `name`, then owner nickname. */
export function contactDisplayName(contact: ContactNameLike): string | null {
  return validDisplayName(contact.name) ?? validDisplayName(contact.nickname);
}

interface Candidate {
  value: string;
  score: number;
}

interface ContactCandidate {
  contact: ContactNameLike;
  score: number;
}

function contactScore(contact: ContactNameLike, phone: string | null): number {
  const name = validDisplayName(contact.name);
  const nickname = validDisplayName(contact.nickname);
  const lid = LID_JID.test(contact.id.trim());
  const savedBonus = lid ? 0 : 100;
  if (name) return 1000 + savedBonus;
  if (nickname) return 800 + savedBonus;
  if (phone) return 50 + (lid ? 0 : 10);
  return 1;
}

/**
 * Merge API contacts and group participants into one alias-aware directory.
 *
 * Contacts and participants form small identity graphs (LID id, phone-number
 * JID, stored phone, shared participant phone). Unioning them lets a LID
 * contact's valid name reach the phone-number twin and lets a LID-only
 * participant inherit the saved contact name. Invalid/placeholder names are
 * ignored at every step; a real contact name always beats a push/member name.
 */
export function buildContactDirectory(
  contacts: readonly ContactNameLike[] = [],
  participants: readonly ParticipantNameLike[] = [],
): ContactDirectory {
  const parent = new Map<string, string>();
  const ensure = (key: string) => {
    if (!parent.has(key)) parent.set(key, key);
    return key;
  };
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    let current = key;
    while (parent.get(current) !== root) {
      const next = parent.get(current) ?? root;
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const union = (left: string, right: string) => {
    if (!parent.has(left) || !parent.has(right)) return;
    const a = find(left);
    const b = find(right);
    if (a !== b) parent.set(b, a);
  };

  interface Entity {
    keys: string[];
    names: Candidate[];
    phones: Candidate[];
    contacts: ContactCandidate[];
  }
  const entities: Entity[] = [];
  const addEntity = (keys: string[]): Entity => {
    const unique: string[] = [];
    for (const key of keys) {
      const lower = key.trim().toLowerCase();
      if (lower === "" || unique.includes(lower)) continue;
      unique.push(lower);
      ensure(lower);
    }
    for (let index = 1; index < unique.length; index += 1) {
      union(unique[0]!, unique[index]!);
    }
    const entity: Entity = { keys: unique, names: [], phones: [], contacts: [] };
    entities.push(entity);
    return entity;
  };

  for (const contact of contacts) {
    const id = typeof contact.id === "string" ? contact.id.trim() : "";
    if (id === "") continue;
    const phoneRaw = contact.phone_number?.trim() ?? "";
    const phone = validPhoneNumber(phoneRaw);
    const usablePhone = phone && !lidEcho(id, phone) ? phone : null;
    const keys = [...identityLookupKeys(id)];
    for (const alias of [
      ...(contact.aliases ?? []),
      ...(contact.alias_ids ?? []),
    ]) {
      if (typeof alias === "string") keys.push(...identityLookupKeys(alias));
    }
    if (usablePhone) keys.push(...identityLookupKeys(phoneRaw));
    if (keys.length === 0) continue;
    const entity = addEntity(keys);
    const lid = LID_JID.test(id);
    const savedBonus = lid ? 0 : 100;
    const name = validDisplayName(contact.name);
    const nickname = validDisplayName(contact.nickname);
    if (name) {
      entity.names.push({ value: name, score: 1000 + savedBonus });
    }
    if (nickname) {
      entity.names.push({ value: nickname, score: 800 + savedBonus });
    }
    if (usablePhone) {
      entity.phones.push({ value: usablePhone, score: 200 + savedBonus });
    }
    entity.contacts.push({
      contact,
      score: contactScore(contact, usablePhone),
    });
  }

  for (const participant of participants) {
    const id = typeof participant.id === "string" ? participant.id.trim() : "";
    if (id === "") continue;
    const phoneRaw = participant.phone_number?.trim() ?? "";
    const phone = validPhoneNumber(phoneRaw);
    const usablePhone = phone && !lidEcho(id, phone) ? phone : null;
    const keys = [...identityLookupKeys(id)];
    if (usablePhone) keys.push(...identityLookupKeys(phoneRaw));
    if (keys.length === 0) continue;
    const entity = addEntity(keys);
    const name = validDisplayName(participant.name);
    if (name) entity.names.push({ value: name, score: 100 });
    if (usablePhone) entity.phones.push({ value: usablePhone, score: 100 });
  }

  const bestNames = new Map<string, Candidate>();
  const bestPhones = new Map<string, Candidate>();
  const bestContacts = new Map<string, ContactCandidate>();
  for (const entity of entities) {
    if (entity.keys.length === 0) continue;
    const root = find(entity.keys[0]!);
    for (const candidate of entity.names) {
      const current = bestNames.get(root);
      if (!current || candidate.score > current.score) {
        bestNames.set(root, candidate);
      }
    }
    for (const candidate of entity.phones) {
      const current = bestPhones.get(root);
      if (!current || candidate.score > current.score) {
        bestPhones.set(root, candidate);
      }
    }
    for (const candidate of entity.contacts) {
      const current = bestContacts.get(root);
      if (!current || candidate.score > current.score) {
        bestContacts.set(root, candidate);
      }
    }
  }

  const names = new Map<string, string>();
  const phones = new Map<string, string>();
  const contactByIdentity = new Map<string, ContactNameLike>();
  for (const key of parent.keys()) {
    const root = find(key);
    const name = bestNames.get(root)?.value;
    if (name) names.set(key, name);
    const phone = bestPhones.get(root)?.value;
    if (phone) phones.set(key, phone);
    const contact = bestContacts.get(root)?.contact;
    if (contact) contactByIdentity.set(key, contact);
  }

  const nameFor = (id: string | null | undefined): string | null => {
    const value = lookupIdentityMap(names, id);
    return typeof value === "string" ? validDisplayName(value) : null;
  };
  const phoneFor = (id: string | null | undefined): string | null => {
    const value = lookupIdentityMap(phones, id);
    return typeof value === "string" ? validPhoneNumber(value) : null;
  };
  const contactFor = (id: string | null | undefined): ContactNameLike | null =>
    lookupIdentityMap(contactByIdentity, id) ?? null;

  return { names, phones, nameFor, phoneFor, contactFor };
}

export const EMPTY_CONTACT_DIRECTORY: ContactDirectory = buildContactDirectory();

function matchesDigits(left: string, right: string): boolean {
  if (left.length < MIN_DIGITS || right.length < MIN_DIGITS) return false;
  return left === right || left.endsWith(right) || right.endsWith(left);
}

function deviceContactName(
  identities: readonly string[],
  deviceContacts: readonly DeviceNameLike[] | undefined,
): string | null {
  if (!deviceContacts || deviceContacts.length === 0) return null;
  const candidates = identities
    .map((value) => digitsOf(value))
    .filter((digits) => digits.length >= MIN_DIGITS);
  if (candidates.length === 0) return null;
  let best: DeviceNameLike | null = null;
  let bestLength = -1;
  for (const contact of deviceContacts) {
    const name = validDisplayName(contact.name);
    if (!name) continue;
    const saved = digitsOf(contact.phoneDigits ?? "");
    if (saved.length < MIN_DIGITS) continue;
    if (!candidates.some((candidate) => matchesDigits(saved, candidate))) {
      continue;
    }
    if (saved.length > bestLength) {
      best = contact;
      bestLength = saved.length;
    }
  }
  return best ? validDisplayName(best.name) : null;
}

function chatIdentities(chat: ChatTitleLike): string[] {
  const values = [
    chat.remote_id,
    chat.remoteId,
    chat.jid,
    chat.username,
    chat.id,
  ];
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed !== "" && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

/**
 * The title a direct chat should show: saved contact name, LID alias, device
 * address-book name, a valid stored title, then a formatted phone number — or
 * `null` when only a masked placeholder/raw LID exists. Group titles keep their
 * subject unless it is itself a masked/numeric placeholder.
 */
export function resolveChatTitle(
  chat: ChatTitleLike | null | undefined,
  directory: ContactDirectory = EMPTY_CONTACT_DIRECTORY,
  deviceContacts: readonly DeviceNameLike[] = [],
): string | null {
  if (!chat) return null;
  const rawTitle =
    typeof chat.title === "string" ? chat.title.trim() : "";
  const direct = (chat.kind ?? "direct") === "direct";
  const identities = chatIdentities(chat);

  if (!direct) {
    if (rawTitle === "") return null;
    if (MASK_CHARS.test(rawTitle)) return null;
    if (PHONE_ONLY.test(rawTitle)) return null;
    if (UUID_SHAPE.test(rawTitle)) return null;
    if (ANY_JID.test(rawTitle)) return null;
    return rawTitle;
  }

  const titleIsPhoneLike =
    rawTitle !== "" && !MASK_CHARS.test(rawTitle) && PHONE_ONLY.test(rawTitle);
  const titleDigits = titleIsPhoneLike ? digitsOf(rawTitle) : "";
  const lidDigits = identities
    .filter((id) => LID_JID.test(id))
    .map((id) => digitsOf(localPart(id)))
    .filter((digits) => digits !== "");
  const titleIsRawLid =
    titleDigits !== "" && lidDigits.some((digits) => digits === titleDigits);
  const lookupIds = titleIsPhoneLike
    ? [...identities, rawTitle]
    : identities;

  if (chat.source === "sms") {
    const deviceName = deviceContactName(lookupIds, deviceContacts);
    if (deviceName) return deviceName;
    for (const id of lookupIds) {
      const name = directory.nameFor(id);
      if (name) return name;
    }
    const validTitle = validDisplayName(rawTitle);
    if (validTitle) return validTitle;
    return phoneFromIdentity(rawTitle);
  }

  for (const id of lookupIds) {
    const name = directory.nameFor(id);
    if (name) return name;
  }
  const deviceName = deviceContactName(
    [...lookupIds, rawTitle],
    deviceContacts,
  );
  if (deviceName) return deviceName;
  const validTitle = validDisplayName(rawTitle);
  if (validTitle) return validTitle;
  for (const id of lookupIds) {
    const phone = directory.phoneFor(id);
    if (phone) return phone;
  }
  for (const id of lookupIds) {
    const phone = phoneFromIdentity(id);
    if (phone) return phone;
  }
  return titleIsRawLid ? null : phoneFromIdentity(rawTitle);
}

/** The contact row behind a direct chat (identity or phone alias, not title). */
export function contactForChat(
  chat: ChatTitleLike | null | undefined,
  directory: ContactDirectory,
): ContactNameLike | null {
  if (!chat) return null;
  const rawTitle =
    typeof chat.title === "string" ? chat.title.trim() : "";
  const ids = chatIdentities(chat);
  if (
    rawTitle !== "" &&
    !MASK_CHARS.test(rawTitle) &&
    PHONE_ONLY.test(rawTitle)
  ) {
    ids.push(rawTitle);
  }
  for (const id of ids) {
    const contact = directory.contactFor(id);
    if (contact) return contact;
  }
  return null;
}

/**
 * Resolve a group participant's display name from the directory, falling back
 * to a valid participant name, formatted phone, then a neutral placeholder.
 */
export function participantDisplayName(
  participant: ParticipantNameLike,
  directory?: Pick<ContactDirectory, "nameFor" | "phoneFor"> | null,
  fallback = "Unknown member",
): string {
  const fromDirectory = validDisplayName(directory?.nameFor(participant.id));
  if (fromDirectory) return fromDirectory;
  const ownName = validDisplayName(participant.name);
  if (ownName) return ownName;
  const phone =
    validPhoneNumberForIdentity(
      participant.id,
      directory?.phoneFor(participant.id),
    ) ??
    validPhoneNumberForIdentity(participant.id, participant.phone_number);
  if (phone) return phone;
  return fallback;
}
