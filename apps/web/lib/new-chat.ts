import type {
  DirectoryContact,
  DirectorySearchResponse,
  DirectStartRequest,
  DirectStartResponse,
  Source,
} from "@ppipac/contracts";
import type { Chat } from "@ppipac/contracts";

import type { TranslationKey } from "@/lib/i18n/locales";

export type DirectoryAction = "open" | "create" | "existing_only";

export const DIRECTORY_DEBOUNCE_MS = 280;
export const NEW_CHAT_QUERY_MAX_LENGTH = 256;

const SOURCES: readonly Source[] = [
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "snapchat",
  "sms",
];
const ACTIONS: readonly DirectoryAction[] = ["open", "create", "existing_only"];

export function normalizeNewChatQuery(query: string): string {
  return query.trim().slice(0, NEW_CHAT_QUERY_MAX_LENGTH);
}

export class RequestSequence {
  private current = 0;

  next(): number {
    this.current += 1;
    return this.current;
  }

  isCurrent(token: number): boolean {
    return token === this.current;
  }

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
 * Map a directory/start error to one localized sentence. Prefer the stable
 * server code, fall back to HTTP status, and never leak raw server text.
 */
export interface NewChatErrorContext {
  /** Directory search failures use their own 404 meaning (endpoint absent). */
  context?: "directory" | "start";
}

export function newChatErrorKey(
  error: unknown,
  options: NewChatErrorContext = {},
): NewChatErrorKey {
  if (!error || typeof error !== "object") return "newChat.errGeneric";
  const record = error as { status?: unknown; code?: unknown; kind?: unknown };
  const status = typeof record.status === "number" ? record.status : 0;
  const code = typeof record.code === "string" ? record.code : "";
  const kind = typeof record.kind === "string" ? record.kind : "";

  if (code === "aborted" || code === "abort") return "newChat.errGeneric";
  if (
    code === "network_error" ||
    code === "timeout" ||
    kind === "server_unreachable"
  ) {
    return "newChat.errOffline";
  }
  if (code === "locked" || status === 423 || kind === "locked") {
    return "newChat.errLocked";
  }
  if (code === "forbidden" || status === 403 || kind === "forbidden") {
    return "newChat.errForbidden";
  }
  if (code === "unauthorized" || status === 401 || kind === "unauthorized") {
    return "newChat.errUnauthorized";
  }
  if (code === "conflict" || status === 409 || kind === "conflict") {
    return "newChat.errConflict";
  }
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
    status === 504 ||
    kind === "bridge_unavailable"
  ) {
    return "newChat.errBridgeUnavailable";
  }
  if (code === "invalid_request" || code === "bad_request" || status === 400) {
    return "newChat.errInvalid";
  }
  if (status === 404 && options.context === "directory") {
    // The directory endpoint does not use 404 for "no contact"; an old server
    // without /directory/search answers 404. Do not claim the person is missing.
    return "newChat.errGeneric";
  }
  if (code === "not_found" || status === 404 || kind === "not_found") {
    return "newChat.errNotFound";
  }
  return "newChat.errGeneric";
}

/* ------------------------------------------------------- phone / SMS rows */

const PHONE_QUERY_CHARS = /^[\d+\-()./\s]+$/;

export function looksLikePhoneQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed || !PHONE_QUERY_CHARS.test(trimmed)) return false;
  return trimmed.replace(/\D/g, "").length >= 4;
}

/**
 * Best-effort E.164 for a phone-shaped query. Full international numbers
 * (`+420…`, `00420…`) are kept; a bare national number is only accepted when
 * it is long enough to carry a country code, so the web client never invents
 * a country from the browser locale.
 */
export function querySmsE164(query: string): string | null {
  if (!looksLikePhoneQuery(query)) return null;
  const trimmed = query.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 7 || digits.length > 15) return null;
  // E.164 country codes never start with zero; the server rejects these too.
  if (digits.startsWith("0")) return null;
  if (!trimmed.startsWith("+") && !trimmed.startsWith("00") && digits.length < 10) {
    return null;
  }
  return `+${digits}`;
}

