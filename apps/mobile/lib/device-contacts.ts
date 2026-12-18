/**
 * Device address-book contacts for the composer's `@` picker.
 *
 * The picker only ever mentions people who are already chat participants, so
 * the address book is just a name overlay: match a participant's phone number
 * against the people the user saved on the phone and show the saved name with
 * the canonical ppipac/WhatsApp handle underneath.
 *
 * Nothing here runs at app start: the first call happens when the user opens
 * the `@` list, and that is also when the permission is requested. Once denied
 * (or denied before in a previous launch), the module stays quiet and callers
 * fall back to participant names.
 *
 * `expo-contacts` is a native module added after the 0.6.0 runtime shipped, so
 * an older APK on that runtime has no `ExpoContacts`. The module is therefore
 * loaded with a dynamic `import()` only when the picker opens, never at bundle
 * evaluation, and a missing native module simply marks contacts unavailable.
 */

import { Platform } from "react-native";

import { kv } from "./kv";

type ContactsModule = typeof import("expo-contacts/legacy");

export interface DeviceContact {
  /** The name as saved in the phone's address book. */
  name: string;
  /** Digits only, using the same normalisation as contact-profile-sheet.tsx. */
  phoneDigits: string;
}

const CACHE_KEY = "ppipac.deviceContacts.v1";
const DENIED_KEY = "ppipac.deviceContacts.denied.v1";
const TTL_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 200;
/** A shorter string is not a usable phone match (same floor as the profile sheet). */
const MIN_PHONE_DIGITS = 6;

interface CachedContacts {
  savedAt: number;
  contacts: DeviceContact[];
}

let memory: CachedContacts | null = null;
let persistedRead = false;
let denialRead = false;
let deniedBefore = false;
let askedThisSession = false;
let pending: Promise<DeviceContact[]> | null = null;
let contactsModule: ContactsModule | null = null;
let contactsUnavailable = false;

/**
 * Load `expo-contacts` lazily so a bundle shipped over OTA to an APK built
 * before the module existed does not evaluate it at startup. The dynamic
 * import stays a real `import()` (Metro turns it into an async require), never
 * a top-level require. A rejection marks contacts unavailable for this launch.
 */
async function loadContactsModule(): Promise<ContactsModule | null> {
  if (contactsModule) return contactsModule;
  if (contactsUnavailable || Platform.OS === "web") return null;
  try {
    const imported = (await import("expo-contacts/legacy")) as ContactsModule & {
      default?: ContactsModule;
    };
    contactsModule = imported.default ?? imported;
    return contactsModule;
  } catch {
    contactsUnavailable = true;
    return null;
  }
}

/** The same normalisation contact-profile-sheet.tsx uses for sender matching. */
export function phoneDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function isFresh(entry: CachedContacts): boolean {
  return Date.now() - entry.savedAt < TTL_MS;
}

function isDeviceContact(value: unknown): value is DeviceContact {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DeviceContact>;
  return typeof item.name === "string" && typeof item.phoneDigits === "string";
}

function parseCache(raw: string | null): CachedContacts | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedContacts>;
    if (typeof parsed.savedAt !== "number" || !Array.isArray(parsed.contacts)) {
      return null;
    }
    const contacts = parsed.contacts.filter(isDeviceContact);
    return { savedAt: parsed.savedAt, contacts };
  } catch {
    return null;
  }
}

async function readPersisted(): Promise<CachedContacts | null> {
  if (persistedRead) return memory;
  persistedRead = true;
  try {
    const cached = parseCache(await kv.getItem(CACHE_KEY));
    if (cached) {
      memory = cached;
      return cached;
    }
  } catch {
    // A corrupt or unavailable store just means an empty cache.
  }
  return null;
}

async function hasPersistedDenial(): Promise<boolean> {
  if (denialRead) return deniedBefore;
  denialRead = true;
  try {
    deniedBefore = (await kv.getItem(DENIED_KEY)) === "1";
  } catch {
    deniedBefore = false;
  }
  return deniedBefore;
}

async function rememberDenial(): Promise<void> {
  deniedBefore = true;
  denialRead = true;
  try {
    await kv.setItem(DENIED_KEY, "1");
  } catch {
    // Remembering the denial is best effort; the OS also stops re-prompting.
  }
}

async function persist(entry: CachedContacts): Promise<void> {
  try {
    await kv.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Persistence is an optimisation; the in-memory cache still works.
  }
}

