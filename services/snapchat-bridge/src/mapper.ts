import type {
  BridgeMessage,
  ChatRef,
  MediaRef,
  MessageEventData,
  MessageKind,
} from "./types.js";

export const SNAP_CONTENT_TYPES = {
  SNAP: 1,
  CHAT: 2,
  EXTERNAL_MEDIA: 3,
  SHARE: 4,
  NOTE: 5,
  STICKER: 6,
  STATUS: 7,
  LOCATION: 8,
} as const;

export interface RawSnapMessage {
  id: string;
  senderId: string;
  senderName: string;
  createdAt: number;
  contentType: number;
  text: string;
  hasMedia: boolean;
  remoteMediaCount: number;
  quotedId: string;
  quotedSenderId: string;
}

export interface RawSnapParticipant {
  id: string;
  name: string;
  username: string;
}

export interface RawSnapConversation {
  id: string;
  title: string;
  kind: string;
  participants: RawSnapParticipant[];
  messages: RawSnapMessage[];
  lastAt: number;
}

export interface SnapSnapshot {
  ok: boolean;
  reason: string;
  userId: string;
  conversations: RawSnapConversation[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function parseSnapshot(value: unknown): SnapSnapshot {
  if (!isRecord(value)) {
    return { ok: false, reason: "invalid_snapshot", userId: "", conversations: [] };
  }
  const conversationsRaw = Array.isArray(value["conversations"])
    ? value["conversations"]
    : [];
  const conversations: RawSnapConversation[] = [];
  for (const convRaw of conversationsRaw) {
    if (!isRecord(convRaw)) continue;
    const id = str(convRaw["id"]);
    if (id === "") continue;
    const participantsRaw = Array.isArray(convRaw["participants"])
      ? convRaw["participants"]
      : [];
    const participants: RawSnapParticipant[] = [];
    for (const pRaw of participantsRaw) {
      if (!isRecord(pRaw)) continue;
      const pid = str(pRaw["id"]);
      if (pid === "") continue;
      participants.push({
        id: pid,
        name: str(pRaw["name"]),
        username: str(pRaw["username"]),
      });
    }
    const messagesRaw = Array.isArray(convRaw["messages"]) ? convRaw["messages"] : [];
    const messages: RawSnapMessage[] = [];
    for (const mRaw of messagesRaw) {
      if (!isRecord(mRaw)) continue;
      const mid = str(mRaw["id"]);
      if (mid === "") continue;
      messages.push({
        id: mid,
        senderId: str(mRaw["senderId"]),
        senderName: str(mRaw["senderName"]),
        createdAt: num(mRaw["createdAt"]),
        contentType: num(mRaw["contentType"]),
        text: str(mRaw["text"]),
        hasMedia: mRaw["hasMedia"] === true,
        remoteMediaCount: num(mRaw["remoteMediaCount"]),
        quotedId: str(mRaw["quotedId"]),
        quotedSenderId: str(mRaw["quotedSenderId"]),
      });
    }
    conversations.push({
      id,
      title: str(convRaw["title"]) || "Snapchat",
      kind: str(convRaw["kind"]) || "direct",
      participants,
      messages,
      lastAt: num(convRaw["lastAt"]),
    });
  }
  return {
    ok: value["ok"] === true,
    reason: str(value["reason"]),
    userId: str(value["userId"]),
    conversations,
  };
}

export type MessageClassification =
  | {
      action: "text";
      kind: "text" | "system";
      text: string;
      viewOnce: boolean;
      placeholder: boolean;
      placeholderReason: string | null;
    }
  | {
      action: "media";
      contentType: number;
      viewOnce: boolean;
      placeholderText: string;
    };

const SNAP_PLACEHOLDER = "[Snap — media is not available on Snapchat Web]";
const MEDIA_PLACEHOLDER = "[Media — could not be loaded]";
const STICKER_PLACEHOLDER = "[Sticker]";

/**
 * Decide how a store message maps onto ppipac's message kinds. Snap content
 * (contentType 1) is always view_once; saved chat media (2/3) is not. When a
 * snap/media payload is absent (the server sent a mobile-only payload-less
 * event) or cannot be fetched, callers emit the placeholder text instead of
 * inventing media.
 */
export function classifyMessage(
  message: Pick<RawSnapMessage, "contentType" | "text" | "hasMedia">,
): MessageClassification {
  const text = message.text.trim();
  switch (message.contentType) {
    case SNAP_CONTENT_TYPES.SNAP:
      if (message.hasMedia) {
        return {
          action: "media",
          contentType: SNAP_CONTENT_TYPES.SNAP,
          viewOnce: true,
          placeholderText: SNAP_PLACEHOLDER,
        };
      }
      return {
        action: "text",
        kind: "text",
        text: SNAP_PLACEHOLDER,
        viewOnce: true,
        placeholder: true,
        placeholderReason: "payload_less",
      };
    case SNAP_CONTENT_TYPES.CHAT:
      if (text !== "") {
        return {
          action: "text",
          kind: "text",
          text,
          viewOnce: false,
          placeholder: false,
          placeholderReason: null,
        };
      }
      if (message.hasMedia) {
        return {
          action: "media",
          contentType: SNAP_CONTENT_TYPES.CHAT,
          viewOnce: false,
          placeholderText: MEDIA_PLACEHOLDER,
        };
      }
      return {
        action: "text",
        kind: "system",
        text: "[Unsupported Snapchat message]",
        viewOnce: false,
        placeholder: true,
        placeholderReason: "empty_message",
      };
    case SNAP_CONTENT_TYPES.EXTERNAL_MEDIA:
      if (message.hasMedia) {
        return {
          action: "media",
          contentType: SNAP_CONTENT_TYPES.EXTERNAL_MEDIA,
          viewOnce: false,
          placeholderText: MEDIA_PLACEHOLDER,
        };
      }
      return {
        action: "text",
        kind: "text",
        text: MEDIA_PLACEHOLDER,
        viewOnce: false,
        placeholder: true,
        placeholderReason: "payload_less",
      };
    case SNAP_CONTENT_TYPES.SHARE:
      return {
        action: "text",
        kind: "text",
        text: text === "" ? "[Shared content]" : text,
        viewOnce: false,
        placeholder: text === "",
        placeholderReason: text === "" ? "unsupported_content" : null,
      };
    case SNAP_CONTENT_TYPES.NOTE:
      return {
        action: "text",
        kind: "text",
        text: text === "" ? "[Note]" : text,
        viewOnce: false,
        placeholder: text === "",
        placeholderReason: text === "" ? "unsupported_content" : null,
      };
    case SNAP_CONTENT_TYPES.STICKER:
      if (message.hasMedia) {
        return {
          action: "media",
          contentType: SNAP_CONTENT_TYPES.STICKER,
          viewOnce: false,
          placeholderText: STICKER_PLACEHOLDER,
        };
      }
      return {
        action: "text",
        kind: "text",
        text: STICKER_PLACEHOLDER,
        viewOnce: false,
        placeholder: true,
        placeholderReason: "payload_less",
      };
    case SNAP_CONTENT_TYPES.STATUS:
      return {
        action: "text",
        kind: "system",
        text: text === "" ? "[Snapchat status update]" : text,
        viewOnce: false,
        placeholder: true,
        placeholderReason: text === "" ? "status" : null,
      };
    case SNAP_CONTENT_TYPES.LOCATION:
      return {
        action: "text",
        kind: "text",
        text: text === "" ? "[Location]" : text,
        viewOnce: false,
        placeholder: text === "",
        placeholderReason: text === "" ? "unsupported_content" : null,
      };
    default:
      return {
        action: "text",
        kind: "system",
        text: text === "" ? "[Unsupported Snapchat message]" : text,
        viewOnce: false,
        placeholder: text === "",
        placeholderReason: text === "" ? "unsupported_content" : null,
      };
  }
}

export interface BuildMessageParams {
  conversation: RawSnapConversation;
  message: RawSnapMessage;
  selfId: string;
  kind: MessageKind;
  text: string | null;
  media: MediaRef | null;
  viewOnce: boolean;
  historical: boolean;
  status: "sent" | null;
  extraMetadata?: Record<string, unknown>;
}

export function buildMessagePayload(
  params: BuildMessageParams,
): MessageEventData {
  const { conversation, message, selfId } = params;
  const others = conversation.participants.filter((p) => p.id !== selfId);
  const kind = others.length > 1 ? "group" : "direct";
  const chat: ChatRef = {
    remote_id: conversation.id,
    title: conversation.title || "Snapchat",
    kind,
  };
  const senderName =
    message.senderName ||
    conversation.participants.find((p) => p.id === message.senderId)?.name ||
    message.senderId;
  const bridgeMessage: BridgeMessage = {
    remote_id: message.id,
    sender_remote_id: message.senderId,
    sender_name: senderName,
    timestamp: new Date(message.createdAt > 0 ? message.createdAt : Date.now()).toISOString(),
    direction: message.senderId === selfId ? "outgoing" : "incoming",
    kind: params.kind,
    text: params.text,
    media: params.media,
    reply_to_remote_id: message.quotedId === "" ? null : message.quotedId,
    thread_id: null,
    mentions: [],
    poll: null,
    status: params.status,
    historical: params.historical,
    voice_duration_ms: null,
    waveform: null,
    view_once: params.viewOnce,
    ephemeral: false,
    expires_at: null,
  };
  const rawMetadata: Record<string, unknown> = {
    snapchat: {
      content_type: message.contentType,
      conversation_kind: kind,
      ...(message.quotedSenderId === "" ? {} : { quoted_sender_id: message.quotedSenderId }),
      ...(params.extraMetadata ?? {}),
    },
  };
  return { chat, message: bridgeMessage, raw_metadata: rawMetadata };
}
