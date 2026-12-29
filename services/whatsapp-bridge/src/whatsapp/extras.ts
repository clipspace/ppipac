import type {
  Chat,
  Contact,
  GroupMetadata,
  proto,
  WACallEvent,
} from "baileys";

import type {
  CallEventData,
  ChatEventData,
  ContactEventData,
  ContactNameSource,
  GroupEventData,
  GroupParticipantData,
  KnownContactNameState,
  ReactionEventData,
  ReceiptEventData,
  ReceiptReaderData,
  ReceiptStatus,
} from "../types.js";
import {
  canonicalUserId,
  isLidJid,
  normalizeUserJid,
  pnJidFromPhone,
  timestampToMs,
  timestampToRfc3339,
  toE164,
  validContactName,
} from "./normalize.js";

/**
 * Pure Baileys → wire mappings for the extra WhatsApp surfaces. Kept free of
 * socket state so they can be unit-tested without opening a connection.
 */

/**
 * A phone field as E.164, ignoring LIDs and malformed values.
 *
 * Call and contact payloads are inconsistent: some carry `+420…`, some a
 * `420…@s.whatsapp.net` JID, and some a LID. Only a real number may become
 * `phone_number`; a LID's digits are not a phone number.
 */
function e164FromField(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || isLidJid(trimmed)) return null;
  if (trimmed.startsWith("+")) return /^\+\d+$/.test(trimmed) ? trimmed : null;
  return toE164(trimmed);
}

export interface ResolvedContactName {
  /** Best display name, or undefined when only opaque/placeholder data exists. */
  name?: string;
  name_source?: ContactNameSource;
  saved_name?: string;
  verified_name?: string;
  notify_name?: string;
}

/**
 * Resolve a contact's wire name fields without ever using `contact.username`
 * as a display fallback.
 *
 * Priority is saved address-book name > verified/business name > push
 * (`notify`) name. A previously known higher-priority source wins over an
 * incoming lower one (a push update cannot erase a saved name); an incoming
 * valid value of the same source updates that source (contact rename). Masked
 * placeholders, raw ids and opaque username tokens are rejected on every slot.
 */
export function resolveContactName(
  contact: Partial<Contact>,
  known?: KnownContactNameState | null,
): ResolvedContactName {
  const saved =
    validContactName(contact.name) ?? validContactName(known?.saved_name);
  const verified =
    validContactName(contact.verifiedName) ??
    validContactName(known?.verified_name);
  const notify =
    validContactName(contact.notify) ?? validContactName(known?.notify_name);
  const display =
    saved !== undefined
      ? { name: saved, name_source: "saved" as const }
      : verified !== undefined
        ? { name: verified, name_source: "verified" as const }
        : notify !== undefined
          ? { name: notify, name_source: "notify" as const }
          : {};
  return {
    ...display,
    ...(saved !== undefined ? { saved_name: saved } : {}),
    ...(verified !== undefined ? { verified_name: verified } : {}),
    ...(notify !== undefined ? { notify_name: notify } : {}),
  };
}

/**
 * One Baileys contact as the wire event.
 *
 * A LID is an identifier, not a phone number: turning its digits into
 * `+<lid digits>` (what the old fallback did) created fictitious contacts. A
 * LID therefore only gets a `phone_number` when WhatsApp itself supplied one,
 * and is only rewritten to a phone JID when a mapping is known (the resolver's
 * answer or `contact.phoneNumber`). Without a mapping it stays `@lid`.
 */
