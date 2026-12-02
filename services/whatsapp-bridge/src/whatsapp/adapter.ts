/**
 * WhatsApp adapter boundary.
 *
 * Phase 1 will implement this interface with Baileys 7. The rest of the bridge
 * (HTTP routes, event delivery, credential persistence) must not import Baileys
 * types directly, so the WhatsApp implementation can be replaced.
 */
export interface WhatsAppSession {
  start(userId: string): Promise<void>;
  stop(userId: string): Promise<void>;
  status(userId: string): Promise<"disconnected" | "pairing" | "connected" | "error">;
  send(userId: string, chatId: string, text: string): Promise<void>;
  logout(userId: string): Promise<void>;
}

export interface WhatsAppAdapter {
  session(userId: string): WhatsAppSession;
}

export const BAILEYS_VERSION = "7.0.0";
