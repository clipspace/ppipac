import {
  lookupIdentityMap,
  validDisplayName,
  validPhoneNumber,
} from "./contact-names";
import type { DeliveryStatus } from "@ppipac/contracts";

import { formatPhone } from "./format";
import { translateCurrent } from "./i18n/locales";
import type { MessageRead } from "./types";

/** What a reader with no name and no phone fallback is called. Never the LID. */
export const UNKNOWN_READER = "Someone";

/** Names shown before the summary switches to "and N others". */
export const SEEN_BY_NAMES = 3;

export type ReaderLike = Pick<MessageRead, "remote_id"> & {
  name?: string | null;
  read_at?: string | null;
};

/** Participant/contact display fallbacks for readers without a server name. */
export interface ReaderLookup {
  names?: ReadonlyMap<string, string>;
  phones?: ReadonlyMap<string, string>;
}

export interface SeenByOptions extends ReaderLookup {
  /** Own account identities; never listed as readers. */
  selfIds?: readonly string[];
  maxNames?: number;
}

function readTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function identityDigits(value: string): string {
  const user = value.split("@")[0]?.split(":")[0] ?? value;
  return user.replace(/\D/g, "");
}

/**
 * Whether a reader row is the signed-in account itself. Matching is by exact
 * id or by the digits of a JID/phone, so a LID/PN spelling of our own number
 * cannot slip into the "Seen by" list.
 */
export function isSelfReader(
  reader: Pick<MessageRead, "remote_id">,
  selfIds: readonly string[] | undefined,
): boolean {
  if (!selfIds || selfIds.length === 0) return false;
  const remoteId = reader.remote_id.trim();
  if (remoteId === "") return true;
  const remoteLower = remoteId.toLowerCase();
  const remoteDigits = identityDigits(remoteId);
  return selfIds.some((selfId) => {
    const candidate = selfId.trim();
    if (candidate === "") return false;
    if (candidate.toLowerCase() === remoteLower) return true;
    const candidateDigits = identityDigits(candidate);
    return candidateDigits !== "" && candidateDigits === remoteDigits;
  });
}

/**
 * Honest, display-ready reader rows: drop malformed/self rows, collapse
 * duplicate `remote_id`s (newest `read_at` wins, a missing name is filled from
 * the newer row), and sort oldest-first when timestamps are available so
 * partial live receipts and a refreshed DTO produce the same summary order.
 */
export function normalizeReaders<T extends ReaderLike>(
  readers: readonly T[] | null | undefined,
  { selfIds }: { selfIds?: readonly string[] } = {},
): T[] {
  if (!readers || readers.length === 0) return [];
  const byId = new Map<string, { reader: T; index: number }>();
  readers.forEach((reader, index) => {
    const remoteId = reader.remote_id?.trim() ?? "";
    if (remoteId === "") return;
    const trimmed =
      remoteId === reader.remote_id
        ? reader
        : ({ ...reader, remote_id: remoteId } as T);
    if (isSelfReader(trimmed, selfIds)) return;
    const existing = byId.get(remoteId);
    if (!existing) {
      byId.set(remoteId, { reader: trimmed, index });
      return;
    }
    const existingAt = readTime(existing.reader.read_at);
    const nextAt = readTime(trimmed.read_at);
    if (nextAt !== null && (existingAt === null || nextAt > existingAt)) {
      byId.set(remoteId, {
        reader: {
          ...trimmed,
          name: trimmed.name ?? existing.reader.name ?? null,
        },
        index: existing.index,
      });
    } else if (!existing.reader.name && trimmed.name) {
      byId.set(remoteId, {
        reader: { ...existing.reader, name: trimmed.name },
        index: existing.index,
      });
    }
  });
  return [...byId.values()]
    .sort((left, right) => {
      const leftAt = readTime(left.reader.read_at);
      const rightAt = readTime(right.reader.read_at);
      if (leftAt !== null && rightAt !== null && leftAt !== rightAt) {
        return leftAt - rightAt;
      }
      if (leftAt !== null && rightAt === null) return -1;
      if (leftAt === null && rightAt !== null) return 1;
      return left.index - right.index;
    })
    .map(({ reader }) => reader);
}

/**
 * A reader's label: the resolved server name, then the participant/contact
 * lookup, then the phone number for a phone JID, then a neutral "Someone". A
 * LID is an identifier, not a person, so it is never printed.
 */
export function readerLabel(reader: ReaderLike, lookup: ReaderLookup = {}): string {
  const name =
    validDisplayName(reader.name) ??
    validDisplayName(lookupIdentityMap(lookup.names, reader.remote_id));
  if (name !== null) return name;
  const phone = validPhoneNumber(
    lookupIdentityMap(lookup.phones, reader.remote_id),
  );
  if (phone !== null) return phone;
  const token = reader.remote_id.split(/[@:]/)[0] ?? "";
  if (reader.remote_id.endsWith("@s.whatsapp.net") && /^\d+$/.test(token)) {
    return formatPhone(`+${token}`);
  }
  return translateCurrent("seen.someone");
}

/**
 * The line under an outgoing group bubble:
 * `Seen by Ina, Adam, Áďa and 21 others`. Returns null when WhatsApp sent no
 * visible reader identities (or only our own), so the UI says nothing instead
 * of "Seen by 0".
 */
export function seenBySummary(
  readers: readonly ReaderLike[] | null | undefined,
  options: number | SeenByOptions = {},
): string | null {
  const opts: SeenByOptions =
    typeof options === "number" ? { maxNames: options } : options;
  const visible = normalizeReaders(readers, { selfIds: opts.selfIds });
  if (visible.length === 0) return null;
  const labels = visible.map((reader) => readerLabel(reader, opts));
  const maxNames = Math.max(1, opts.maxNames ?? SEEN_BY_NAMES);
  const shown = labels.slice(0, maxNames);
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

/**
 * Statuses whose reader rows may be shown. `read` is the complete receipt;
 * `delivered`/`sent` carry partial group readers on servers that gate read
 * promotion on every participant. `failed`/`pending` never claim readers.
 */
export function canShowSeenBy(status: DeliveryStatus): boolean {
  return status === "read" || status === "delivered" || status === "sent";
}

interface ReceiptMessage {
  id: string;
  direction: "incoming" | "outgoing";
  status: DeliveryStatus;
  sender_id?: string | null;
  reads?: readonly ReaderLike[] | null;
}

/**
 * The id of the newest outgoing message that carries visible readers. The
 * thread is newest-first, so the first match wins. Beeper semantics: the
 * `Seen by` line belongs to the latest own message with receipts, not to every
 * bubble above it. Partial group receipts (delivered/sent with some readers)
 * qualify so the summary stays honest while the ticks stay uncoloured; failed
 * or pending sends and complete direct chats never show the line.
 */
export function latestSeenByMessageId(
  messages: readonly ReceiptMessage[],
  {
    direct = false,
    selfIds,
  }: { direct?: boolean; selfIds?: readonly string[] } = {},
): string | null {
  if (direct) return null;
  for (const message of messages) {
    if (message.direction !== "outgoing") continue;
    if (!canShowSeenBy(message.status)) continue;
    const sender = message.sender_id?.trim() ?? "";
    const ownIds = sender !== "" ? [...(selfIds ?? []), sender] : selfIds;
    if (normalizeReaders(message.reads, { selfIds: ownIds }).length === 0) {
      continue;
    }
    return message.id;
  }
  return null;
}
