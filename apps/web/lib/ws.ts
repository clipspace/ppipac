import { API_BASE_PATH } from "@ppipac/contracts";
import type { ChatParticipant, WsEvent } from "@ppipac/contracts";

import { API_ORIGIN } from "@/lib/api";
import type { AccountStatus, ChatSource } from "@/lib/beta";

/** Vault events are announced by the backend but are not in the published type union yet. */
export type VaultEvent =
  | { type: "vault.locked"; data: Record<string, unknown> }
  | { type: "vault.unlocked"; data: Record<string, unknown> };

/**
 * Events the beta server already emits but the published contracts union does
 * not list yet. Keeping them here lets the realtime provider narrow safely.
 */
export interface WhatsAppPairingCodeEvent {
  type: "whatsapp.pairing_code";
  data: {
    /** 8-character code for "Link with phone number". */
    code: string;
    phone_number: string;
    expires_at: string;
    /** Newer bridge replays also include the phase and linked device label. */
    phase?: string;
    status?: string;
    device_name?: string | null;
    deviceName?: string | null;
  };
}

/** Recoverable pairing phase/code snapshot pushed by newer servers. */
export interface WhatsAppPairingStateEvent {
  type: "whatsapp.pairing_state";
  data: {
    phase?: string;
    status?: string;
    state?: string;
    code?: string | null;
    phone_number?: string | null;
    phoneNumber?: string | null;
    expires_at?: string | null;
    expiresAt?: string | null;
    error?: string | { code?: string | null; message?: string | null } | null;
    error_code?: string | null;
    last_error?: string | null;
    last_error_code?: string | null;
    device_name?: string | null;
    deviceName?: string | null;
    updated_at?: string;
    sequence?: number;
  };
}

export interface ChatParticipantsEvent {
  type: "chat.participants";
  data: {
    chat_id: string;
    participants: ChatParticipant[];
  };
}

export interface RealtimePongEvent {
  type: "pong";
  data: Record<string, never>;
}

/** Connection/account payload extras used for monotonic staleness checks. */
export interface RealtimeConnectionEventData {
  account_id?: string;
  source?: ChatSource;
  status?: AccountStatus;
  connected?: boolean;
  last_error?: string | null;
  last_error_code?: string | null;
  remote_account_id?: string | null;
  qr?: string | null;
  expires_at?: string | null;
  updated_at?: string;
  updatedAt?: string;
  sequence?: number;
  seq?: number;
  revision?: number;
}

export type RealtimeEvent =
  | WsEvent
  | VaultEvent
  | WhatsAppPairingCodeEvent
  | WhatsAppPairingStateEvent
  | ChatParticipantsEvent
  | RealtimePongEvent;

export type RealtimeConnection =
  | "idle"
  | "connecting"
  | "open"
  | "reconnecting";

export function buildWebSocketUrl(token: string): string {
  // A deployed instance serves the API from the same origin; the dev server
  // points at a separate host through NEXT_PUBLIC_API_URL.
  const base =
    API_ORIGIN ||
    (typeof window === "undefined" ? "http://localhost" : window.location.origin);
  const url = new URL(`${base}${API_BASE_PATH}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  return url.toString();
}

/** Exponential backoff with jitter, capped at 30 seconds. */
export function reconnectDelay(attempt: number): number {
  const base = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  return base + Math.floor(Math.random() * 500);
}

export function isVaultEvent(event: RealtimeEvent): event is VaultEvent {
  return event.type === "vault.locked" || event.type === "vault.unlocked";
}

export function isPairingCodeEvent(
  event: RealtimeEvent,
): event is WhatsAppPairingCodeEvent {
  return event.type === "whatsapp.pairing_code";
}

export function isPairingStateEvent(
  event: RealtimeEvent,
): event is WhatsAppPairingStateEvent {
  return event.type === "whatsapp.pairing_state";
}

export function isChatParticipantsEvent(
  event: RealtimeEvent,
): event is ChatParticipantsEvent {
  return event.type === "chat.participants";
}

export function parseRealtimeEvent(raw: string): RealtimeEvent | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.type !== "string" || record.type.trim() === "") return null;
    return value as RealtimeEvent;
  } catch {
    return null;
  }
}
