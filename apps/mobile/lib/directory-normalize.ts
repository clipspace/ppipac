/**
 * Normalizers for the unified directory search and direct-chat start APIs.
 *
 * Kept free of React Native / API-client imports so the mobile contract checks
 * can be unit-tested in the node test environment. The server is the source
 * of truth; this layer only drops malformed rows and fills forward-compatible
 * defaults so older/newer servers cannot crash the New chat screen.
 */

import { normalizeChat } from "./beta";
import type {
  DirectoryAction,
  DirectoryContact,
  DirectorySearchResult,
  DirectStartResult,
  Source,
} from "./types";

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
  if (typeof record.existing_chat === "boolean") {
    contact.existing_chat = record.existing_chat;
  }
  if (action) contact.action = action;
  if (chat_id) contact.chat_id = chat_id;
  return contact;
}

export function normalizeDirectorySearchResponse(
  input: unknown,
): DirectorySearchResult | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  if (!Array.isArray(record.contacts)) return null;
  if (record.status !== undefined && record.status !== "ok") return null;
  return {
    query: trimmed(record.query) ?? "",
    partial: record.partial === true,
    contacts: record.contacts
      .map((entry) => normalizeDirectoryContact(entry))
      .filter((entry): entry is DirectoryContact => entry !== null),
  };
}

export function normalizeDirectStartResponse(
  input: unknown,
): DirectStartResult | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const chat = normalizeChat(record.chat);
  if (!chat) return null;
  const chatId = trimmed(record.chat_id) ?? chat.id;
  if (!chatId) return null;
  const result: DirectStartResult = {
    chat,
    chat_id: chatId,
    created: record.created === true,
  };
  if (record.needs_send === true) result.needs_send = true;
  return result;
}
