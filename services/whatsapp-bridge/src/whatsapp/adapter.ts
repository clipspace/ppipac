import type { BridgeConfig } from "../config.js";
import type { LoggerLike } from "../events.js";
import type { ServerClient } from "../server-client.js";
import type { BackfillReport } from "./media-backfill.js";
import type { PairingState } from "./pairing.js";
import type {
  BridgeEventPayload,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  GroupDescriptionRequest,
  GroupEventData,
  GroupLeaveRequest,
  GroupParticipantsRequest,
  GroupSettingsRequest,
  GroupSubjectRequest,
  MuteRequest,
  MuteResult,
  PinRequest,
  PollCloseRequest,
  PairingCodeEventData,
  QrEventData,
  ReactRequest,
  ReadRequest,
  SendRequest,
  SendResult,
  TypingRequest,
  VoteRequest,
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
  /** A phone-number pairing code, when the start request asked for one. */
  onPairingCode(data: PairingCodeEventData): void;
  /** Full pairing snapshot whenever the phase/code/expiry changes. */
  onPairingState?(state: PairingState): void;
  onStatus(status: WhatsAppStatus): void;
  /** `eventId` lets deterministic events (history chunks) dedupe on retries. */
  onEvent(event: BridgeEventPayload, eventId?: string): void;
  onDisconnect(info: { loggedOut: boolean; error: string | null }): void;
}

export interface StartSessionOptions {
  /** Digits only, with the country code. */
  phoneNumber?: string;
  /** Explicit pairing request: replace existing linked credentials first. */
  replace?: boolean;
}

export interface RefreshPairingOptions {
  /** New phone number for the same live pairing socket; defaults to the current one. */
  phoneNumber?: string;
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
  /** `phoneNumber` requests a pairing code instead of waiting for a QR. */
  start(options?: StartSessionOptions): Promise<void>;
  stop(): Promise<void>;
  status(): WhatsAppStatus;
  /** Current per-session pairing lifecycle snapshot (never logs the code). */
  pairingState(): PairingState;
  /**
   * Ask the live pairing socket for a new code without dropping the socket or
   * starting a new session. Throws when no pairing socket is available.
   */
  refreshPairing(options?: RefreshPairingOptions): Promise<PairingState>;
  send(request: SendRequest): Promise<SendResult>;
  edit(request: EditRequest): Promise<void>;
  delete(request: DeleteRequest): Promise<void>;
  read(request: ReadRequest): Promise<void>;
  typing(request: TypingRequest): Promise<void>;
  /** Mute or unmute a chat on the network, or report why a mode is unsupported. */
  mute(request: MuteRequest): Promise<MuteResult>;
  /** Current group metadata (subject, description, settings, members). */
  groupMetadata(groupId: string): Promise<GroupEventData>;
  /** Rename the group and return the metadata WhatsApp reported back. */
  updateGroupSubject(request: GroupSubjectRequest): Promise<GroupEventData>;
  updateGroupDescription(
    request: GroupDescriptionRequest,
  ): Promise<GroupEventData>;
  /** Add/remove members or promote/demote admins, then return the metadata. */
  updateGroupParticipants(
    request: GroupParticipantsRequest,
  ): Promise<GroupEventData>;
  updateGroupSettings(request: GroupSettingsRequest): Promise<GroupEventData>;
  leaveGroup(request: GroupLeaveRequest): Promise<void>;
  /** Send or remove (empty emoji) a reaction. */
  react(request: ReactRequest): Promise<void>;
  /** Pin or unpin a message in its chat. */
  pin(request: PinRequest): Promise<void>;
  /**
   * Vote in a native poll. WhatsApp can cast a real ballot as the linked
   * account (an encrypted `pollUpdateMessage`); adapters for networks without
   * a bot vote endpoint throw `UnsupportedCapabilityError`.
   */
  vote(request: VoteRequest): Promise<void>;
  /** Close a native poll where the network exposes it. */
  closePoll(request: PollCloseRequest): Promise<void>;
  /** Profile picture URL for a contact/group, or null when unset. */
  profilePicture(remoteId: string): Promise<string | null>;
  /**
   * Search cached contacts and direct chats by name, username, phone or JID.
   * No network call is made; an empty query returns recent direct peers.
   */
  searchDirectory(query: string, limit: number): Promise<DirectoryContact[]>;
  /**
   * Resolve a person to a direct chat peer without sending a message. Phone
   * lookups validate existence through WhatsApp; explicit JIDs are trusted.
   */
  resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult>;
  /**
   * Archive media for messages the server stored without bytes. Bounded and
   * resumable; throws when the network session is not connected.
   */
  backfillMedia(options?: { limit?: number }): Promise<BackfillReport>;
  logout(): Promise<void>;
}

export interface WhatsAppAdapter {
  readonly name: string;
  createSession(context: SessionContext): WhatsAppSession;
}

export const BAILEYS_VERSION = "7.0.0";