export function contactEvent(
  contact: Partial<Contact>,
  pnForLid?: string | null,
  known?: KnownContactNameState | null,
): ContactEventData | null {
  if (typeof contact.id !== "string" || contact.id === "") return null;
  // The server keys contacts by remote id; a `:device` suffix would create a
  // second row for the same person.
  const id = normalizeUserJid(contact.id);
  // A group or channel is a chat, not a person; history sync lists every
  // conversation under `contacts`, so never emit those as contact events.
  const lowerId = id.toLowerCase();
  if (
    lowerId.endsWith("@g.us") ||
    lowerId.endsWith("@broadcast") ||
    lowerId.endsWith("@newsletter") ||
    lowerId === "status@broadcast"
  ) {
    return null;
  }

  const resolvedName = resolveContactName(contact, known);
  const rawPhone =
    typeof contact.phoneNumber === "string" && contact.phoneNumber.trim() !== ""
      ? contact.phoneNumber.trim()
      : null;
  const lid = isLidJid(id) ? id : null;

  if (lid !== null) {
    // A resolver answer that is itself a LID is not a mapping. Keeping it would
    // put a LID in `remote_id` and the same LID in `lid_remote_id`, so a
    // contact row would point at itself.
    const mappedPn =
      typeof pnForLid === "string" &&
      pnForLid.trim() !== "" &&
      !isLidJid(pnForLid.trim())
        ? normalizeUserJid(pnForLid)
        : null;
    const pn = mappedPn ?? pnJidFromPhone(rawPhone);
    const remoteId = pn === null ? lid : normalizeUserJid(pn);
    // `contact.phoneNumber` may itself be a LID; ignore it instead of
    // formatting its digits. A real mapped PN is a valid fallback.
    const phone =
      e164FromField(rawPhone) ??
      (mappedPn === null ? null : toE164(mappedPn));
    return {
      remote_id: remoteId,
      ...(remoteId === lid ? {} : { lid_remote_id: lid }),
      ...resolvedName,
      ...(phone !== null ? { phone_number: phone } : {}),
      ...(contact.imgUrl !== undefined ? { avatar_url: contact.imgUrl } : {}),
      ...(typeof contact.status === "string" && contact.status !== ""
        ? { status_text: contact.status }
        : {}),
    };
  }

  const phone = e164FromField(rawPhone) ?? toE164(id);
  // A PN contact can still name its LID twin; that is a real mapping from
  // WhatsApp and the server keeps it so late LID traffic finds the chat.
  const lidTwin =
    typeof contact.lid === "string" && isLidJid(contact.lid)
      ? normalizeUserJid(contact.lid)
      : null;

  return {
    remote_id: id,
    ...(lidTwin === null ? {} : { lid_remote_id: lidTwin }),
    ...resolvedName,
    ...(phone !== null ? { phone_number: phone } : {}),
    ...(contact.imgUrl !== undefined ? { avatar_url: contact.imgUrl } : {}),
    ...(typeof contact.status === "string" && contact.status !== ""
      ? { status_text: contact.status }
      : {}),
  };
}

/**
 * Map one Baileys reaction update to the wire event.
 *
 * `from_me` is what lets the server attribute the linked account's own
 * reactions to the local user: in a DM `reaction.key.participant` is absent and
 * `remoteJid` is the other party, so the key alone cannot identify the sender.
 */
export function reactionEvent(
  chatId: string,
  messageId: string,
  reaction: proto.IReaction,
): ReactionEventData {
  const emoji = typeof reaction.text === "string" ? reaction.text : "";
  const sender = reaction.key?.participant ?? reaction.key?.remoteJid ?? chatId;
  return {
    chat_remote_id: chatId,
    message_remote_id: messageId,
    emoji,
    sender_remote_id: canonicalUserId(sender),
    from_me: reaction.key?.fromMe === true,
    timestamp: timestampToRfc3339(reaction.senderTimestampMs ?? Date.now()),
    ...(emoji === "" ? { remove: true } : {}),
  };
}

/**
 * Map one Baileys receipt group to the wire event.
 *
 * The server keys this event on `chat_remote_id` and then on each id in
 * `message_remote_ids`; both must be canonical (see `canonicalChatId`) or the
 * lookup misses the stored chat. Kept here, exported and covered by a contract
 * test, because a drift in these field names is silent on the wire.
 */
export function receiptEvent(
  chatId: string,
  messageIds: readonly string[],
  status: ReceiptStatus,
  timestamp: string,
  readers: readonly ReceiptReaderData[] = [],
): ReceiptEventData {
  return {
    chat_remote_id: chatId,
    message_remote_ids: [...messageIds],
    status,
    timestamp,
    readers: [...readers],
  };
}

