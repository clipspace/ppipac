import { formatPhone } from "./format";
import type { MessageRead } from "./types";

/** What a reader with no name and no phone fallback is called. Never the LID. */
export const UNKNOWN_READER = "Someone";

/** Names shown before the summary switches to "and N others". */
export const SEEN_BY_NAMES = 3;

type ReaderLike = Pick<MessageRead, "remote_id" | "name">;

/**
 * A reader's label: the resolved name, then the phone number for a phone JID,
 * then a neutral "Someone". A LID is an identifier, not a person, so it is
 * never printed.
 */
export function readerLabel(reader: ReaderLike): string {
  const name = reader.name?.trim();
  if (name) return name;
  const token = reader.remote_id.split(/[@:]/)[0] ?? "";
  if (reader.remote_id.endsWith("@s.whatsapp.net") && /^\d+$/.test(token)) {
    return formatPhone(`+${token}`);
  }
  return UNKNOWN_READER;
}

/**
 * The line under an outgoing group bubble:
 * `Seen by Ina, Adam, Áďa and 21 others`. Returns null when WhatsApp sent no
 * reader identities, so the UI says nothing instead of "Seen by 0".
 */
export function seenBySummary(
  readers: readonly ReaderLike[] | null | undefined,
  maxNames = SEEN_BY_NAMES,
): string | null {
  if (!readers || readers.length === 0) return null;
  const labels = readers.map(readerLabel);
  const shown = labels.slice(0, Math.max(1, maxNames));
  const others = labels.length - shown.length;
  if (others > 0) {
    // The tail is a count, not a name: `Ina, Adam, Áďa and 21 others`.
    return `Seen by ${shown.join(", ")} and ${others} ${
      others === 1 ? "other" : "others"
    }`;
  }
  const joined =
    shown.length === 1
      ? shown[0]
      : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `Seen by ${joined}`;
}
