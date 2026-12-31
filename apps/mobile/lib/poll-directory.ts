import { validDisplayName, validPhoneNumber } from "./contact-names";
import type { PollNameLookup } from "./poll-text";

/**
 * Where a poll card gets voter names. Mirrors the web conversation directory:
 * the chat title, its participants and stored message senders fill gaps the
 * bridge left, while the alias-aware contact directory wins over raw names.
 */
export interface PollDirectorySources {
  /** Chat remote id and resolved title, so a direct-chat voter resolves by name. */
  chat?: { remote_id?: string | null; title?: string | null } | null;
  participants?: readonly {
    id?: string | null;
    name?: string | null;
    phone_number?: string | null;
  }[] | null;
  /** Already-resolved contact/sender names keyed by sender id or mention token. */
  senderNames?: ReadonlyMap<string, string> | null;
  /** Stored message senders, for people no longer in the participant list. */
  messages?: readonly {
    sender_id?: string | null;
    sender_name?: string | null;
  }[] | null;
  /** Optional contact/participant lookup; saved contact names take priority. */
  directory?: PollNameLookup | null;
}

function cleanName(value: unknown): string {
  const name = validDisplayName(value);
  if (name) return name;
  return validPhoneNumber(value) ?? "";
}

function identityKey(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function mentionKey(id: string): string {
  return id.split(/[@:]/)[0]?.trim() ?? "";
}

/**
 * Build the optional contact lookup passed to PollCard. A freshly allocated
 * object per render would defeat MessageRow's memo, so the chat screen memoizes
 * this from stable contact/participant inputs.
 */
export function buildPollDirectory(
  sources: PollDirectorySources = {},
): PollNameLookup {
  const names = new Map<string, string>();
  const remember = (rawId: unknown, rawName: unknown) => {
    const id = identityKey(rawId);
    if (!id) return;
    const name = cleanName(rawName);
    if (name) names.set(id, name);
  };

  remember(sources.chat?.remote_id, sources.chat?.title);
  for (const participant of sources.participants ?? []) {
    remember(participant.id, participant.name);
    const id = identityKey(participant.id);
    if (id && !names.has(id)) remember(id, participant.phone_number);
  }
  for (const message of sources.messages ?? []) {
    remember(message.sender_id, message.sender_name);
  }
  for (const [id, name] of sources.senderNames ?? []) {
    remember(id, name);
  }

  const directory = sources.directory;
  return {
    nameFor(rawId: string): string | null {
      const id = identityKey(rawId);
      if (!id) return null;
      const saved = cleanName(directory?.nameFor(id));
      if (saved) return saved;
      const exact = names.get(id);
      if (exact) return exact;
      const token = mentionKey(id);
      if (token && token !== id) return names.get(token) ?? null;
      return null;
    },
  };
}
