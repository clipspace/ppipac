import type { ChatParticipant, User } from "@ppipac/contracts";

import type { MessagePages } from "./message-cache";
import type { ChatRow } from "./types";

/** An older server leaves `display_name` out of its user objects entirely. */
export type ProfileUser = User & { display_name?: string | null };

/** The server's limit, counted in characters the way it counts them. */
export const DISPLAY_NAME_MAX = 40;

export interface UserUpdated {
  user_id: string;
  username: string;
  display_name: string | null;
}

export function supportsDisplayName(user: ProfileUser | null): boolean {
  return user !== null && user.display_name !== undefined;
}

/** The name other people see: the chosen one, else the login name. */
export function shownName(
  user: Pick<ProfileUser, "username" | "display_name">,
): string {
  return user.display_name?.trim() || user.username;
}

/** The value to save: trimmed, and null for an empty field. */
export function displayNameInput(text: string): string | null {
  return text.trim() || null;
}

export function displayNameTooLong(text: string): boolean {
  return [...text.trim()].length > DISPLAY_NAME_MAX;
}

export type DisplayNameFailure = "invalid" | "reserved" | "unsupported" | "other";

export function displayNameFailure(error: unknown): DisplayNameFailure {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  if (code === "invalid_display_name") return "invalid";
  if (code === "reserved_display_name") return "reserved";
  return status === 404 || status === 405 ? "unsupported" : "other";
}

export function parseUserUpdated(data: unknown): UserUpdated | null {
  if (!data || typeof data !== "object") return null;
  const event = data as Partial<Record<keyof UserUpdated, unknown>>;
  if (typeof event.user_id !== "string" || !event.user_id) return null;
  if (typeof event.username !== "string" || !event.username) return null;
  return {
    user_id: event.user_id,
    username: event.username,
    display_name:
      typeof event.display_name === "string" && event.display_name.trim()
        ? event.display_name.trim()
        : null,
  };
}

/** Rename one sender's messages; the same object comes back when none match. */
export function renameSenderInPages(
  data: MessagePages,
  userId: string,
  name: string,
): MessagePages {
  let changed = false;
  const pages = data.pages.map((page) => ({
    ...page,
    messages: page.messages.map((message) => {
      if (message.sender_id !== userId || message.sender_name === name) {
        return message;
      }
      changed = true;
      return { ...message, sender_name: name };
    }),
  }));
  return changed ? { ...data, pages } : data;
}

export function renameParticipant(
  participants: ChatParticipant[],
  userId: string,
  name: string,
): ChatParticipant[] {
  return participants.some((entry) => entry.id === userId && entry.name !== name)
    ? participants.map((entry) =>
        entry.id === userId ? { ...entry, name } : entry,
      )
    : participants;
}

/**
 * Rename a person in the ppipac rows of the inbox. Only this instance's own
 * chats carry its user ids; a 1:1 room has both in its remote id. A title that
 * is neither the login name nor a name the person had is somebody's own label
 * for the chat and stays.
 */
export function renameInChatRows(
  rows: ChatRow[],
  event: UserUpdated,
  ownId: string | null,
  /** Names this person had before, as far as this phone knows. */
  formerNames: readonly string[] = [],
): ChatRow[] {
  const name = shownName(event);
  let changed = false;
  const next = rows.map((row) => {
    if (row.chat.source !== "local") return row;
    const last = row.last_message;
    const sentLast = last?.sender_id === event.user_id;
    const peerRoom =
      event.user_id !== ownId &&
      row.chat.kind === "direct" &&
      (row.chat.remote_id ?? "").startsWith("ppipac:dm:") &&
      (row.chat.remote_id ?? "").includes(event.user_id);
    const known = [event.username, ...formerNames];
    if (sentLast && last?.sender_name) known.push(last.sender_name);
    const retitle =
      peerRoom && row.chat.title !== name && known.includes(row.chat.title);
    const resend = sentLast && last !== null && last.sender_name !== name;
    if (!retitle && !resend) return row;
    changed = true;
    return {
      ...row,
      chat: retitle ? { ...row.chat, title: name } : row.chat,
      last_message: resend && last ? { ...last, sender_name: name } : last,
    };
  });
  return changed ? next : rows;
}
