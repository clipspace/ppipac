/**
 * Pure helpers behind the unified "New chat" screen: debounced search
 * sequencing, phone/SMS merging, directory grouping and direct-start payloads.
 *
 * Deliberately free of React Native, api.ts and i18n runtime imports so the
 * rules can be tested in node. The UI keeps only rendering and request
 * orchestration; every precedence/conflict rule lives here.
 */

import { smsPhoneToE164 } from "./phone";
import type { DeviceContact } from "./device-contacts";
import type { TranslationKey } from "./i18n/locales/en";
import type {
  DirectoryAction,
  DirectoryContact,
  DirectorySearchResult,
  DirectStartRequest,
  Source,
} from "./types";

/** Debounce before a non-empty directory query hits the server. */
export const DIRECTORY_DEBOUNCE_MS = 280;
/** Upper cap for address-book rows added to one search result list. */
export const MAX_DEVICE_SMS_RESULTS = 10;
/** Server-side limit for the directory search query (trimmed characters). */
export const NEW_CHAT_QUERY_MAX_LENGTH = 256;
/** Longest phone prefill accepted from a query or route parameter. */
export const SMS_PREFILL_MAX_LENGTH = 32;

/** Trim and cap a search query to the server's accepted length. */
export function normalizeNewChatQuery(query: string): string {
  return query.trim().slice(0, NEW_CHAT_QUERY_MAX_LENGTH);
}

/* ----------------------------------------------------------- async guards */

/**
 * Monotonic request id. A response is accepted only while its token is still
 * current, so an older slow bridge query can never overwrite a newer one.
 */
export class RequestSequence {
  private current = 0;

  next(): number {
    this.current += 1;
    return this.current;
  }

  isCurrent(token: number): boolean {
    return token === this.current;
  }

  /** Make every in-flight token stale (query changed or screen unmounted). */
  invalidate(): void {
    this.current += 1;
  }
}

export interface Debouncer {
  schedule(run: () => void): void;
  cancel(): void;
}

export function createDebouncer(
  delayMs: number = DIRECTORY_DEBOUNCE_MS,
): Debouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    schedule(run) {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        run();
      }, delayMs);
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

export function isAbortedRequest(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === "AbortError" || code === "aborted" || code === "abort";
}

/* ------------------------------------------------------------- error copy */

export type NewChatErrorKey = TranslationKey;

/**
 * Map a directory/start error to one localized sentence. Prefer the server's
 * `code`, fall back to the HTTP status, and never leak a raw server message.
 */
export function newChatErrorKey(error: unknown): NewChatErrorKey {
  if (!error || typeof error !== "object") return "newChat.errGeneric";
  const record = error as { status?: unknown; code?: unknown };
  const status = typeof record.status === "number" ? record.status : 0;
  const code = typeof record.code === "string" ? record.code : "";

  if (code === "aborted" || code === "abort") return "newChat.errGeneric";
  if (code === "network_error" || code === "timeout") return "newChat.errOffline";
  if (code === "locked" || status === 423) return "err.vaultLocked";
  if (code === "forbidden" || status === 403) return "err.forbidden";
  if (code === "unauthorized" || status === 401) return "newChat.errUnauthorized";
  if (code === "conflict" || status === 409) return "err.conflict";
  if (code === "rate_limited" || status === 429) return "newChat.errRateLimited";
  if (code === "account_required") return "newChat.errAccountRequired";
  if (code === "account_not_found") return "newChat.errAccountNotFound";
  if (code === "unsupported_source" || status === 422) {
    return "newChat.errUnsupportedSource";
  }
  if (
    code === "bridge_unavailable" ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return "newChat.errBridgeUnavailable";
  }
  if (code === "invalid_request" || code === "bad_request" || status === 400) {
    return "newChat.errInvalid";
  }
  if (code === "not_found" || status === 404) return "newChat.errNotFound";
  return "newChat.errGeneric";
}

/* --------------------------------------------------- stale-while-refresh */

/**
 * Directory search view state. Keeping the previous response while a new
 * query is debounced/fetched avoids wiping rows, remounting avatars and
 * flashing the skeleton on every keystroke; `responseQuery` records which
 * query produced the visible rows so empty states stay honest while stale.
 */
