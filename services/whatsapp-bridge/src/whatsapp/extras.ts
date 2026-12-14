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
  GroupEventData,
  GroupParticipantData,
  ReactionEventData,
  ReceiptEventData,
  ReceiptStatus,
} from "../types.js";
import {
  canonicalUserId,
  timestampToRfc3339,
  toE164,
} from "./normalize.js";

/**
 * Pure Baileys → wire mappings for the extra WhatsApp surfaces. Kept free of
 * socket state so they can be unit-tested without opening a connection.
 */

export function contactEvent(contact: Partial<Contact>): ContactEventData | null {
  const id = contact.id;
  if (typeof id !== "string" || id === "") return null;

  const name =
    contact.name ?? contact.notify ?? contact.verifiedName ?? contact.username;
  const phone =
    typeof contact.phoneNumber === "string" &&
    contact.phoneNumber.startsWith("+")
      ? contact.phoneNumber
      : (toE164(contact.phoneNumber) ?? toE164(id));

  return {
    remote_id: id,
    ...(typeof name === "string" && name !== "" ? { name } : {}),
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
): ReceiptEventData {
  return {
    chat_remote_id: chatId,
    message_remote_ids: [...messageIds],
    status,
    timestamp,
  };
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
    remote_id: id,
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
    ...(call.callerPn !== undefined
      ? { caller_phone_number: call.callerPn }
      : {}),
    ...(call.latencyMs !== undefined ? { latency_ms: call.latencyMs } : {}),
  };
}
