import type { BridgeConfig } from "../config.js";
import type { LoggerLike } from "../events.js";
import type { ServerClient } from "../server-client.js";
import type {
  BridgeEventPayload,
  DeleteRequest,
  EditRequest,
  QrEventData,
  ReadRequest,
  SendRequest,
  SendResult,
  TypingRequest,
  WhatsAppStatus,
} from "../types.js";

/**
 * WhatsApp adapter boundary.
 *
 * The rest of the bridge (HTTP routes, event delivery, credential persistence)
 * must not import Baileys types directly. The mock adapter implements the same
 * interface and is selected with `MOCK_WHATSAPP=1`.
 */

export interface AdapterCallbacks {
  onQr(data: QrEventData): void;
  onStatus(status: WhatsAppStatus): void;
  onEvent(event: BridgeEventPayload): void;
  onDisconnect(info: { loggedOut: boolean; error: string | null }): void;
}

export interface SessionContext {
  userId: string;
  internalBaseUrl: string;
  config: BridgeConfig;
  logger: LoggerLike;
  server: ServerClient;
  callbacks: AdapterCallbacks;
}

export interface WhatsAppSession {
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): WhatsAppStatus;
  send(request: SendRequest): Promise<SendResult>;
  edit(request: EditRequest): Promise<void>;
  delete(request: DeleteRequest): Promise<void>;
  read(request: ReadRequest): Promise<void>;
  typing(request: TypingRequest): Promise<void>;
  logout(): Promise<void>;
}

export interface WhatsAppAdapter {
  readonly name: string;
  createSession(context: SessionContext): WhatsAppSession;
}

export const BAILEYS_VERSION = "7.0.0";