export interface DirectorySearchState {
  response: DirectorySearchResult | null;
  responseQuery: string | null;
  pending: boolean;
  errorKey: NewChatErrorKey | null;
}

export function initialDirectorySearchState(): DirectorySearchState {
  return {
    response: null,
    responseQuery: null,
    pending: true,
    errorKey: null,
  };
}

/** A new query started: keep rows visible, clear the old error, show progress. */
export function beginDirectorySearch(
  state: DirectorySearchState,
): DirectorySearchState {
  if (state.pending && state.errorKey === null) return state;
  return { ...state, pending: true, errorKey: null };
}

/** A current response arrived and replaces the previous rows. */
export function directorySearchSucceeded(
  state: DirectorySearchState,
  response: DirectorySearchResult,
  query: string,
): DirectorySearchState {
  return {
    ...state,
    response,
    responseQuery: query,
    pending: false,
    errorKey: null,
  };
}

/** A current request failed; keep any previous rows visible under the notice. */
export function directorySearchFailed(
  state: DirectorySearchState,
  errorKey: NewChatErrorKey,
): DirectorySearchState {
  return { ...state, pending: false, errorKey };
}

/** An aborted current request still finishes its pending indicator. */
export function settleDirectorySearch(
  state: DirectorySearchState,
): DirectorySearchState {
  if (!state.pending) return state;
  return { ...state, pending: false };
}

/**
 * Render-time gating for stale-while-refresh search state. `response` can
 * belong to an earlier query while the current one is debounced/fetched, so
 * labels, recent-vs-results layout and device-contact merging must follow
 * `responseQuery` (what the rows actually answer), never the field's text.
 */
export interface DirectorySearchDisplay {
  /** Query the visible response answers; null when no response is loaded. */
  responseQuery: string | null;
  /** Visible response answers the current trimmed query. */
  current: boolean;
  /** Visible rows/empty states can be trusted as final for the current query. */
  settled: boolean;
  /** Stale rows are visible while a newer query refreshes. */
  stale: boolean;
  /** Query for the "Results for …" header; null hides it (recent layout). */
  resultsQuery: string | null;
  /** Render the Recent section for the visible response. */
  showRecent: boolean;
  /** Merge address-book rows only when the response matches the query. */
  allowDeviceMerge: boolean;
}

export function directorySearchDisplay(
  state: Pick<
    DirectorySearchState,
    "response" | "responseQuery" | "pending" | "errorKey"
  >,
  query: string,
): DirectorySearchDisplay {
  const responseQuery = state.response ? state.responseQuery : null;
  const current = responseQuery !== null && responseQuery === query;
  return {
    responseQuery,
    current,
    settled: current && !state.pending && state.errorKey === null,
    stale: responseQuery !== null && !current,
    resultsQuery:
      responseQuery !== null && responseQuery !== "" ? responseQuery : null,
    showRecent: responseQuery === "",
    allowDeviceMerge: current,
  };
}

/* ------------------------------------------------------- phone / SMS rows */

const PHONE_QUERY_CHARS = /^[\d+\-()./\s]+$/;

/**
 * Whether the query is shaped like a phone number (`+`, digits, spaces,
 * dashes, parens, dots) and long enough to be more than a short username.
 */
export function looksLikePhoneQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed || !PHONE_QUERY_CHARS.test(trimmed)) return false;
  return trimmed.replace(/\D/g, "").length >= 4;
}

/** E.164 for a phone-shaped query using the device/default country. */
export function querySmsE164(query: string, region: string): string | null {
  if (!looksLikePhoneQuery(query)) return null;
  return smsPhoneToE164(query, region);
}

/**
 * Normalize a phone prefill (New chat query or `?phone=` route param).
 * Returns "" unless the value is trimmed, short and phone-shaped, so arbitrary
 * search text or a malformed deep link never lands in the SMS number field.
 */