/** One receipt Baileys reported, already resolved to the canonical ids. */
export interface ReceiptEntry {
  chatId: string;
  messageId: string;
  status: ReceiptStatus;
  timestampMs: number;
  /** Participant who read it; absent when the ack carries no reader. */
  readerId?: string;
}

/** The Baileys receipt timestamp/user fields this mapper consumes. */
export interface BaileysReceiptFields {
  readTimestamp?: unknown;
  receiptTimestamp?: unknown;
  playedTimestamp?: unknown;
  userJid?: unknown;
}

/**
 * Map one Baileys receipt to a wire entry.
 *
 * Delivery `receiptTimestamp` is a delivered ack and played `playedTimestamp`
 * is a playback ack, not a read: neither may name a reader, or "Seen by" would
 * show as soon as the message lands. Only `readTimestamp` carries `userJid`.
 */
export function receiptEntryFromBaileys(
  chatId: string,
  messageId: string,
  receipt: BaileysReceiptFields,
): ReceiptEntry | null {
  if (chatId === "" || messageId === "") return null;
  let status: ReceiptStatus;
  let timestampValue: unknown;
  let isRead = false;
  if (receipt.readTimestamp !== undefined && receipt.readTimestamp !== null) {
    status = "read";
    isRead = true;
    timestampValue = receipt.readTimestamp;
  } else if (
    receipt.receiptTimestamp !== undefined &&
    receipt.receiptTimestamp !== null
  ) {
    status = "delivered";
    timestampValue = receipt.receiptTimestamp;
  } else if (
    receipt.playedTimestamp !== undefined &&
    receipt.playedTimestamp !== null
  ) {
    // Played keeps the old read-tick promotion, but it is not a read event.
    status = "read";
    timestampValue = receipt.playedTimestamp;
  } else {
    return null;
  }
  const readerId =
    isRead && typeof receipt.userJid === "string" && receipt.userJid.trim() !== ""
      ? canonicalUserId(receipt.userJid)
      : undefined;
  return {
    chatId,
    messageId,
    status,
    timestampMs: timestampToMs(timestampValue),
    ...(readerId === undefined ? {} : { readerId }),
  };
}

/**
 * Fold Baileys receipts into wire events.
 *
 * Aggregate behaviour is unchanged: ids with the same chat and status share
 * one event and the newest timestamp wins. On top of that each reader is kept
 * per message, deduped by `(message, reader)` and forward-only on time, so a
 * replayed receipt cannot move a read earlier. A reader is attached only to a
 * real `read` receipt for the message it actually read; delivered, sent and
 * failed events are always readerless.
 */
