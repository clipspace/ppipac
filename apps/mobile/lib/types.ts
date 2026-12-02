import type {
  Chat,
  Contact,
  Message,
  User,
  WhatsAppStatus,
} from "@ppipac/contracts";

/** A chat plus the newest message when the server can supply it. */
export interface ChatRow {
  chat: Chat;
  last_message: Message | null;
}

export interface BootstrapPayload {
  user: User;
  chats: ChatRow[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus | null;
  cursor: string | null;
  server_time: string;
}

export interface SyncPayload {
  chats: ChatRow[];
  messages: Message[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus | null;
  cursor: string | null;
  has_more: boolean;
}

export interface PairingQr {
  qr: string;
  expires_at: string;
}

export type SyncPhase = "idle" | "syncing" | "live" | "offline";

export type VaultState = "locked" | "unlocked" | "plain";

export interface UploadAsset {
  uri: string;
  name: string;
  type: string;
  size?: number;
  file?: File;
}
