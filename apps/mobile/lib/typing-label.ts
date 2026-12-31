/**
 * Pure copy selection for the WhatsApp-style typing bubble.
 *
 * 1:1 chats only draw the dots bubble, but its accessibility label is the
 * existing `chat.typing` string. Group chats name who is typing: one person,
 * two people, or the first person plus a count of the rest. Keeping the
 * decision here lets the screen resolve names however it normally does (saved
 * contact, participant metadata, sender name fallback) and lets tests cover
 * every branch without React Native.
 */

import type { TranslationKey } from "./i18n/locales";

export interface TypingPerson {
  id: string;
  name?: string | null;
}

export interface TypingLabelOptions {
  /** 1:1 chats never name the peer in the typing label. */
  direct: boolean;
  /** Localized fallback when a group typer has no resolved name ("Someone"). */
  fallbackName?: string | null;
}

export interface TypingLabelSpec {
  key: TranslationKey;
  params?: Record<string, string | number>;
}

const DEFAULT_FALLBACK_NAME = "Someone";

function cleanName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Pick the translation key and interpolation params for a typing bubble.
 *
 * `users` is expected in typing-start order (oldest first, as returned by
 * `activeTypingUsers`). Empty input falls back to the plain `chat.typing`
 * string so an accessibility label is still sensible for a frame.
 */
export function typingLabelSpec(
  users: readonly TypingPerson[],
  options: TypingLabelOptions,
): TypingLabelSpec {
  if (options.direct) return { key: "chat.typing" };
  if (users.length === 0) return { key: "chat.typing" };

  const fallback =
    cleanName(options.fallbackName) ?? DEFAULT_FALLBACK_NAME;
  const nameFor = (person: TypingPerson | undefined) =>
    cleanName(person?.name) ?? fallback;

  if (users.length === 1) {
    return { key: "chat.typingOne", params: { name: nameFor(users[0]) } };
  }
  if (users.length === 2) {
    return {
      key: "chat.typingTwo",
      params: { first: nameFor(users[0]), second: nameFor(users[1]) },
    };
  }
  return {
    key: "chat.typingMany",
    params: { name: nameFor(users[0]), count: users.length - 1 },
  };
}