/** Synchronous snapshot for the first render of a newly opened `@` picker. */
export function cachedDeviceContacts(): DeviceContact[] {
  return memory && isFresh(memory) ? memory.contacts : [];
}

/** Saved device contact for a phone number, or undefined when no one matches. */
export function lookupByPhone(digits: string): string | undefined {
  const target = phoneDigits(digits);
  if (target.length < MIN_PHONE_DIGITS) return undefined;
  const contacts = cachedDeviceContacts();
  return contacts.find((contact) => contact.phoneDigits === target)?.name;
}

/** Device contacts matching a query against the saved name or phone digits. */
export function suggestFor(query: string): DeviceContact[] {
  const normalized = query.trim().toLowerCase();
  const queryDigits = phoneDigits(normalized);
  const contacts = cachedDeviceContacts();
  if (normalized === "") return contacts;
  return contacts.filter(
    (contact) =>
      contact.name.toLowerCase().includes(normalized) ||
      (queryDigits.length > 0 && contact.phoneDigits.includes(queryDigits)),
  );
}

/**
 * The saved name for a participant's phone, if the address book knows it.
 * Digits are compared exactly after stripping formatting, matching the profile
 * sheet's phone lookup.
 */
export function savedNameForPhone(
  contacts: readonly DeviceContact[],
  phone: string | null | undefined,
): string | undefined {
  const target = phoneDigits(phone);
  if (target.length < MIN_PHONE_DIGITS) return undefined;
  return contacts.find((contact) => contact.phoneDigits === target)?.name;
}

async function readDeviceContacts(
  Contacts: ContactsModule,
): Promise<DeviceContact[]> {
  const collected: DeviceContact[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (let page = 0; page < 100; page += 1) {
    const response = await Contacts.getContactsAsync({
      fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers],
      pageSize: PAGE_SIZE,
      pageOffset: offset,
    });
    const rows = response.data ?? [];
    for (const contact of rows) {
      const name = (contact.name ?? "").trim();
      if (!name) continue;
      for (const phone of contact.phoneNumbers ?? []) {
        const digits = phoneDigits(phone.number ?? phone.digits);
        if (digits.length < MIN_PHONE_DIGITS) continue;
        const key = `${name}\u0000${digits}`;
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push({ name, phoneDigits: digits });
      }
    }
    offset += rows.length;
    if (!response.hasNextPage || rows.length === 0) break;
  }

  return collected.sort(
    (left, right) =>
      left.name.localeCompare(right.name) ||
      left.phoneDigits.localeCompare(right.phoneDigits),
  );
}

async function loadFresh(force: boolean): Promise<DeviceContact[]> {
  if (!force) {
    const cached = await readPersisted();
    if (cached && isFresh(cached)) return cached.contacts;
  }
  if (Platform.OS === "web" || contactsUnavailable) return [];
  const Contacts = await loadContactsModule();
  if (!Contacts) return [];

  try {
    const permission = await Contacts.getPermissionsAsync();
    let granted = permission.status === "granted";
    if (!granted) {
      const previouslyDenied = await hasPersistedDenial();
      if (askedThisSession || previouslyDenied || permission.canAskAgain === false) {
        return [];
      }
      askedThisSession = true;
      const requested = await Contacts.requestPermissionsAsync();
      granted = requested.status === "granted";
      if (!granted) {
        await rememberDenial();
        return [];
      }
    }

    const contacts = await readDeviceContacts(Contacts);
    const entry: CachedContacts = { savedAt: Date.now(), contacts };
    memory = entry;
    await persist(entry);
    return contacts;
  } catch {
    // Missing native module, revoked permission or a provider error: the
    // picker keeps working with participant names only. Stop retrying (and
    // never ask for permission again) for the rest of this launch.
    contactsUnavailable = true;
    return memory && isFresh(memory) ? memory.contacts : [];
  }
}

/**
 * Load the address book, using the 24 h cache when it is fresh. The first
 * resolved call may show the OS permission prompt; callers invoke this only
 * when the user opens the `@` picker.
 */
export function loadDeviceContacts(options?: {
  force?: boolean;
}): Promise<DeviceContact[]> {
  const force = options?.force === true;
  if (!force) {
    if (memory && isFresh(memory)) return Promise.resolve(memory.contacts);
    if (pending) return pending;
  }
  const work = loadFresh(force).finally(() => {
    if (pending === work) pending = null;
  });
  pending = work;
  return work;
}

/** Force a fresh read from the device, bypassing the TTL. */
export function refresh(): Promise<DeviceContact[]> {
  return loadDeviceContacts({ force: true });
}