export function receiptEvents(
  entries: readonly ReceiptEntry[],
): ReceiptEventData[] {
  const groups = new Map<
    string,
    {
      chatId: string;
      status: ReceiptStatus;
      ids: Set<string>;
      timestampMs: number;
      readers: Map<string, ReceiptReaderData & { timestampMs: number }>;
    }
  >();

  for (const entry of entries) {
    if (entry.chatId === "" || entry.messageId === "") continue;
    const key = `${entry.chatId}|${entry.status}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        chatId: entry.chatId,
        status: entry.status,
        ids: new Set(),
        timestampMs: entry.timestampMs,
        readers: new Map(),
      };
      groups.set(key, group);
    }
    group.ids.add(entry.messageId);
    group.timestampMs = Math.max(group.timestampMs, entry.timestampMs);

    if (entry.status !== "read") continue;
    if (entry.readerId === undefined || entry.readerId === "") continue;
    const readerKey = `${entry.messageId}|${entry.readerId}`;
    const existing = group.readers.get(readerKey);
    if (existing === undefined || existing.timestampMs < entry.timestampMs) {
      group.readers.set(readerKey, {
        message_remote_id: entry.messageId,
        user_remote_id: entry.readerId,
        timestamp: new Date(entry.timestampMs).toISOString(),
        timestampMs: entry.timestampMs,
      });
    }
  }

  return [...groups.values()].map((group) =>
    receiptEvent(
      group.chatId,
      [...group.ids],
      group.status,
      new Date(group.timestampMs).toISOString(),
      [...group.readers.values()].map(({ timestampMs: _timestampMs, ...reader }) => reader),
    ),
  );
}

export function groupParticipant(
  participant: Partial<GroupMetadata["participants"][number]>,
): GroupParticipantData | null {
  const id = participant.id;
  if (typeof id !== "string" || id === "") return null;
  const data = contactEvent(participant);
  const admin: GroupParticipantData["admin"] =
    participant.isSuperAdmin === true || participant.admin === "superadmin"
      ? "superadmin"
      : participant.isAdmin === true || participant.admin === "admin"
        ? "admin"
        : null;
  return {
    remote_id: data?.remote_id ?? normalizeUserJid(id),
    ...(data?.name !== undefined ? { name: data.name } : {}),
    ...(data?.phone_number !== undefined
      ? { phone_number: data.phone_number }
      : {}),
    admin,
  };
}

export function groupEvent(
  group: Partial<GroupMetadata>,
  fallbackSubject?: string,
): GroupEventData {
  const participants = (group.participants ?? [])
    .map((participant) => groupParticipant(participant))
    .filter(
      (participant): participant is GroupParticipantData => participant !== null,
    );
  const subject = group.subject ?? fallbackSubject;
  return {
    remote_id: group.id ?? "",
    ...(subject !== undefined ? { subject } : {}),
    ...(group.desc !== undefined ? { description: group.desc } : {}),
    ...(group.owner !== undefined ? { owner_remote_id: group.owner } : {}),
    ...(group.announce !== undefined ? { announce: group.announce } : {}),
    ...(group.restrict !== undefined ? { restrict: group.restrict } : {}),
    ...(group.joinApprovalMode !== undefined
      ? { approval_required: group.joinApprovalMode }
      : {}),
    ...(group.isCommunity !== undefined
      ? { is_community: group.isCommunity }
      : {}),
    ...(group.size !== undefined ? { size: group.size } : {}),
    ...(group.ephemeralDuration !== undefined
      ? { ephemeral_seconds: group.ephemeralDuration }
      : {}),
    ...(participants.length > 0 ? { participants } : {}),
  };
}

export function chatExtras(
  chat: Partial<Chat>,
): Pick<
  ChatEventData,
  "archived" | "pinned" | "muted_until" | "ephemeral_seconds"
> {
  return {
    ...(chat.archived !== undefined && chat.archived !== null
      ? { archived: chat.archived }
      : {}),
    // `pinned` is a timestamp-like counter on WhatsApp, 0 when unpinned. Send
    // both states so unpinning on the phone clears it in ppipac too.
    ...(typeof chat.pinned === "number" ? { pinned: chat.pinned > 0 } : {}),
    // Always state the mute: an RFC 3339 instant when WhatsApp has a mute in
    // force, an explicit `null` otherwise. Omitting the key would mean "no
    // information" and the server would keep a mute the user just cleared on
    // the phone. `muteEndTime` is epoch milliseconds (`null` when unmuted).
    muted_until:
      typeof chat.muteEndTime === "number"
        ? timestampToRfc3339(chat.muteEndTime)
        : null,
    ...(chat.ephemeralExpiration !== undefined &&
    chat.ephemeralExpiration !== null
      ? { ephemeral_seconds: chat.ephemeralExpiration }
      : {}),
  };
}

/** Call signalling only; never audio. */
export function callEvent(call: WACallEvent): CallEventData {
  // `callerPn` is sometimes a PN JID, sometimes an already-formatted number and
  // sometimes a LID. Only a real phone number may reach the wire.
  const callerPhone = e164FromField(call.callerPn);
  return {
    chat_remote_id:
      call.isGroup === true ? (call.groupJid ?? call.chatId) : call.chatId,
    call_id: call.id,
    sender_remote_id: call.from,
    timestamp: call.date.toISOString(),
    status: call.status,
    is_video: call.isVideo === true,
    is_group: call.isGroup === true,
    offline: call.offline,
    ...(callerPhone === null ? {} : { caller_phone_number: callerPhone }),
    ...(call.latencyMs !== undefined ? { latency_ms: call.latencyMs } : {}),
  };
}
