/**
 * One WebSocket for the whole app. Events are hints: we patch the query cache
 * optimistically, dedupe message.new, and run a delta sync when the socket
 * comes back. No polling anywhere.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, type AppStateStatus } from "react-native";
import { router, usePathname } from "expo-router";
import {
  RealtimeClient,
  type RealtimeStatus,
} from "@ppipac/client-core";
import type { Contact, ScheduledMessage, WhatsAppStatus } from "@ppipac/contracts";

import { api } from "./api";
import { translateCurrent } from "./i18n/locales";
import { useAuth } from "./auth";
import { clearAvatarFailures } from "./avatars";
import { openChat } from "./chat-nav";
import {
  accountForChat,
  mergePollUpdate,
  normalizeAccount,
  normalizeChat,
  normalizeMessage,
  normalizePoll,
  SOURCE_META,
} from "./beta";
import { mergeContactList } from "./contact-names";
import { messageSnippet } from "./format";
import { pinsAfterMessageUpdate } from "./pinned-message";
import {
  effectiveNotificationLevel,
  shouldNotifyInApp,
  type SelfMentionIdentity,
} from "./notification-level";
import {
  applyDeleted,
  applyMessageToChats,
  applyReceipt,
  applyReceiptReaders,
  applyReceiptToChats,
  insertMessage,
  patchMessage,
  readMessagePages,
  removeMessage,
} from "./message-cache";
import {
  invalidateChatMedia,
  queryClient,
  queryKeys,
  scheduleQueryCacheSave,
} from "./query";
import {
  applyNoticeOps,
  coalesceRealtimeEvents,
  deltaOnReady,
  REALTIME_BATCH_MS,
  runRealtimeEvents,
  shouldFlushRealtimeEvent,
  type NoticeOp,
  type RealtimeEvent,
} from "./realtime-batch";
import { drainSmsCommands, drainSmsInbound, syncSmsOnOpen } from "./sms";
import { subscribeSmsReceived } from "./sms-native";
import { parseUserUpdated, type ProfileUser } from "./profile-name";
import { applyUserUpdated } from "./profile-name-cache";
import { bootstrapAll, syncDelta, updateChat } from "./sync";
import { noteServerMessagesForOutbox } from "./outbox-server-hook";
import {
  mergePairingSnapshot,
  normalizePairingSnapshot,
  pairingDeviceLabel,
  type PairingSnapshot,
  type ServerPairingPhase,
} from "./pairing";
import type {
  AccountStatus,
  BetaChat,
  BetaMessage,
  BridgeAccount,
  ChatRow,
  MessageReadNotice,
  PairingCode,
  PairingQr,
  Poll,
  SyncPhase,
} from "./types";
import { patchAccountCache, readAccounts, upsertAccountCache } from "./use-beta";
import {
  isStaleAccountUpdate,
  isStaleWhatsAppStatus,
  whatsappUiState,
} from "./whatsapp-status";
import {
  activeTypingUsers,
  applyTypingEvent,
  clearAllTyping as clearAllTypingState,
  clearChatTyping,
  EMPTY_TYPING_STATE,
  stopTyping,
  TYPING_TTL_MS,
  type TypingEntry,
  type TypingStateMap,
} from "./typing-state";

/** An in-app notification while the app is in the foreground. */
export interface MessageNotice {
  chatId: string;
  title: string;
  body: string;
  at: number;
}