export function sanitizeSmsPhonePrefill(
  value: string | string[] | null | undefined,
): string {
  const raw = Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > SMS_PREFILL_MAX_LENGTH) return "";
  if (!looksLikePhoneQuery(trimmed)) return "";
  return trimmed;
}

/** Route param for the SMS quick action: only phone-shaped queries carry phone. */
export function smsNewPhoneParam(query: string): string | null {
  const phone = sanitizeSmsPhonePrefill(query);
  return phone || null;
}

export function normalizePhoneKey(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/** Local usernames accepted by the legacy ppipac `POST /chats/direct` call. */
export function localUsernameForQuery(query: string): string | null {
  if (looksLikePhoneQuery(query)) return null;
  const name = query.trim().replace(/^@+/, "");
  if (!name || name.length > 64 || /\s/.test(name)) return null;
  return name;
}

/** A local address-book contact as an SMS directory candidate. */
export function deviceContactToSmsContact(
  contact: DeviceContact,
  region: string,
): DirectoryContact | null {
  const e164 = smsPhoneToE164(contact.phoneDigits, region);
  if (!e164) return null;
  const title = contact.name.trim() || e164;
  return {
    source: "sms",
    remote_id: e164,
    phone: e164,
    title,
    existing_chat: false,
    action: "create",
  };
}

/** Match a device address-book entry by saved name or phone digits. */
export function deviceContactMatchesQuery(
  contact: DeviceContact,
  query: string,
  region: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  if (contact.name.toLowerCase().includes(needle)) return true;
  const rawDigits = normalizePhoneKey(needle);
  if (rawDigits.length >= 3 && contact.phoneDigits.includes(rawDigits)) {
    return true;
  }
  const queryE164 = smsPhoneToE164(query, region);
  const contactE164 = smsPhoneToE164(contact.phoneDigits, region);
  if (queryE164 && contactE164) {
    const queryDigits = normalizePhoneKey(queryE164);
    const contactDigits = normalizePhoneKey(contactE164);
    return (
      queryDigits.length >= 3 &&
      (contactDigits.includes(queryDigits) || queryDigits.includes(contactDigits))
    );
  }
  return false;
}

export interface MergeDirectoryOptions {
  contacts: readonly DirectoryContact[];
  deviceContacts: readonly DeviceContact[];
  query: string;
  region: string;
  /** E.164 of the typed number; its exact device contact is redundant. */
  smsE164?: string | null;
  maxDeviceContacts?: number;
}

/**
 * Append matching local address-book entries as SMS "create" rows. Empty
 * queries stay recent-chats only; rows already returned by the server for the
 * same SMS number (and the typed-number SMS row) are deduped.
 */
export function mergeDirectoryContacts(
  options: MergeDirectoryOptions,
): DirectoryContact[] {
  const {
    contacts,
    deviceContacts,
    query,
    region,
    smsE164,
    maxDeviceContacts = MAX_DEVICE_SMS_RESULTS,
  } = options;
  const merged = [...contacts];
  const needle = query.trim();
  if (!needle) return merged;

  const seen = new Set<string>();
  for (const contact of contacts) {
    if (contact.source !== "sms") continue;
    const digits = normalizePhoneKey(contact.phone ?? contact.remote_id);
    if (digits) seen.add(digits);
  }
  if (smsE164) {
    const digits = normalizePhoneKey(smsE164);
    if (digits) seen.add(digits);
  }

  let added = 0;
  for (const device of deviceContacts) {
    if (added >= maxDeviceContacts) break;
    if (!deviceContactMatchesQuery(device, needle, region)) continue;
    const candidate = deviceContactToSmsContact(device, region);
    if (!candidate) continue;
    const digits = normalizePhoneKey(candidate.phone);
    if (!digits || seen.has(digits)) continue;
    seen.add(digits);
    merged.push(candidate);
    added += 1;
  }
  return merged;
}

/* ---------------------------------------------------- grouping and actions */

export interface DirectorySection {
  source: Source;
  contacts: DirectoryContact[];
}

/**
 * Group rows by source for display. Source order follows the first server hit
 * and each group keeps the server ranking order; absent sources are omitted.
 */
export function groupDirectoryContacts(
  contacts: readonly DirectoryContact[],
): DirectorySection[] {
  const sections: DirectorySection[] = [];
  const bySource = new Map<Source, DirectorySection>();
  for (const contact of contacts) {
    let section = bySource.get(contact.source);
    if (!section) {
      section = { source: contact.source, contacts: [] };
      bySource.set(contact.source, section);
      sections.push(section);
    }
    section.contacts.push(contact);
  }
  return sections;
}

export function canStartContact(contact: DirectoryContact): boolean {
  if (contact.source === "sms") return Boolean(contact.phone?.trim());
  return [contact.remote_id, contact.user_id, contact.username, contact.phone].some(
    (value) => Boolean(value?.trim()),
  );
}

/** Server `action`, with defensive fallbacks for older/incomplete payloads. */
export function resolveContactAction(contact: DirectoryContact): DirectoryAction {
  if (contact.action === "open") {
    return contact.chat_id ? "open" : "existing_only";
  }
  if (contact.action === "existing_only") return "existing_only";
  if (contact.action === "create") {
    return canStartContact(contact) ? "create" : "existing_only";
  }
  if (contact.chat_id) return "open";
  if (contact.source === "facebook") return "existing_only";
  return canStartContact(contact) ? "create" : "existing_only";
}

/**
 * Build `POST /chats/direct/start` for a directory result.
 *
 * SMS always targets its phone number and nothing else. For other sources the
 * server rejects `phone` combined with `remote_id`/`user_id`/`username`, so
 * send-ready identifiers win together (Meta needs its `user_id` pk alongside
 * username/remote_id; WhatsApp resolves its JID from `remote_id`) and `phone`
 * is only used when no other identifier exists.
 */
export function buildDirectStartPayload(
  contact: DirectoryContact,
): DirectStartRequest | null {
  const payload: DirectStartRequest = { source: contact.source };
  const account_id = contact.account_id?.trim();
  const title = contact.title?.trim();
  if (account_id) payload.account_id = account_id;
  if (title) payload.title = title;

  if (contact.source === "sms") {
    const phone = contact.phone?.trim();
    if (!phone) return null;
    payload.phone = phone;
    return payload;
  }

  const remote_id = contact.remote_id?.trim();
  const user_id = contact.user_id?.trim();
  const username = contact.username?.trim();
  if (remote_id) payload.remote_id = remote_id;
  if (user_id) payload.user_id = user_id;
  if (username) payload.username = username;
  if (remote_id || user_id || username) return payload;

  const phone = contact.phone?.trim();
  if (!phone) return null;
  payload.phone = phone;
  return payload;
}

/** Subtitle line: @username and/or phone; null lets the UI show the source. */
export function directoryContactSubtitle(
  contact: DirectoryContact,
  formatPhone: (phone: string) => string = (phone) => phone,
): string | null {
  const parts: string[] = [];
  if (contact.username) {
    const handle = contact.username.trim();
    parts.push(handle.startsWith("@") ? handle : `@${handle}`);
  }
  const phone = contact.phone?.trim() ||
    (contact.source === "sms" ? contact.remote_id?.trim() : undefined);
  if (phone) parts.push(formatPhone(phone));
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Stable React key for a directory row. Prefer one durable identity so server
 * ranking changes, title edits or a newly added secondary field do not
 * remount the row (and its avatar) between queries.
 */
export function directoryContactKey(contact: DirectoryContact): string {
  const identity =
    contact.chat_id?.trim() ||
    contact.thread_id?.trim() ||
    contact.remote_id?.trim() ||
    contact.user_id?.trim() ||
    contact.username?.trim() ||
    contact.phone?.trim() ||
    contact.title.trim();
  return [contact.source, contact.account_id?.trim() ?? "", identity].join("|");
}

/** Drop duplicate directory rows (same source/account/identity), keeping order. */
export function dedupeDirectoryContacts(
  contacts: readonly DirectoryContact[],
): DirectoryContact[] {
  const seen = new Set<string>();
  const unique: DirectoryContact[] = [];
  for (const contact of contacts) {
    const key = directoryContactKey(contact);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(contact);
  }
  return unique;
}
