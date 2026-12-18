import type { ChatSource } from "./types";

/**
 * Sources whose bridge delivers chat and participant profile photos.
 * WhatsApp fetches them on demand; Instagram carries them in every inbox
 * payload. Everything else falls back to coloured initials.
 */
export function sourceHasProfilePhotos(
  source: ChatSource | null | undefined,
): boolean {
  return source === "whatsapp" || source === "instagram";
}

/**
 * Whether a sender id can address `/chats/{id}/senders/{sender}/avatar`.
 * WhatsApp uses JIDs (`...@s.whatsapp.net`, `...@lid`); Instagram uses numeric
 * user pks. Local UUIDs and usernames stay initials.
 */
export function canFetchSenderAvatar(
  senderId: string,
  enabled = true,
): boolean {
  if (!enabled) return false;
  const id = senderId.trim();
  return id.includes("@") || /^\d+$/.test(id);
}