interface RealtimeContextValue {
  connection: RealtimeStatus | "idle";
  phase: SyncPhase;
  readyCount: number;
  whatsapp: WhatsAppStatus | null;
  setWhatsapp: (status: WhatsAppStatus | null) => void;
  qr: PairingQr | null;
  clearQr: () => void;
  pairingCode: PairingCode | null;
  clearPairingCode: () => void;
  /** Device label reported by the server/bridge, never invented locally. */
  pairingDeviceLabel: string | null;
  /** Server pairing phase (`code_ready`, `qr`, `abandoned`, …). */
  pairingPhase: ServerPairingPhase | null;
  /** Phone number attached to the current pairing attempt, if any. */
  pairingPhoneNumber: string | null;
  /** Apply a pairing snapshot immediately (e.g. explicit refresh response). */
  applyPairing: (snapshot: PairingSnapshot) => void;
  /** Re-read the authoritative pairing state/code from REST. */
  syncPairing: () => Promise<void>;
  typing: TypingStateMap;
  /** Drop all local typing indicators for one chat (send, leave). */
  clearTyping: (chatId: string) => void;
  presence: Record<string, boolean>;
  notice: MessageNotice | null;
  dismissNotice: () => void;
  lastError: string | null;
  reconnect: () => void;
  syncNow: () => Promise<void>;
  setActiveChat: (chatId: string | null) => void;
  markSynced: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function useRealtime(): RealtimeContextValue {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error("useRealtime must be used inside RealtimeProvider");
  return value;
}

const NO_TYPERS: readonly TypingEntry[] = [];

/** Who is typing in a chat right now, oldest typer first. */
export function useTypingUsers(chatId: string): readonly TypingEntry[] {
  const { typing } = useRealtime();
  return useMemo(() => {
    const users = activeTypingUsers(typing, chatId, Date.now());
    return users.length > 0 ? users : NO_TYPERS;
  }, [typing, chatId]);
}

/** Backward-compatible boolean view of `useTypingUsers`. */
export function useTyping(chatId: string): boolean {
  return useTypingUsers(chatId).length > 0;
}

const SEEN_LIMIT = 1_000;

function typingTimerKey(chatId: string, userId: string): string {
  return `${chatId}\u0000${userId}`;
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const {
    status,
    sessionToken,
    serverUrl,
    lockFromServer,
    user,
    dataEpoch,
    adoptDisplayName,
  } =
    useAuth();
  const enabled = status === "unlocked" && Boolean(sessionToken) && Boolean(serverUrl);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const [connection, setConnection] = useState<RealtimeStatus | "idle">("idle");
  const [phase, setPhase] = useState<SyncPhase>("idle");
  const [readyCount, setReadyCount] = useState(0);
  const [whatsapp, setWhatsappState] = useState<WhatsAppStatus | null>(null);
  const whatsappRef = useRef<WhatsAppStatus | null>(null);
  const [qr, setQr] = useState<PairingQr | null>(null);
  const [pairingCode, setPairingCode] = useState<PairingCode | null>(null);
  const [deviceLabel, setDeviceLabel] = useState<string | null>(null);
  const [pairingPhase, setPairingPhase] = useState<ServerPairingPhase | null>(
    null,
  );
  const [pairingPhone, setPairingPhone] = useState<string | null>(null);
  const qrRef = useRef<PairingQr | null>(null);
  const pairingCodeRef = useRef<PairingCode | null>(null);
  const deviceLabelRef = useRef<string | null>(null);
  const pairingPhaseRef = useRef<ServerPairingPhase | null>(null);
  const pairingPhoneRef = useRef<string | null>(null);
  const pairingUpdatedAtRef = useRef<string | null>(null);
  const sessionTokenRef = useRef(sessionToken);
  sessionTokenRef.current = sessionToken;
  const setQrState = useCallback((next: PairingQr | null) => {
    qrRef.current = next;
    setQr(next);
  }, []);
  const setPairingCodeState = useCallback((next: PairingCode | null) => {
    pairingCodeRef.current = next;
    setPairingCode(next);
  }, []);
  const setDeviceLabelState = useCallback((next: string | null) => {
    deviceLabelRef.current = next;
    setDeviceLabel(next);
  }, []);
  const setPairingPhaseState = useCallback(
    (next: ServerPairingPhase | null) => {
      pairingPhaseRef.current = next;
      setPairingPhase(next);
    },
    [],
  );
  const setPairingPhoneState = useCallback((next: string | null) => {
    pairingPhoneRef.current = next;
    setPairingPhone(next);
  }, []);
  const [typing, setTyping] = useState<TypingStateMap>(EMPTY_TYPING_STATE);
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<MessageNotice | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const activeChatRef = useRef<string | null>(null);
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const seenRef = useRef<Set<string>>(new Set());
  const typingTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const clientRef = useRef<RealtimeClient | null>(null);
  const readyRef = useRef(0);
  const bootOkRef = useRef(false);
  /** The socket was ready before the bootstrap finished. */
  const deltaAfterBootRef = useRef(false);
  const backgroundAtRef = useRef(0);
  const syncInFlight = useRef(false);
  /** Coalesces a burst of `sync` hints (a bridge backlog) into one delta. */
  const syncHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyWhatsapp = useCallback(
    (next: WhatsAppStatus | null, force = false) => {
      if (!next) {
        whatsappRef.current = null;
        setWhatsappState(null);
        queryClient.setQueryData(queryKeys.whatsapp, null);
        return;
      }
      if (!force && isStaleWhatsAppStatus(whatsappRef.current, next)) return;
      if (whatsappRef.current === next) return;
      whatsappRef.current = next;
      setWhatsappState(next);
      queryClient.setQueryData(queryKeys.whatsapp, next);
      const label = pairingDeviceLabel(next);
      if (label && label !== deviceLabelRef.current) {
        deviceLabelRef.current = label;
        setDeviceLabel(label);
      }
    },
    [],
  );
  const setWhatsapp = useCallback(
    (next: WhatsAppStatus | null) => applyWhatsapp(next, false),
    [applyWhatsapp],
  );

  const clearQr = useCallback(() => setQrState(null), [setQrState]);
  const clearPairingCode = useCallback(
    () => setPairingCodeState(null),
    [setPairingCodeState],
  );

  const applyPairingSnapshot = useCallback(
    (incoming: PairingSnapshot) => {
      if (!enabledRef.current) return;
      const live = mergePairingSnapshot(
        {
          status: whatsappRef.current,
          pairingCode: pairingCodeRef.current,
          qr: qrRef.current,
          deviceLabel: deviceLabelRef.current,
          phoneNumber: pairingPhoneRef.current,
          phase: pairingPhaseRef.current,
          pairingUpdatedAt: pairingUpdatedAtRef.current,
        },
        incoming,
      );
      if (live.status && live.status !== whatsappRef.current) {
        // A synthesized pairing phase (failed/expired/linked/abandoned) may
        // tie the real status timestamp; merge already vetted it, so bypass
        // the sequence-based stale guard only for that verified snapshot.
        applyWhatsapp(live.status, incoming.statusSynthesized);
      }
      if (live.pairingCode !== pairingCodeRef.current) {
        setPairingCodeState(live.pairingCode);
      }
      if (live.qr !== qrRef.current) {
        setQrState(live.qr);
      }
      if (live.deviceLabel !== deviceLabelRef.current) {
        setDeviceLabelState(live.deviceLabel);
      }
      if (live.phoneNumber !== pairingPhoneRef.current) {
        setPairingPhoneState(live.phoneNumber);
      }
      if (live.phase !== pairingPhaseRef.current) {
        setPairingPhaseState(live.phase);
      }
      if (live.pairingUpdatedAt !== pairingUpdatedAtRef.current) {
        pairingUpdatedAtRef.current = live.pairingUpdatedAt;
      }
    },
    [
      applyWhatsapp,
      setDeviceLabelState,
      setPairingCodeState,
      setPairingPhaseState,
      setPairingPhoneState,
      setQrState,
    ],
  );

  const syncPairing = useCallback(async () => {
    if (!enabledRef.current) return;
    const tokenAtStart = sessionTokenRef.current;
    const current = () =>
      enabledRef.current && sessionTokenRef.current === tokenAtStart;
    try {
      const snapshot = await api.whatsappPairing();
      if (!current()) return;
      if (snapshot !== null) applyPairingSnapshot(snapshot);
      // Ask the server to replay the pairing state/code over the socket too.
      const replay = await api.subscribeWhatsAppPairing();
      if (!current()) return;
      if (replay !== null) applyPairingSnapshot(replay);
    } catch {
      // Older server/offline: status + WebSocket replay still work.
    }
  }, [applyPairingSnapshot]);
  const dismissNotice = useCallback(() => setNotice(null), []);
  const setActiveChat = useCallback((chatId: string | null) => {
    activeChatRef.current = chatId;
  }, []);
  const markSynced = useCallback(() => setPhase("live"), []);
  const reconnect = useCallback(() => setReconnectNonce((value) => value + 1), []);

  const runDelta = useCallback(async () => {
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    setPhase("syncing");
    try {
      await syncDelta();
      setPhase(clientRef.current?.isOpen() ? "live" : "offline");
    } catch {
      setPhase("offline");
      setLastError(translateCurrent("sync.deltaFailed"));
    } finally {
      syncInFlight.current = false;
    }
  }, []);

  const remember = useCallback((key: string): boolean => {
    const seen = seenRef.current;
    if (seen.has(key)) return true;
    seen.add(key);
    if (seen.size > SEEN_LIMIT) {
      const first = seen.values().next().value;
      if (first) seen.delete(first);
    }
    return false;
  }, []);

  const forgetTypingEntry = useCallback((chatId: string, userId: string) => {
    const key = typingTimerKey(chatId, userId);
    const timer = typingTimers.current.get(key);
    if (timer) {
      clearTimeout(timer);
      typingTimers.current.delete(key);
    }
    setTyping((current) => stopTyping(current, chatId, userId));
  }, []);

  const clearTyping = useCallback((chatId: string) => {
    const prefix = `${chatId}\u0000`;
    for (const key of [...typingTimers.current.keys()]) {
      if (!key.startsWith(prefix)) continue;
      const timer = typingTimers.current.get(key);
      if (timer) clearTimeout(timer);
      typingTimers.current.delete(key);
    }
    setTyping((current) => clearChatTyping(current, chatId));
  }, []);

  const clearAllTyping = useCallback(() => {
    for (const timer of typingTimers.current.values()) clearTimeout(timer);
    typingTimers.current.clear();
    setTyping((current) => clearAllTypingState(current));
  }, []);

  const handleEvent = useCallback(
    (type: string, data: unknown, notices: NoticeOp<MessageNotice>[]) => {
      switch (type) {
        case "ready": {
          // A fresh connection may mean the bridge just came online and
          // profile photos are available again.
          clearAvatarFailures();
          readyRef.current += 1;
          setReadyCount(readyRef.current);
          setConnection("open");
          setPhase((current) =>
            current === "syncing" ? current : bootOkRef.current ? "live" : "offline",
          );
          if (deltaOnReady(readyRef.current, bootOkRef.current) === "now") {
            void runDelta();
          } else {
            deltaAfterBootRef.current = true;
          }
          // The socket may have been away while texts arrived: catch the
          // gateway up (throttled, so ready + foreground collapse into one).
          void syncSmsOnOpen();
          // Recovery: a pairing code/QR may have been issued while the socket
          // was down, and REST is the source of truth across reloads.
          void syncPairing();
          return;
        }
        case "sync": {
          // The server took in a backlog (a bridge that had been offline) and
          // asks clients to catch up. Hints arrive per message, so collapse
          // the burst into one delta instead of a sync per event.
          if (syncHintTimer.current !== null) return;
          syncHintTimer.current = setTimeout(() => {
            syncHintTimer.current = null;
            void runDelta();
          }, 1200);
          return;
        }
        case "message.new": {
          const raw = (data as { message?: unknown } | null)?.message;
          const message = normalizeMessage(raw);
          if (!message?.id) return;
          // A delivered message settles that sender's indicator immediately
          // instead of leaving it to expire after the TTL.
          const senderId = message.sender_id?.trim();
          if (senderId) forgetTypingEntry(message.chat_id, senderId);
          else clearTyping(message.chat_id);
          noteServerMessagesForOutbox([message]);
          const key = `new:${message.id}`;
          if (seenRef.current.has(key)) return;
          invalidateChatMedia(message.chat_id);

          const cache = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(message.chat_id)),
          );
          const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
          if (cache) {
            if (remember(key)) return;
            queryClient.setQueryData(
              queryKeys.messages(message.chat_id),
              insertMessage(cache, message),
            );
          }

          if (rows) {
            const nextRows = applyMessageToChats(
              rows,
              message,
              activeChatRef.current,
            );
            if (nextRows !== rows) {
              queryClient.setQueryData(queryKeys.chats, nextRows);
            }
          }
          const chat = (rows ?? []).find(
            (row) => row.chat.id === message.chat_id,
          )?.chat;
          if (!cache) {
            // The event could not be applied to a loaded message log. Do not
            // remember it, otherwise a replay would be dropped forever; pull
            // the active page / delta so an open chat catches up.
            if (rows) void runDelta();
            void queryClient.invalidateQueries({
              queryKey: queryKeys.messages(message.chat_id),
              refetchType: "active",
            });
          }
          // No foreground notice unless the chat is known to allow it: an
          // unknown chat could be muted, and muted means no missed-message
          // leak. `mentions` mirrors the server's push gate (self mention,
          // @all or a direct chat).
          if (
            message.direction === "incoming" &&
            message.chat_id !== activeChatRef.current &&
            AppState.currentState === "active" &&
            chat
          ) {
            const account = accountForChat(chat, readAccounts());
            const displayName = account?.display_name?.trim() ?? "";
            const sourceLabel = account ? SOURCE_META[account.source].label : "";
            // Best-effort parity with the server's self-mention identity: the
            // username is added by notification-level; here we add the bridge
            // account's remote id/display name and the WhatsApp phone. The
            // server also resolves stored WhatsApp LID/PN/canonical aliases via
            // `whatsapp_identity_for`, but the public API does not expose that
            // alias map to the client, so a mention addressed solely to an
            // unknown own LID alias is still gated correctly for push on the
            // server and only missed by this foreground banner check.
            const identity: SelfMentionIdentity = {
              username: user?.username ?? null,
              ids: account?.remote_account_id
                ? [account.remote_account_id]
                : [],
              names: [
                ...(displayName &&
                displayName.toLowerCase() !== sourceLabel.toLowerCase()
                  ? [displayName]
                  : []),
                ...(chat.source === "local" && user?.display_name
                  ? [user.display_name]
                  : []),
              ],
            };
            const whatsapp = queryClient.getQueryData<WhatsAppStatus>(
              queryKeys.whatsapp,
            );
            if (whatsapp?.phone_number) {
              identity.ids = [...(identity.ids ?? []), whatsapp.phone_number];
            }
            if (shouldNotifyInApp(chat, message, identity)) {
              notices.push({
                kind: "set",
                notice: {
                  chatId: message.chat_id,
                  title: chat.title,
                  body: messageSnippet(message),
                  at: Date.now(),
                },
              });
            }
          }
          if (cache || rows) scheduleQueryCacheSave();
          return;
        }
        case "message.updated": {
          const message = normalizeMessage(
            (data as { message?: unknown } | null)?.message,
          );
          if (!message?.id) return;
          noteServerMessagesForOutbox([message]);
          const cache = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(message.chat_id)),
          );
          if (cache) {
            const currentPoll = cache.pages
              .flatMap((page) => page.messages)
              .find((item) => item.id === message.id)?.poll;
            const nextMessage =
              message.poll && currentPoll
                ? { ...message, poll: mergePollUpdate(currentPoll, message.poll) }
                : message;
            // `insertMessage` reconciles by server id, client_id, or the
            // pending outgoing placeholder, and keeps receipt status forward.
            queryClient.setQueryData(
              queryKeys.messages(nextMessage.chat_id),
              insertMessage(cache, nextMessage),
            );
            scheduleQueryCacheSave();
          }
          // Pin/unpin (and edits of a pinned message) carry fresh pin fields
          // and a summary snippet. Apply them to the chat cache immediately;
          // the server's `chat.updated` that follows reconciles the full row.
          if (message.pinned_at !== undefined) {
            const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
            if (rows) {
              let changed = false;
              const nextRows = rows.map((row) => {
                if (row.chat.id !== message.chat_id) return row;
                const nextPins = pinsAfterMessageUpdate(
                  row.chat.pinned_messages,
                  message,
                );
                if (nextPins === row.chat.pinned_messages) return row;
                changed = true;
                return {
                  ...row,
                  chat: {
                    ...row.chat,
                    pinned_messages: nextPins ? [...nextPins] : [],
                  },
                };
              });
              if (changed) {
                queryClient.setQueryData(queryKeys.chats, nextRows);
                scheduleQueryCacheSave();
              }
            }
            const cachedChat = queryClient.getQueryData<BetaChat>(
              queryKeys.chat(message.chat_id),
            );
            if (cachedChat) {
              const nextPins = pinsAfterMessageUpdate(
                cachedChat.pinned_messages,
                message,
              );
              if (nextPins !== cachedChat.pinned_messages) {
                queryClient.setQueryData(queryKeys.chat(message.chat_id), {
                  ...cachedChat,
                  pinned_messages: nextPins ? [...nextPins] : [],
                });
                scheduleQueryCacheSave();
              }
            }
          }
          return;
        }
        case "message.deleted": {
          const event = data as {
            message_id: string;
            chat_id: string;
            deleted_at: string;
            deleted_reason: string | null;
          } | null;
          if (!event?.message_id) return;
          invalidateChatMedia(event.chat_id);
          // A tombstone hidden for me is removed, not re-tombstoned: it must
          // not come back as "Message deleted" on the next render.
          const hidden = event.deleted_reason === "hidden_locally";
          const cache = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(event.chat_id)),
          );
          if (cache) {
            queryClient.setQueryData(
              queryKeys.messages(event.chat_id),
              hidden
                ? removeMessage(cache, event.message_id)
                : applyDeleted(cache, event),
            );
          }
          if (hidden) return;
          const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
          queryClient.setQueryData(
            queryKeys.chats,
            rows.map((row) =>
              row.chat.id === event.chat_id &&
              row.last_message?.id === event.message_id
                ? {
                    ...row,
                    chat: {
                      ...row.chat,
                      last_message_preview: translateCurrent("format.messageDeleted"),
                    },
                    last_message: row.last_message
                      ? {
                          ...row.last_message,
                          deleted: true,
                          text: null,
                          media: null,
                        }
                      : null,
                  }
                : row,
            ),
          );
          return;
        }
        case "chat.updated": {
          const chat = normalizeChat(
            (data as { chat?: unknown } | null)?.chat,
          );
          if (chat?.id) {
            updateChat(chat);
            // Clear a foreground notice only for a full mute; a mentions-only
            // chat still keeps an already visible mention notice.
            if (effectiveNotificationLevel(chat) === "none") {
              notices.push({ kind: "clear", chatId: chat.id });
            }
            scheduleQueryCacheSave();
          }
          return;
        }
        case "contact.updated": {
          const raw = (data as { contact?: unknown } | null)?.contact as
            | Partial<Contact>
            | undefined;
          if (!raw || typeof raw.id !== "string" || raw.id.trim() === "") return;
          const contact: Contact = {
            id: raw.id,
            name: typeof raw.name === "string" ? raw.name : null,
            nickname: typeof raw.nickname === "string" ? raw.nickname : null,
            phone_number:
              typeof raw.phone_number === "string" ? raw.phone_number : null,
            avatar_url:
              typeof raw.avatar_url === "string" ? raw.avatar_url : null,
            alias_ids: Array.isArray(raw.alias_ids)
              ? raw.alias_ids.filter(
                  (alias): alias is string =>
                    typeof alias === "string" && alias.trim() !== "",
                )
              : [],
          };
          const current = queryClient.getQueryData<Contact[]>(
            queryKeys.contacts,
          );
          queryClient.setQueryData(
            queryKeys.contacts,
            mergeContactList(current, [contact]),
          );
          scheduleQueryCacheSave();
          return;
        }
        case "chat.deleted": {
          const event = data as {
            chat_id?: string;
            canonical_chat_id?: string;
          } | null;
          const removedId = event?.chat_id;
          if (!removedId) return;
          clearTyping(removedId);
          const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
          queryClient.setQueryData(
            queryKeys.chats,
            rows.filter((row) => row.chat.id !== removedId),
          );
          queryClient.removeQueries({ queryKey: queryKeys.messages(removedId) });
          scheduleQueryCacheSave();
          if (pathnameRef.current?.endsWith(`/chat/${removedId}`)) {
            const canonical = event?.canonical_chat_id;
            if (canonical && canonical !== removedId) {
              // The chat was merged into a surviving one (LID alias): follow
              // the messages instead of dropping the reader in the inbox.
              openChat(router, canonical);
            } else {
              // The open conversation no longer exists; return to the inbox.
              router.replace("/(app)");
            }
          }
          return;
        }
        case "receipt": {
          const event = data as {
            chat_id: string;
            message_ids: string[];
            status: "sent" | "delivered" | "read" | "failed";
            reads?: MessageReadNotice[];
          } | null;
          if (!event?.chat_id || !Array.isArray(event.message_ids)) return;
          const cache = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(event.chat_id)),
          );
          if (cache) {
            const withStatus = applyReceipt(
              cache,
              event.message_ids,
              event.status,
            );
            queryClient.setQueryData(
              queryKeys.messages(event.chat_id),
              Array.isArray(event.reads) && event.reads.length > 0
                ? applyReceiptReaders(withStatus, event.reads)
                : withStatus,
            );
          }
          // The inbox tick comes from the row, so patch its preview with the
          // same forward-only rule instead of leaving it stale until a refetch.
          const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
          if (rows) {
            const patched = applyReceiptToChats(
              rows,
              event.chat_id,
              event.message_ids,
              event.status,
            );
            if (patched !== rows) {
              queryClient.setQueryData(queryKeys.chats, patched);
              scheduleQueryCacheSave();
            }
          }
          return;
        }
        case "typing": {
          const event = data as {
            chat_id?: string;
            user_id?: string;
            is_typing?: boolean;
          } | null;
          const chatId =
            typeof event?.chat_id === "string" ? event.chat_id.trim() : "";
          const userId =
            typeof event?.user_id === "string" ? event.user_id.trim() : "";
          if (!chatId || !userId) return;
          // Never show our own typing state (or an echo of our pending send)
          // as the peer typing.
          if (user?.id && userId === user.id) return;
          const key = typingTimerKey(chatId, userId);
          const existing = typingTimers.current.get(key);
          if (existing) clearTimeout(existing);

          if (!event?.is_typing) {
            typingTimers.current.delete(key);
            setTyping((current) =>
              applyTypingEvent(current, { ...event, chat_id: chatId, user_id: userId }, { now: Date.now() }),
            );
            return;
          }

          const now = Date.now();
          setTyping((current) =>
            applyTypingEvent(
              current,
              { ...event, chat_id: chatId, user_id: userId },
              { selfUserId: user?.id, now },
            ),
          );
          const timer = setTimeout(() => {
            typingTimers.current.delete(key);
            setTyping((current) => stopTyping(current, chatId, userId));
          }, TYPING_TTL_MS);
          typingTimers.current.set(key, timer);
          return;
        }
        case "chat.participants": {
          const event = data as {
            chat_id?: string;
            participants?: unknown;
          } | null;
          if (!event?.chat_id || !Array.isArray(event.participants)) return;
          queryClient.setQueryData(
            ["chat-participants", event.chat_id],
            event.participants,
          );
          return;
        }
        case "user.updated": {
          const event = parseUserUpdated(data);
          if (!event) return;
          adoptDisplayName(event.user_id, event.display_name);
          applyUserUpdated(event, user?.id ?? null);
          scheduleQueryCacheSave();
          return;
        }
        case "presence": {
          const event = data as {
            chat_id: string;
            status: "online" | "offline";
          } | null;
          if (!event?.chat_id) return;
          setPresence((current) => ({
            ...current,
            [event.chat_id]: event.status === "online",
          }));
          return;
        }
        case "whatsapp.qr": {
          const event = data as PairingQr | null;
          if (!event?.qr) return;
          if (remember(`qr:${event.qr}:${event.expires_at}`)) return;
          setQrState({ qr: event.qr, expires_at: event.expires_at });
          return;
        }
        case "whatsapp.pairing_code": {
          const event = data as PairingCode | null;
          if (!event?.code) return;
          setPairingCodeState(event);
          const label = pairingDeviceLabel(event);
          if (label && label !== deviceLabelRef.current) {
            setDeviceLabelState(label);
          }
          return;
        }
        case "whatsapp.pairing":
        case "whatsapp.pairing_state": {
          const snapshot = normalizePairingSnapshot(data);
          if (
            snapshot.status ||
            snapshot.pairingCodePresent ||
            snapshot.qrPresent ||
            snapshot.deviceLabelPresent
          ) {
            applyPairingSnapshot(snapshot);
          }
          return;
        }
        case "whatsapp.status": {
          const next = data as WhatsAppStatus | null;
          if (!next) return;
          if (isStaleWhatsAppStatus(whatsappRef.current, next)) return;
          setWhatsapp(next);
          const ui = whatsappUiState(next);
          if (ui === "connected" || ui === "disconnected" || ui === "error") {
            setQrState(null);
            setPairingCodeState(null);
          }
          if (ui === "connected" && !deviceLabelRef.current) {
            // The link landed; refresh once for the device label the server
            // knows about (never invent one locally).
            void syncPairing();
          }
          return;
        }
        case "account.updated": {
          const raw =
            (data as { account?: unknown } | null)?.account ??
            (data as { data?: unknown } | null)?.data ??
            data;
          const account = normalizeAccount(raw);
          if (account) {
            const current = readAccounts().find((entry) => entry.id === account.id);
            if (isStaleAccountUpdate(current, account)) return;
            upsertAccountCache(account);
            // Account/source updates can turn a source connection live, so
            // let previously failed avatars retry.
            clearAvatarFailures();
            scheduleQueryCacheSave();
          }
          return;
        }
        case "scheduled.updated": {
          const event = data as {
            id?: string;
            status?: ScheduledMessage["status"];
            send_at?: string;
            last_error?: string | null;
            message_id?: string | null;
          } | null;
          if (!event?.id) return;
          const current = queryClient.getQueryData<ScheduledMessage[]>(
            queryKeys.scheduled,
          );
          if (current) {
            queryClient.setQueryData(
              queryKeys.scheduled,
              current.map((item) =>
                item.id === event.id
                  ? {
                      ...item,
                      ...(event.status ? { status: event.status } : {}),
                      ...(event.send_at ? { send_at: event.send_at } : {}),
                      ...(event.last_error !== undefined
                        ? { last_error: event.last_error }
                        : {}),
                      ...(event.message_id
                        ? { message_id: event.message_id }
                        : {}),
                    }
                  : item,
              ),
            );
          }
          return;
        }
        case "reminder.due": {
          const event = data as {
            id?: string;
            message_id?: string;
            chat_id?: string;
            due_at?: string;
          } | null;
          if (!event?.chat_id) return;
          const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
          const chat = rows.find((row) => row.chat.id === event.chat_id)?.chat;
          notices.push({
            kind: "set",
            notice: {
              chatId: event.chat_id,
              title: chat?.title ?? translateCurrent("notices.reminderTitle"),
              body: translateCurrent("notices.reminderBody"),
              at: Date.now(),
            },
          });
          return;
        }
        case "connection": {
          const event = data as {
            account_id?: string;
            id?: string;
            status?: AccountStatus;
            last_error?: string | null;
            updated_at?: string;
            updatedAt?: string;
            sequence?: number;
            seq?: number;
            revision?: number;
          } | null;
          const id = event?.account_id ?? event?.id;
          if (!id) return;
          const current = readAccounts().find((entry) => entry.id === id);
          const eventUpdatedAt =
            typeof event?.updated_at === "string"
              ? event.updated_at
              : typeof event?.updatedAt === "string"
                ? event.updatedAt
                : null;
          const incoming = {
            status: event?.status ?? current?.status,
            last_error:
              event?.last_error !== undefined
                ? event.last_error
                : current?.last_error,
            ...(eventUpdatedAt ? { updated_at: eventUpdatedAt } : {}),
            ...(event?.sequence !== undefined ? { sequence: event.sequence } : {}),
            ...(event?.seq !== undefined ? { seq: event.seq } : {}),
            ...(event?.revision !== undefined ? { revision: event.revision } : {}),
          };
          if (current && isStaleAccountUpdate(current, incoming)) return;
          patchAccountCache(id, {
            ...(event?.status ? { status: event.status } : {}),
            last_error: event?.last_error ?? null,
            ...(eventUpdatedAt ? { updated_at: eventUpdatedAt } : {}),
          });
          scheduleQueryCacheSave();
          return;
        }
        case "poll.updated": {
          const event = data as {
            message?: unknown;
            message_id?: string;
            chat_id?: string;
            poll?: unknown;
          } | null;

          const incoming = event?.message
            ? normalizeMessage(event.message)
            : null;
          if (incoming?.id) {
            const cache = readMessagePages(
              queryClient.getQueryData(queryKeys.messages(incoming.chat_id)),
            );
            let mergedIncoming = incoming;
            if (cache && incoming.poll) {
              const currentPoll = cache.pages
                .flatMap((page) => page.messages)
                .find((item) => item.id === incoming.id)?.poll;
              if (currentPoll) {
                mergedIncoming = {
                  ...incoming,
                  poll: mergePollUpdate(currentPoll, incoming.poll),
                };
              }
            }
            if (cache) {
              const exists = cache.pages.some((page) =>
                page.messages.some((item) => item.id === mergedIncoming.id),
              );
              queryClient.setQueryData(
                queryKeys.messages(mergedIncoming.chat_id),
                exists
                  ? patchMessage(cache, mergedIncoming.id, mergedIncoming)
                  : insertMessage(cache, mergedIncoming),
              );
            }
            const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
            queryClient.setQueryData(
              queryKeys.chats,
              rows.map((row) =>
                row.last_message?.id === mergedIncoming.id
                  ? {
                      ...row,
                      chat: { ...row.chat, last_message_preview: messageSnippet(mergedIncoming) },
                      last_message: mergedIncoming,
                    }
                  : row,
              ),
            );
            scheduleQueryCacheSave();
            return;
          }

          const poll = normalizePoll(event?.poll);
          const messageId = event?.message_id;
          const chatId = event?.chat_id;
          if (!poll || !messageId || !chatId) return;
          const cache = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          let mergedPoll = poll;
          if (cache) {
            // The network's update is anonymous but carries every option's
            // total. Merge it so the local ballot (and "your vote") survives
            // while a friend's vote still lands on all the bars.
            const current = cache.pages
              .flatMap((page) => page.messages)
              .find((item) => item.id === messageId)?.poll;
            mergedPoll = current ? mergePollUpdate(current, poll) : poll;
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              patchMessage(cache, messageId, { poll: mergedPoll }),
            );
          }
          const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
          queryClient.setQueryData(
            queryKeys.chats,
            rows.map((row) =>
              row.last_message?.id === messageId
                ? {
                    ...row,
                    chat: {
                      ...row.chat,
                      last_message_preview: `Poll: ${mergedPoll.question}`,
                    },
                    last_message: { ...row.last_message, poll: mergedPoll },
                  }
                : row,
            ),
          );
          scheduleQueryCacheSave();
          return;
        }
        case "qr": {
          const event = data as {
            qr?: string;
            expires_at?: string;
            source?: string;
            account_id?: string;
          } | null;
          if (event?.source && event.source !== "whatsapp") return;
          if (!event?.qr) return;
          if (remember(`qr:${event.qr}:${event.expires_at ?? ""}`)) return;
          setQrState({
            qr: event.qr,
            expires_at:
              event.expires_at ??
              new Date(Date.now() + 160_000).toISOString(),
          });
          return;
        }
        case "sms.command": {
          // The server queued a text for this phone: send it through the SIM.
          void drainSmsCommands();
          return;
        }
        case "vault.locked": {
          clearAllTyping();
          lockFromServer();
          return;
        }
        case "error": {
          const event = data as { message?: string } | null;
          if (event?.message) setLastError(event.message);
          return;
        }
        default:
          return;
      }
    },
    [
      adoptDisplayName,
      applyPairingSnapshot,
      clearAllTyping,
      clearTyping,
      forgetTypingEntry,
      lockFromServer,
      remember,
      runDelta,
      setPairingCodeState,
      setDeviceLabelState,
      setQrState,
      setWhatsapp,
      syncPairing,
      user,
    ],
  );

  /* -------------------------------------------------------- event batching */

  const handleEventRef = useRef(handleEvent);
  handleEventRef.current = handleEvent;
  const eventQueue = useRef<RealtimeEvent[]>([]);
  const eventTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushEvents = useCallback(() => {
    if (eventTimer.current !== null) {
      clearTimeout(eventTimer.current);
      eventTimer.current = null;
    }
    if (eventQueue.current.length === 0) return;
    const batch = coalesceRealtimeEvents(eventQueue.current);
    eventQueue.current = [];
    const notices: NoticeOp<MessageNotice>[] = [];
    runRealtimeEvents(
      batch,
      (event) => handleEventRef.current(event.type, event.data, notices),
      (error, event) => {
        console.warn("realtime handler failed", event.type, error);
      },
    );
    if (notices.length > 0) {
      setNotice((current) => applyNoticeOps(current, notices));
    }
  }, []);

  const discardEvents = useCallback(() => {
    eventQueue.current = [];
    if (eventTimer.current !== null) {
      clearTimeout(eventTimer.current);
      eventTimer.current = null;
    }
  }, []);

  const enqueueEvent = useCallback(
    (type: string, data: unknown) => {
      eventQueue.current.push({ type, data });
      if (shouldFlushRealtimeEvent(type, eventQueue.current.length)) {
        flushEvents();
        return;
      }
      if (eventTimer.current === null) {
        eventTimer.current = setTimeout(() => {
          eventTimer.current = null;
          flushEvents();
        }, REALTIME_BATCH_MS);
      }
    },
    [flushEvents],
  );

  /* ------------------------------------------------------------ bootstrap */

  useEffect(() => {
    if (!enabled) {
      setConnection("idle");
      setPhase("idle");
      readyRef.current = 0;
      clearAllTyping();
      return;
    }

    let cancelled = false;
    bootOkRef.current = false;
    deltaAfterBootRef.current = false;
    setPhase("syncing");
    void (async () => {
      try {
        const payload = await bootstrapAll();
        if (cancelled) return;
        bootOkRef.current = true;
        if (payload?.whatsapp) setWhatsapp(payload.whatsapp);
        // The name may have changed elsewhere while this phone was away.
        const profile: ProfileUser | undefined = payload?.user;
        if (profile?.display_name !== undefined) {
          adoptDisplayName(profile.id, profile.display_name);
        }
        setPhase("live");
        if (deltaAfterBootRef.current) {
          deltaAfterBootRef.current = false;
          void runDelta();
        }
      } catch {
        if (cancelled) return;
        bootOkRef.current = false;
        setPhase("offline");
        setLastError(translateCurrent("sync.firstFailed"));
      }
    })();

    return () => {
      cancelled = true;
    };
    // `dataEpoch`: a restore replaced the account's data, load it all again.
  }, [
    adoptDisplayName,
    clearAllTyping,
    dataEpoch,
    enabled,
    runDelta,
    serverUrl,
    sessionToken,
    setWhatsapp,
  ]);

  /* ---------------------------------------------------------- socket life */

  useEffect(() => {
    if (!enabled || !serverUrl || !sessionToken) return;

    const client = new RealtimeClient({
      baseUrl: serverUrl,
      getToken: () => sessionToken,
      onEvent: (event) => enqueueEvent(event.type, event.data),
      onStatus: (next) => {
        setConnection(next);
        if (next === "open") {
          setPhase((current) => (current === "syncing" ? current : "live"));
        } else if (next === "connecting") {
          setPhase((current) => (current === "syncing" ? current : "offline"));
        } else {
          setPhase((current) => (current === "syncing" ? current : "offline"));
        }
      },
    });
    clientRef.current = client;
    client.connect();

    return () => {
      // Keep events already received across a reconnect; only drop them when
      // the vault/session is leaving the unlocked state.
      if (enabledRef.current) flushEvents();
      else discardEvents();
      client.close();
      if (clientRef.current === client) clientRef.current = null;
      setConnection("idle");
    };
  }, [
    enabled,
    serverUrl,
    sessionToken,
    enqueueEvent,
    flushEvents,
    discardEvents,
    reconnectNonce,
  ]);

  useEffect(() => {
    return () => {
      for (const timer of typingTimers.current.values()) clearTimeout(timer);
      typingTimers.current.clear();
      if (syncHintTimer.current !== null) {
        clearTimeout(syncHintTimer.current);
        syncHintTimer.current = null;
      }
    };
  }, []);

  /* ------------------------------------------------------------- app state */

  useEffect(() => {
    if (!enabled) return;
    // A text that arrived while the app was open: upload it, then pull it into
    // the caches with one delta instead of waiting for the next foreground.
    return subscribeSmsReceived(() => {
      void drainSmsInbound().then((uploaded) => {
        if (uploaded > 0) void runDelta();
      });
    });
  }, [enabled, runDelta]);

  useEffect(() => {
    if (!enabled) return;

    const onChange = (next: AppStateStatus) => {
      if (next === "background" || next === "inactive") {
        backgroundAtRef.current = Date.now();
        return;
      }
      if (next !== "active") return;
      if (backgroundAtRef.current === 0) return;

      const away = Date.now() - backgroundAtRef.current;
      backgroundAtRef.current = 0;
      if (away > 30_000) {
        // The OS may have suspended the socket without firing close.
        if (clientRef.current?.isOpen()) {
          void runDelta();
        } else {
          setReconnectNonce((value) => value + 1);
        }
      }
      // Recovery after background: the pairing code/QR may have changed while
      // suspended; fetch the authoritative state and keep the WS subscribed.
      void syncPairing();
      void syncSmsOnOpen();
    };

    const subscription = AppState.addEventListener("change", onChange);
    return () => subscription.remove();
  }, [enabled, runDelta, syncPairing]);

  useEffect(() => {
    if (!enabled) {
      setQrState(null);
      setPairingCodeState(null);
      setDeviceLabelState(null);
      setPairingPhaseState(null);
      setPairingPhoneState(null);
      pairingUpdatedAtRef.current = null;
    }
  }, [
    enabled,
    setDeviceLabelState,
    setPairingCodeState,
    setPairingPhaseState,
    setPairingPhoneState,
    setQrState,
  ]);

  // Per-user isolation: a different session never inherits the previous
  // account's pairing code, QR, phase or device label.
  useEffect(() => {
    setQrState(null);
    setPairingCodeState(null);
    setDeviceLabelState(null);
    setPairingPhaseState(null);
    setPairingPhoneState(null);
    pairingUpdatedAtRef.current = null;
  }, [
    dataEpoch,
    sessionToken,
    user?.id,
    setDeviceLabelState,
    setPairingCodeState,
    setPairingPhaseState,
    setPairingPhoneState,
    setQrState,
  ]);

  useEffect(() => {
    if (!enabled) return;
    void syncPairing();
  }, [dataEpoch, enabled, sessionToken, user?.id, syncPairing]);

  /* ------------------------------------------------------------ query sync */

  useEffect(() => {
    if (!enabled) return;
    const cached = queryClient.getQueryData<WhatsAppStatus>(queryKeys.whatsapp);
    if (cached) setWhatsapp(cached);

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const key = event.query.queryKey;
      if (key[0] === "whatsapp" && event.query.state.data) {
        const incoming = event.query.state.data as WhatsAppStatus;
        if (incoming === whatsappRef.current) return;
        if (isStaleWhatsAppStatus(whatsappRef.current, incoming)) {
          if (whatsappRef.current) {
            queryClient.setQueryData(queryKeys.whatsapp, whatsappRef.current);
          }
          return;
        }
        whatsappRef.current = incoming;
        setWhatsappState(incoming);
        const label = pairingDeviceLabel(incoming);
        if (label && label !== deviceLabelRef.current) {
          setDeviceLabelState(label);
        }
      }
    });
    return unsubscribe;
  }, [enabled, setDeviceLabelState, setWhatsapp]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      connection,
      phase,
      readyCount,
      whatsapp,
      setWhatsapp,
      qr,
      clearQr,
      pairingCode,
      clearPairingCode,
      pairingDeviceLabel: deviceLabel,
      pairingPhase,
      pairingPhoneNumber: pairingPhone,
      applyPairing: applyPairingSnapshot,
      syncPairing,
      typing,
      clearTyping,
      presence,
      notice,
      dismissNotice,
      lastError,
      reconnect,
      syncNow: runDelta,
      setActiveChat,
      markSynced,
    }),
    [
      applyPairingSnapshot,
      clearQr,
      clearPairingCode,
      clearTyping,
      deviceLabel,
      dismissNotice,
      runDelta,
      connection,
      lastError,
      markSynced,
      notice,
      phase,
      presence,
      pairingCode,
      pairingPhone,
      pairingPhase,
      qr,
      readyCount,
      reconnect,
      setActiveChat,
      setWhatsapp,
      syncPairing,
      typing,
      whatsapp,
    ],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

/** Used by the connect screen when it opens; one request, not a poll. */
export async function readWhatsAppStatusOnce(): Promise<WhatsAppStatus> {
  const status = await api.whatsappStatus();
  queryClient.setQueryData(queryKeys.whatsapp, status);
  return status;
}

export function replaceCachedMessage(message: BetaMessage): void {
  const cache = readMessagePages(
    queryClient.getQueryData(queryKeys.messages(message.chat_id)),
  );
  if (!cache) return;
  queryClient.setQueryData(
    queryKeys.messages(message.chat_id),
    insertMessage(cache, message),
  );
}

export function removeCachedMessage(chatId: string, messageId: string): void {
  const cache = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
  if (!cache) return;
  queryClient.setQueryData(queryKeys.messages(chatId), removeMessage(cache, messageId));
}