export function normalizePhoneKey(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

export function localUsernameForQuery(query: string): string | null {
  if (looksLikePhoneQuery(query)) return null;
  const name = query.trim().replace(/^@+/, "");
  if (!name || name.length > 64 || /\s/.test(name)) return null;
  return name;
}

/* ---------------------------------------------------- grouping and actions */

export interface DirectorySection {
  source: Source;
  contacts: DirectoryContact[];
}

/** Group rows by source in first-seen order, preserving server ranking. */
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
export function resolveContactAction(
  contact: DirectoryContact,
): DirectoryAction {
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
  const thread_id = contact.thread_id?.trim();
  if (remote_id) payload.remote_id = remote_id;
  if (user_id) payload.user_id = user_id;
  if (username) payload.username = username;
  if (thread_id) payload.thread_id = thread_id;
  if (remote_id || user_id || username || thread_id) return payload;

  const phone = contact.phone?.trim();
  if (!phone) return null;
  payload.phone = phone;
  return payload;
}

export function directoryContactSubtitle(
  contact: DirectoryContact,
  formatPhone: (phone: string) => string = (phone) => phone,
): string | null {
  const parts: string[] = [];
  if (contact.username) {
    const handle = contact.username.trim();
    parts.push(handle.startsWith("@") ? handle : `@${handle}`);
  }
  const phone =
    contact.phone?.trim() ||
    (contact.source === "sms" ? contact.remote_id?.trim() : undefined);
  if (phone) parts.push(formatPhone(phone));
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function directoryContactKey(contact: DirectoryContact): string {
  return [
    contact.source,
    contact.account_id ?? "",
    contact.chat_id ?? contact.remote_id ?? contact.user_id ?? "",
    contact.username ?? "",
    contact.phone ?? "",
    contact.title,
  ].join("|");
}

/* --------------------------------------------------------- normalization */

function trimmed(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export function normalizeDirectoryContact(
  input: unknown,
): DirectoryContact | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const rawSource = trimmed(record.source);
  if (!rawSource || !SOURCES.includes(rawSource as Source)) return null;
  const remote_id = trimmed(record.remote_id);
  const user_id = trimmed(record.user_id);
  const username = trimmed(record.username);
  const phone = trimmed(record.phone);
  const title =
    trimmed(record.title) ?? username ?? phone ?? remote_id ?? user_id;
  if (!title) return null;
  const rawAction = trimmed(record.action);
  const action =
    rawAction && ACTIONS.includes(rawAction as DirectoryAction)
      ? (rawAction as DirectoryAction)
      : undefined;
  const contact: DirectoryContact = {
    source: rawSource as Source,
    title,
    existing_chat: record.existing_chat === true,
    action: action ?? "existing_only",
  };
  const account_id = trimmed(record.account_id);
  const thread_id = trimmed(record.thread_id);
  const avatar_url = trimmed(record.avatar_url);
  const chat_id = trimmed(record.chat_id);
  if (account_id) contact.account_id = account_id;
  if (remote_id) contact.remote_id = remote_id;
  if (user_id) contact.user_id = user_id;
  if (thread_id) contact.thread_id = thread_id;
  if (username) contact.username = username;
  if (phone) contact.phone = phone;
  if (avatar_url) contact.avatar_url = avatar_url;
  if (chat_id) contact.chat_id = chat_id;
  return contact;
}

export function normalizeDirectorySearchResponse(
  input: unknown,
): DirectorySearchResponse | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  if (!Array.isArray(record.contacts)) return null;
  if (record.status !== undefined && record.status !== "ok") return null;
  return {
    status: "ok",
    query: trimmed(record.query) ?? "",
    partial: record.partial === true,
    contacts: record.contacts
      .map((entry) => normalizeDirectoryContact(entry))
      .filter((entry): entry is DirectoryContact => entry !== null),
  };
}

export function normalizeDirectStartResponse(
  input: unknown,
): DirectStartResponse | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const rawChat = record.chat;
  if (!rawChat || typeof rawChat !== "object") return null;
  const chat = rawChat as Chat;
  if (typeof chat.id !== "string" || !chat.id.trim()) return null;
  const chatId = trimmed(record.chat_id) ?? chat.id;
  const result: DirectStartResponse = {
    status: "ok",
    chat,
    chat_id: chatId,
    created: record.created === true,
  };
  if (record.needs_send === true) result.needs_send = true;
  return result;
}
