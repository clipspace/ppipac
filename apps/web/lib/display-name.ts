import {
  DISPLAY_NAME_MAX_LENGTH,
  shownName,
  type Chat,
  type Message,
  type User,
  type UserUpdatedEvent,
} from "@ppipac/contracts";

import type { TranslationKey } from "@/lib/i18n";

/** What the form sends: collapsed text, or `null` to show the username again. */
export function displayNameInput(value: string): string | null {
  return value.replace(/\s+/g, " ").trim() || null;
}

/** Counted like the server does, so an emoji is not two characters. */
export function displayNameTooLong(value: string): boolean {
  return Array.from(displayNameInput(value) ?? "").length > DISPLAY_NAME_MAX_LENGTH;
}

/** The message for a refused name; `null` when the cause is something else. */
export function displayNameErrorKey(code: string | null | undefined): TranslationKey | null {
  if (code === "invalid_display_name") return "profile.invalid";
  if (code === "reserved_display_name") return "profile.reserved";
  return null;
}

/**
 * Names that count as a mention of this person in one chat. The display name is
 * known only on this instance, so elsewhere `@Ada` means some other Ada.
 */
export function mentionNames(
  source: string,
  displayName: string | null | undefined,
  accountName: string | null,
): string[] {
  return [
    ...(source === "local" && displayName ? [displayName] : []),
    ...(accountName ? [accountName] : []),
  ];
}

/** Take over the new name if the event is about the signed-in user. */
export function applyUserUpdate(user: User, data: UserUpdatedEvent["data"]): User {
  if (user.id !== data.user_id) return user;
  const nextName = data.display_name?.trim() || null;
  if ((user.display_name ?? null) === nextName) return user;
  return { ...user, display_name: nextName };
}

/** Rename the sender of messages already on screen. */
export function renameSender(
  messages: Message[],
  data: UserUpdatedEvent["data"],
): Message[] {
  const name = shownName(data);
  let changed = false;
  const next = messages.map((message) => {
    if (message.sender_id !== data.user_id || message.sender_name === name) {
      return message;
    }
    changed = true;
    return { ...message, sender_name: name };
  });
  return changed ? next : messages;
}

/** The name above a message. */
export function messageSenderName(
  message: Pick<Message, "direction" | "raw_metadata" | "sender_name">,
  chat: Pick<Chat, "kind" | "title">,
): string {
  if (message.direction === "outgoing") return "You";
  // Bridges put the resolved contact name in the metadata; ppipac rooms carry
  // it only on the message itself.
  const metadata = message.raw_metadata?.sender_name;
  if (typeof metadata === "string" && metadata.trim()) return metadata.trim();
  if (chat.kind === "group" || chat.kind === "channel") {
    return message.sender_name?.trim() || "Someone";
  }
  return chat.title;
}
