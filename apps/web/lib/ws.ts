import { API_BASE_PATH } from "@ppipac/contracts";
import type { WsEvent } from "@ppipac/contracts";

import { API_ORIGIN } from "@/lib/api";

/** Vault events are announced by the backend but are not in the published type union yet. */
export type VaultEvent =
  | { type: "vault.locked"; data: Record<string, unknown> }
  | { type: "vault.unlocked"; data: Record<string, unknown> };

export type RealtimeEvent = WsEvent | VaultEvent;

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

export function parseRealtimeEvent(raw: string): RealtimeEvent | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.type !== "string") return null;
    return value as RealtimeEvent;
  } catch {
    return null;
  }
}
