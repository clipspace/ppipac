import type { DeliveryStatus } from "@ppipac/contracts";

import { formatPhone } from "./format";
import { translateCurrent } from "./i18n/locales";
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
  return translateCurrent("seen.someone");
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
    return translateCurrent(
      others === 1 ? "seen.andOther" : "seen.andOthers",
      { names: shown.join(", "), count: others },
    );
  }
  const joined =
    shown.length === 1
      ? (shown[0] ?? "")
      : translateCurrent("seen.joinAnd", {
          names: shown.slice(0, -1).join(", "),
          last: shown[shown.length - 1] ?? "",
        });
  return translateCurrent("seen.by", { names: joined });
}


interface ReceiptMessage {
  id: string;
  direction: "incoming" | "outgoing";
  status: DeliveryStatus;
  reads?: readonly ReaderLike[] | null;
}

/**
 * The id of the newest outgoing message that carries a reader list from a real
 * read. The thread is newest-first, so the first match wins. Beeper semantics:
 * the `Seen by` line belongs to the latest own message with receipts, not to
 * every bubble above it. A message that is only delivered (or whose stale
 * readers came from a delivery ack) never qualifies. Direct chats never show
 * the line.
 */
export function latestSeenByMessageId(
  messages: readonly ReceiptMessage[],
  { direct = false }: { direct?: boolean } = {},
): string | null {
  if (direct) return null;
  for (const message of messages) {
    if (message.direction !== "outgoing") continue;
    if (message.status !== "read") continue;
    if (!message.reads || message.reads.length === 0) continue;
    return message.id;
  }
  return null;
}
