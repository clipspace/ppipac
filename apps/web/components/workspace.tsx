"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  Chat,
  MediaRef,
  Message,
  NotificationLevel,
} from "@ppipac/contracts";

import { ChatList } from "@/components/chat-list";
import { CommandPalette } from "@/components/command-palette";
import { ComposerSendInput } from "@/components/composer";
import { useConnections } from "@/components/connections-provider";
import { ControlRoom, useControlRoom } from "@/components/control-room";
import { Conversation } from "@/components/conversation";
import { DetailsDrawer } from "@/components/details-drawer";
import { OfflineBanner } from "@/components/offline-banner";
import { ScheduledPanel } from "@/components/scheduled-panel";
import { ShellDock } from "@/components/shell-dock";
import { ThreadPanel } from "@/components/thread-panel";
import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import {
  chatSourceId,
  messageThreadId,
  type BetaChat,
  type BetaMessage,
  type BetaMessageCreate,
  type ChatActionPatch,
  type Poll,
  type PollCreateRequest,
} from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { mediaKindForFile } from "@/lib/media";
import {
  applyDeleted,
  applyReceipt,
  isOptimisticId,
  markOptimisticFailed,
  markOptimisticPending,
  cacheChats,
  cacheMessages,
  emptyChatCache,
  isHeadStale,
  loadChatCache,
  mergeCachedChats,
  mergeCachedMessages,
  mergeOlderMessages,
  mergeServerMessages,
  replaceOptimistic,
  saveChatCache,
  sortMessages,
  staleHeadDedupeKey,
  upsertMessage,
  withoutDeletedChats,
  type ChatCacheSnapshot,
} from "@/lib/message-store";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  chatNotificationPatch,
  notificationLevelLabelKey,
  resolveNotificationLevelResponse,
  shouldNotifyInApp,
  withNotificationLevel,
} from "@/lib/notification-level";
import { rollbackNotificationLevel } from "@/lib/notification-level-request";
import { shouldShowInAppNotification } from "@/lib/preferences";
import {
  captionRetryTarget,
  findMediaForCaption,
  isLinkedCaptionMessage,
  isReservedClientId,
} from "@/lib/media-group";
import {
  acceptedServerRow,
  attachOptimisticMedia,
  fallbackOutboxPrivateReply,
  classifySendFailure,
  clearOutboxBackoff,
  confirmedOutboxIds,
  createOutboxEntry,
  decideServerSendResponse,
  dropRemovedRows,
  findOutboxEntry,
  finishOutboxFlush,
  markOptimisticPaused,
  markOptimisticQueued,
  markOutboxFailed,
  markOutboxPaused,
  markOutboxRetry,
  markOutboxSending,
  mergeOutboxMessages,
  nextOutboxEntry,
  nextOutboxRetryAt,
  isConnectionFailure,
  outboxCounts,
  outboxFailureDisposition,
  queuedMetadata,
  openOutboxEntries,
  recoverSendingEntries,
  reflectOutboxEntry,
  rekeyOutboxEntry,
  removeOutboxEntry,
  requeueServerFailedOutbox,
  requestOutboxFlush,
  resumePausedOutboxEntries,
  retryOutboxEntry,
  sendErrorMetadata,
  sendFailureCode,
  serverMessageRemoteId,
  isServerMessageConfirmed,
  isUncertainServerPending,
  OUTBOX_STALLED_MS,
  stalledOutboxCount,
  upsertOutboxEntry,
  waitingOutboxCount,
  type OutboxEntry,
  type OutboxFlushGate,
  type OutboxPendingFile,
} from "@/lib/outbox";
import {
  commitOutboxEntries,
  deleteOutboxMedia,
  isOutboxStorageKey,
  loadOutboxEntries,
  loadOutboxMedia,
  pruneOutboxMedia,
  saveOutboxMedia,
  syncOutboxEntries,
  type OutboxStorageOptions,
} from "@/lib/outbox-store";
import {
  buildCaptionRetryBody,
  buildRetryBody,
  canRetryMessage,
} from "@/lib/send-resilience";
import {
  playNotificationSound,
  shouldPlayNotificationSound,
} from "@/lib/notification-sound";
import { usePreferences } from "@/lib/use-preferences";
import { mentionNames, renameSender } from "@/lib/display-name";
import { chatCacheLock, outboxLock } from "@/lib/outbox-lock";
import {
  claimOutbox,
  discardOutboxEntries,
  outboxUploads,
  ownsOutbox,
  uploadOutboxFile,
  uploadRetryNotice,
  waitForBlob,
} from "@/lib/outbox-upload";
import { formatRelativeTime, messageSnippet } from "@/lib/format";
import { mergePollUpdate, normalizePoll } from "@/lib/polls";
import { rememberReturnTo } from "@/lib/storage";
import { formatDueTime } from "@/lib/scheduling";
import { replyPreviewFromMessage } from "@/lib/reply-quote";
import {
  composePrivateReplyFallbackText,
  isPrivateReplyUnsupportedError,
  privateReplyDraftFromMessage,
  privateReplyJumpTarget,
  privateReplyPreviewFromDraft,
  privateReplySnippetDisplay,
  privateReplySnapshotForMessage,
  privateReplySnapshotFromDraft,
  type PrivateReplyDraft,
  type PrivateReplySnapshot,
} from "@/lib/private-reply";
import {
  TYPING_TTL_MS,
  applyTypingEvent,
  pruneTyping,
  typingUsersList,
  type TypingState,
} from "@/lib/typing";
import type { RealtimeEvent } from "@/lib/ws";

interface WorkspaceProps {
  chatId: string | null;
  /** `?message=` target from a search result. */
  messageId?: string | null;
}

/** Upper bound for `/sync` cursor pagination so a broken cursor cannot loop. */
const MAX_SYNC_PAGES = 50;

function describeError(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  return "Something went wrong.";
}

/** Rethrow an ApiError untouched so poll/message UI can map status/code. */
function actionError(error: unknown): Error {
  if (isApiError(error)) return error;
  return new Error("Something went wrong.");
}

function friendlyActionError(error: unknown): Error {
  if (isApiError(error)) return new Error(error.displayMessage);
  return new Error("Something went wrong.");
}

function stored(message: BetaMessage): Message {
  return message as Message;
}

function privateReplyFallbackFromSnapshot(
  snapshot: PrivateReplySnapshot | null,
  body: string | null | undefined,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  const sender =
    snapshot?.source_sender_name?.trim() || t("privateReply.unknownSender");
  const group = snapshot?.source_chat_title?.trim() || "";
  const prefix = group
    ? t("privateReply.fallbackPrefix", { sender, group })
    : `${t("composer.replyTo", { target: sender })}:`;
  const display = snapshot
    ? privateReplySnippetDisplay({
        deleted: snapshot.source_deleted,
        viewOnce: snapshot.source_view_once,
        text: snapshot.source_text_snapshot,
        kind: snapshot.source_kind,
        mediaKind: snapshot.source_media_kind,
      })
    : null;
  const snippet = display
    ? "key" in display
      ? t(display.key, display.params)
      : display.text
    : t("reply.message");
  return composePrivateReplyFallbackText({ prefix, snippet }, body);
}

function resolveTypingName(
  chat: Chat | undefined,
  messages: readonly Message[],
  userId: string,
): string | null {
  if (!chat) return null;
  if (chat.kind === "direct") return chat.title.trim() || null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.sender_id !== userId) continue;
    const metadata = message.raw_metadata?.sender_name;
    if (typeof metadata === "string" && metadata.trim()) return metadata.trim();
    if (message.sender_name?.trim()) return message.sender_name.trim();
  }
  return null;
}

function privateReplyErrorKey(
  error: unknown,
): "chat.replyPrivatelyUnsupported" | "chat.replyPrivatelyUnavailable" | "chat.replyPrivatelyFailed" {
  if (isApiError(error)) {
    if (error.code === "unsupported_capability" || error.status === 409) {
      return "chat.replyPrivatelyUnsupported";
    }
    if (
      error.code === "cannot_open_direct" ||
      error.status === 400 ||
      error.status === 404
    ) {
      return "chat.replyPrivatelyUnavailable";
    }
  }
  return "chat.replyPrivatelyFailed";
}

/** The vault key provider owned by the auth layer exposes the unlocked DEK
 * under a few possible names while the rest of the shell catches up. We only
 * read it; encrypted caches stay unreadable when no key is available.
 */
function resolveCacheKey(auth: unknown): Uint8Array | null {
  if (!auth || typeof auth !== "object") return null;
  const record = auth as Record<string, unknown>;
  for (const field of ["dek", "cacheKey", "vaultKey"] as const) {
    const value = record[field];
    if (value instanceof Uint8Array && value.length > 0) return value;
  }
  for (const field of ["getDek", "getCacheKey", "dekBytes"] as const) {
    const fn = record[field];
    if (typeof fn !== "function") continue;
    try {
      const value = (fn as () => unknown)();
      if (value instanceof Uint8Array && value.length > 0) return value;
    } catch {
      // A locked vault throws; treat it as no key.
    }
  }
  return null;
}

export function Workspace({ chatId, messageId = null }: WorkspaceProps) {
  return (
    <ControlRoom>
      <WorkspaceBody chatId={chatId} messageId={messageId} />
    </ControlRoom>
  );
}

function WorkspaceBody({ chatId, messageId = null }: WorkspaceProps) {
  const auth = useAuth();
  const { user, locked, lock, status: authStatus } = auth;
  const { subscribe, readyCount, bridgeStatus, connection } = useRealtime();
  const { accountForChat, capabilitiesForChat } = useConnections();
  const { pushToast } = useToast();
  const { setOutboxStatus, registerOutboxFlush } = useControlRoom();
  const router = useRouter();
  const { t } = useI18n();
  const preferences = usePreferences();

  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(true);
  const [chatsError, setChatsError] = useState<Error | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [online, setOnline] = useState(
    () => (typeof navigator === "undefined" ? true : navigator.onLine),
  );
  const [lastContactAt, setLastContactAt] = useState<number | null>(null);
  const [bannerChecking, setBannerChecking] = useState(false);
  const [cacheKeyVersion, setCacheKeyVersion] = useState(0);

  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesChatId, setMessagesChatId] = useState<string | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<Error | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [typingState, setTypingState] = useState<TypingState>({});
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
  const jumpAttemptRef = useRef<string | null>(null);
  const [pendingPrivateReply, setPendingPrivateReply] = useState<{
    chatId: string;
    draft: PrivateReplyDraft;
  } | null>(null);
  const previousChatIdRef = useRef<string | null>(chatId);

  const [threadParent, setThreadParent] = useState<Message | null>(null);
  const [threadMessages, setThreadMessages] = useState<Message[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<Error | null>(null);

  const [outboxEntries, setOutboxEntries] = useState<OutboxEntry[]>([]);
  const [outboxFlushing, setOutboxFlushing] = useState(false);
  const outboxRef = useRef<OutboxEntry[]>([]);
  const ownerRef = useRef({});
  // Before every effect that touches the queue.
  useEffect(() => {
    if (user?.id) claimOutbox(ownerRef.current);
  }, [user?.id]);
  const uploadProgress = useSyncExternalStore(
    outboxUploads.subscribe,
    outboxUploads.progress,
    outboxUploads.progress,
  );
  const outboxFlushGateRef = useRef<OutboxFlushGate>({
    flushing: false,
    resumePending: false,
  });
  const outboxUserIdRef = useRef<string | null>(null);
  const outboxHydratedForRef = useRef<string | null>(null);
  const outboxTimerRef = useRef<number | null>(null);
  const flushOutboxRef = useRef<
    ((options?: {
      resumePaused?: boolean;
      ignoreBackoff?: boolean;
    }) => Promise<void>) | null
  >(null);
  const userRef = useRef(user);
  userRef.current = user;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;
  const tRef = useRef(t);
  tRef.current = t;
  const muteRequestsRef = useRef(
    new Map<
      string,
      { token: number; original: Chat; optimistic: Chat }
    >(),
  );
  const muteTokenRef = useRef(0);
  const syncSinceRef = useRef<string | null>(null);
  const typingTimersRef = useRef<Map<string, number>>(new Map());
  const clearIncomingTyping = useCallback(() => {
    for (const timer of typingTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    typingTimersRef.current.clear();
    setTypingState((current) =>
      Object.keys(current).length === 0 ? current : {},
    );
  }, []);
  const lastTypingSentRef = useRef(0);
  const previousReadyRef = useRef(0);
  const activeChatIdRef = useRef<string | null>(chatId);
  activeChatIdRef.current = chatId;
  useEffect(() => {
    const previous = previousChatIdRef.current;
    previousChatIdRef.current = chatId;
    setPendingPrivateReply((current) => {
      if (!current) return current;
      if (current.chatId === chatId) return current;
      if (previous === current.chatId) return null;
      return current;
    });
  }, [chatId]);
  const chatsRef = useRef<Chat[]>(chats);
  chatsRef.current = chats;
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  const threadMessagesRef = useRef<Message[]>(threadMessages);
  threadMessagesRef.current = threadMessages;
  const threadParentRef = useRef<Message | null>(threadParent);
  threadParentRef.current = threadParent;
  const absorbServerMessagesRef = useRef<
    ((incoming: readonly Message[]) => Message[]) | null
  >(null);
  const authRef = useRef(auth);
  authRef.current = auth;
  const cacheKeyRef = useRef<Uint8Array | null>(null);
  const cacheSnapshotRef = useRef<ChatCacheSnapshot | null>(null);
  const cacheUserIdRef = useRef<string | null>(null);
  const cacheWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const serverChatsLoadedRef = useRef(false);
  const staleHeadRef = useRef<string | null>(null);
  const staleHeadPendingRef = useRef<{ chatId: string; key: string } | null>(
    null,
  );
  const headFetchTokenRef = useRef(0);
  const activeHeadFetchRef = useRef<{ chatId: string; token: number } | null>(
    null,
  );

  const outboxStorageOptions = useCallback((): OutboxStorageOptions | undefined => {
    const currentUser = userRef.current;
    if (!currentUser) return undefined;
    if (currentUser.storage_mode === "encrypted") {
      return {
        mode: "encrypted",
        key: resolveCacheKey(authRef.current),
      };
    }
    return { mode: "plain", key: null };
  }, []);

  const queueCacheWrite = useCallback(
    (uid: string, task: () => Promise<void>) => {
      cacheWriteChainRef.current = cacheWriteChainRef.current
        .then(() => chatCacheLock.run(uid, task))
        .catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    const update = () =>
      setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Boot the cache once the workspace is unlocked. Encrypted accounts need
  // the vault DEK; without it nothing is read or written in plaintext.
  useEffect(() => {
    if (!user?.id || locked || authStatus !== "unlocked") return;
    const encrypted = user.storage_mode === "encrypted";
    const key = resolveCacheKey(authRef.current);
    if (encrypted && !key) {
      cacheUserIdRef.current = null;
      cacheKeyRef.current = null;
      cacheSnapshotRef.current = null;
      return;
    }
    if (cacheUserIdRef.current === user.id && cacheKeyRef.current === key) {
      return;
    }
    if (cacheUserIdRef.current !== user.id) {
      serverChatsLoadedRef.current = false;
    }
    cacheUserIdRef.current = user.id;
    cacheKeyRef.current = key;
    setCacheKeyVersion((value) => value + 1);
    let snapshot: ChatCacheSnapshot;
    try {
      snapshot = loadChatCache(user.id, key, user.storage_mode) ?? emptyChatCache();
    } catch {
      snapshot = emptyChatCache();
    }
    cacheSnapshotRef.current = snapshot;
    if (snapshot.chats.length > 0) {
      // Cache is only the initial offline hydration; a successful server
      // response (even an authoritative empty list) always wins.
      if (!serverChatsLoadedRef.current) {
        setChats((current) => (current.length > 0 ? current : snapshot.chats));
      }
      setChatsLoading(false);
      setChatsError(null);
      const cachedStamp = snapshot.savedAt;
      setLastContactAt((current) => current ?? cachedStamp);
    }
    const openId = activeChatIdRef.current;
    if (openId) {
      const cachedMessages = snapshot.messagesByChat[openId];
      if (cachedMessages && cachedMessages.length > 0) {
        setMessages((current) =>
          mergeCachedMessages(current, cachedMessages),
        );
        setMessagesChatId((current) => current ?? openId);
        setMessagesLoading(false);
        setMessagesError(null);
      }
    }
  }, [auth, authStatus, locked, user?.id, user?.storage_mode]);

  // Drop in-memory plaintext/key references when the vault locks or signs
  // out, but keep the sealed cache on disk so an offline unlock can read it.
  // Only explicit logout/restore (in providers) purges stored caches.
  useEffect(() => {
    if (authStatus !== "locked" && authStatus !== "signedOut") return;
    cacheSnapshotRef.current = null;
    cacheKeyRef.current = null;
    cacheUserIdRef.current = null;
    serverChatsLoadedRef.current = false;
    staleHeadRef.current = null;
    staleHeadPendingRef.current = null;
    activeHeadFetchRef.current = null;
    setChats([]);
    setPreviews({});
    setMessages([]);
    setMessagesChatId(null);
    setThreadMessages([]);
    setOutboxEntries([]);
    setPendingPrivateReply(null);
  }, [authStatus, user?.id]);

  // Keep the exact deep link (query and hash included) so an auto-lock or
  // explicit lock can return here after unlock. `RequireAuth` only remembers
  // the pathname on signed-out redirects, so preserve the full target here.
  useEffect(() => {
    if (
      authStatus !== "unlocked" ||
      locked ||
      typeof window === "undefined"
    ) {
      return;
    }
    const storeLocation = () => {
      rememberReturnTo(
        `${window.location.pathname}${window.location.search}${window.location.hash}`,
      );
    };
    storeLocation();
    return storeLocation;
  }, [authStatus, locked, chatId, messageId]);

  // Persist the chat list and active message log under the same key the cache
  // was opened with (encrypted for vault accounts, plain for plain accounts).
  // Read-modify-write runs under the cross-tab cache lock and re-reads what
  // another tab saved, so two tabs with different open chats do not clobber
  // each other's cached messages.
  useEffect(() => {
    const uid = user?.id;
    const snapshot = cacheSnapshotRef.current;
    const mode = user?.storage_mode;
    if (!uid || !mode || locked || authStatus !== "unlocked" || !snapshot) {
      return;
    }
    if (chats.length === 0 && !serverChatsLoadedRef.current) return;
    const key = cacheKeyRef.current;
    if (mode === "encrypted" && !key) return;
    const next =
      chats.length === 0
        ? cacheChats({ ...snapshot, messagesByChat: {} }, [])
        : cacheChats(snapshot, chats);
    cacheSnapshotRef.current = next;
    queueCacheWrite(uid, async () => {
      if (
        lockedRef.current ||
        authRef.current.status !== "unlocked" ||
        authRef.current.user?.id !== uid ||
        cacheUserIdRef.current !== uid
      ) {
        return;
      }
      const currentKey = cacheKeyRef.current;
      if (mode === "encrypted" && (!currentKey || currentKey !== key)) return;
      const stored = loadChatCache(uid, currentKey, mode);
      const merged =
        chats.length === 0
          ? cacheChats(
              { ...(stored ?? next), messagesByChat: {} },
              [],
            )
          : cacheChats(stored ?? next, chats);
      cacheSnapshotRef.current = merged;
      saveChatCache(uid, merged, currentKey, Date.now(), mode);
    });
  }, [
    authStatus,
    cacheKeyVersion,
    chats,
    locked,
    queueCacheWrite,
    user?.id,
    user?.storage_mode,
  ]);

  useEffect(() => {
    const uid = user?.id;
    const snapshot = cacheSnapshotRef.current;
    const target = messagesChatId;
    const mode = user?.storage_mode;
    if (
      !uid ||
      !mode ||
      locked ||
      authStatus !== "unlocked" ||
      !snapshot ||
      !target ||
      messages.length === 0 ||
      target !== activeChatIdRef.current
    ) {
      return;
    }
    const key = cacheKeyRef.current;
    if (mode === "encrypted" && !key) return;
    const next = cacheMessages(snapshot, target, messages);
    cacheSnapshotRef.current = next;
    queueCacheWrite(uid, async () => {
      if (
        lockedRef.current ||
        authRef.current.status !== "unlocked" ||
        authRef.current.user?.id !== uid ||
        cacheUserIdRef.current !== uid
      ) {
        return;
      }
      const currentKey = cacheKeyRef.current;
      if (mode === "encrypted" && (!currentKey || currentKey !== key)) return;
      const stored = loadChatCache(uid, currentKey, mode);
      const merged = cacheMessages(stored ?? next, target, messages);
      cacheSnapshotRef.current = merged;
      saveChatCache(uid, merged, currentKey, Date.now(), mode);
    });
  }, [
    authStatus,
    cacheKeyVersion,
    locked,
    messages,
    messagesChatId,
    queueCacheWrite,
    user?.id,
    user?.storage_mode,
  ]);

  const activeChat = useMemo(
    () => chats.find((chat) => chat.id === chatId) ?? null,
    [chats, chatId],
  );
  const activeSource = useMemo(
    () => (activeChat ? chatSourceId(activeChat) : "whatsapp"),
    [activeChat],
  );
  const activeAccount = useMemo(
    () => accountForChat(activeChat),
    [accountForChat, activeChat],
  );
  const activeCapabilities = useMemo(
    () => capabilitiesForChat(activeChat),
    [capabilitiesForChat, activeChat],
  );
  const mainMessages = useMemo(() => {
    return messages.filter((message) => {
      if (messageThreadId(message)) return false;
      if (isLinkedCaptionMessage(message)) {
        const media = findMediaForCaption(message, messages);
        if (media && messageThreadId(media)) return false;
      }
      return true;
    });
  }, [messages]);
  const typingUsers = useMemo(
    () => typingUsersList(typingState, Date.now()),
    [typingState],
  );
  const threadPanelMessages = useMemo(() => {
    const ids = new Set(threadMessages.map((entry) => entry.id));
    const linkedCaptions = messages.filter(
      (entry) =>
        !ids.has(entry.id) &&
        isLinkedCaptionMessage(entry) &&
        findMediaForCaption(entry, threadMessages) !== null,
    );
    return linkedCaptions.length === 0
      ? threadMessages
      : sortMessages([...threadMessages, ...linkedCaptions]);
  }, [messages, threadMessages]);
  const threadCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const message of messages) {
      const threadId = messageThreadId(message);
      if (!threadId) continue;
      counts[threadId] = (counts[threadId] ?? 0) + 1;
    }
    for (const message of messages) {
      const declared = (message as BetaMessage).thread_reply_count;
      const threadId = messageThreadId(message);
      if (
        typeof declared === "number" &&
        threadId &&
        declared > (counts[threadId] ?? 0)
      ) {
        counts[threadId] = declared;
      }
    }
    return counts;
  }, [messages]);

  const loadChats = useCallback(async (silent = false) => {
    if (!silent) {
      const hasCachedInbox =
        chatsRef.current.length > 0 ||
        (cacheSnapshotRef.current?.chats.length ?? 0) > 0;
      setChatsLoading(!hasCachedInbox);
      setChatsError(null);
    }
    try {
      const response = await api.listChats({ include_snoozed: true });
      const incoming = response.chats.map((chat) =>
        chat.id === activeChatIdRef.current
          ? { ...chat, unread_count: 0 }
          : chat,
      );
      const merged = mergeCachedChats(chatsRef.current, incoming);
      serverChatsLoadedRef.current = true;
      setChats(merged);
      setLastContactAt(Date.now());
      const active = activeChatIdRef.current;
      if (active) {
        const chatRow = merged.find((chat) => chat.id === active) ?? null;
        const known =
          messagesRef.current.length > 0
            ? messagesRef.current
            : cacheSnapshotRef.current?.messagesByChat[active];
        const staleKey = staleHeadDedupeKey(active, known, chatRow);
        if (isHeadStale(known, chatRow)) {
          if (
            staleHeadRef.current !== staleKey &&
            staleHeadPendingRef.current?.key !== staleKey &&
            activeHeadFetchRef.current?.chatId !== active
          ) {
            // Mark the refreshed head only after the message page really
            // loads; a failed fetch must leave this retryable. An already
            // in-flight newest-page fetch (chat open/focus) covers this.
            staleHeadPendingRef.current = { chatId: active, key: staleKey };
            setRefreshNonce((value) => value + 1);
          }
        } else if (staleHeadRef.current?.startsWith(`${active}:`)) {
          staleHeadRef.current = null;
        }
      }
      syncSinceRef.current = new Date().toISOString();
      setChatsError(null);
    } catch (error) {
      if (!silent) {
        // Keep the cached inbox readable when the server is unreachable.
        if (
          chatsRef.current.length > 0 ||
          (cacheSnapshotRef.current?.chats.length ?? 0) > 0
        ) {
          setChatsError(null);
        } else {
          setChatsError(error instanceof Error ? error : new Error(String(error)));
        }
      }
    } finally {
      if (!silent) setChatsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChats();
  }, [loadChats]);

  // Snoozes expire on the client clock; re-render the list so a due chat
  // returns to the inbox without a round trip. Also lets stalled outbox rows
  // surface after the quiet threshold.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const syncChats = useCallback(async () => {
    let cursor: string = syncSinceRef.current ?? "";
    if (!cursor) return;
    try {
      for (let page = 0; page < MAX_SYNC_PAGES; page += 1) {
        const payload = await api.sync(cursor);
        if (payload.messages && payload.messages.length > 0) {
          const absorbed =
            absorbServerMessagesRef.current?.(payload.messages) ??
            payload.messages;
          const activeChat = activeChatIdRef.current;
          if (activeChat) {
            const activeRows = absorbed.filter(
              (message) => message.chat_id === activeChat,
            );
            if (activeRows.length > 0) {
              setMessages((current) =>
                mergeServerMessages(current, activeRows),
              );
              setThreadMessages((current) => {
                let changed = false;
                const byId = new Map(
                  activeRows.map((message) => [message.id, message]),
                );
                const next = current.map((message) => {
                  const update =
                    byId.get(message.id) ??
                    activeRows.find(
                      (row) =>
                        message.client_id && row.client_id === message.client_id,
                    );
                  if (!update || update === message) return message;
                  changed = true;
                  return update;
                });
                return changed ? next : current;
              });
            }
          }
        }
        const nextCursor: string = payload.cursor || cursor;
        const deleted = payload.deleted_chat_ids ?? [];
        if (deleted.length > 0) {
          setChats((current) => withoutDeletedChats(current, deleted));
          setPreviews((current) => {
            const next = { ...current };
            for (const id of deleted) delete next[id];
            return next;
          });
          if (activeChatIdRef.current && deleted.includes(activeChatIdRef.current)) {
            router.replace("/app");
          }
        }
        if (payload.chats && payload.chats.length > 0) {
          setChats((current) => {
            const byId = new Map(payload.chats.map((chat) => [chat.id, chat]));
            const merged = current.map((chat) => {
              const update = byId.get(chat.id);
              if (!update) return chat;
              byId.delete(chat.id);
              return { ...chat, ...update };
            });
            return [...merged, ...byId.values()];
          });
        }
        syncSinceRef.current = nextCursor;
        if (!payload.has_more || nextCursor === cursor) break;
        cursor = nextCursor;
      }
    } catch (error) {
      if (isApiError(error) && [404, 405, 501].includes(error.status)) return;
    }
  }, [router]);

  // Refresh stale state after a WebSocket reconnect. The first ready event is
  // the initial connection, not a reconnect.
  useEffect(() => {
    if (readyCount <= previousReadyRef.current) return;
    const isReconnect = previousReadyRef.current > 0;
    previousReadyRef.current = readyCount;
    if (isReconnect) {
      setRefreshNonce((value) => value + 1);
      void loadChats(true);
      void syncChats();
    }
    void flushOutboxRef.current?.({ resumePaused: true, ignoreBackoff: true });
  }, [readyCount, loadChats, syncChats]);

  const markRead = useCallback(async (id: string) => {
    setChats((current) =>
      current.map((chat) => (chat.id === id ? { ...chat, unread_count: 0 } : chat)),
    );
    try {
      await api.markRead(id);
    } catch {
      // The endpoint is optional while the backend lands it. A 401/423 has
      // already been handled by the API layer.
    }
  }, []);

  useEffect(() => {
    if (!chatId) return;
    void markRead(chatId);
  }, [chatId, markRead]);

  // Load a conversation, newest page first.
  useEffect(() => {
    if (!chatId) {
      activeHeadFetchRef.current = null;
      setMessages([]);
      setMessagesChatId(null);
      setMessagesError(null);
      setMessagesLoading(false);
      setHasMore(false);
      setNextCursor(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const headFetchToken = ++headFetchTokenRef.current;
    activeHeadFetchRef.current = { chatId, token: headFetchToken };
    const cachedRows = cacheSnapshotRef.current?.messagesByChat[chatId] ?? [];
    const hasCachedRows = cachedRows.length > 0;
    setMessages(hasCachedRows ? sortMessages(cachedRows) : []);
    setMessagesChatId(chatId);
    setMessagesError(null);
    setMessagesLoading(!hasCachedRows);
    setHasMore(false);
    setNextCursor(null);

    api
      .listMessages(chatId, { limit: 50 }, controller.signal)
      .then((page) => {
        if (cancelled) {
          if (staleHeadPendingRef.current?.chatId === chatId) {
            staleHeadPendingRef.current = null;
          }
          return;
        }
        const sorted = sortMessages(page.messages);
        const absorbed =
          absorbServerMessagesRef.current?.(sorted) ?? sorted;
        setMessages((current) => mergeCachedMessages(current, absorbed));
        const pendingStale = staleHeadPendingRef.current;
        if (pendingStale && pendingStale.chatId === chatId) {
          staleHeadRef.current = pendingStale.key;
          staleHeadPendingRef.current = null;
        }
        setLastContactAt(Date.now());
        setHasMore(page.has_more);
        setNextCursor(page.next_cursor);
        const newest = sorted.at(-1);
        if (newest) {
          setPreviews((current) => ({
            ...current,
            [chatId]: messageSnippet(newest),
          }));
        }
      })
      .catch((error: unknown) => {
        if (staleHeadPendingRef.current?.chatId === chatId) {
          staleHeadPendingRef.current = null;
        }
        if (staleHeadRef.current?.startsWith(`${chatId}:`)) {
          staleHeadRef.current = null;
        }
        if (cancelled) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (hasCachedRows) {
          setMessagesError(null);
        } else {
          setMessagesError(error instanceof Error ? error : new Error(String(error)));
        }
      })
      .finally(() => {
        if (activeHeadFetchRef.current?.token === headFetchToken) {
          activeHeadFetchRef.current = null;
        }
        if (!cancelled) setMessagesLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
      if (activeHeadFetchRef.current?.token === headFetchToken) {
        activeHeadFetchRef.current = null;
      }
    };
  }, [chatId, refreshNonce]);

  // Jump from a search result. When the target is outside the newest page,
  // load a window around it through the context endpoint and merge it in.
  useEffect(() => {
    if (!chatId || !messageId) {
      setHighlightMessageId(null);
      jumpAttemptRef.current = null;
      return;
    }
    if (messagesChatId !== chatId || messagesLoading) return;
    setHighlightMessageId(messageId);
    if (messagesRef.current.some((message) => message.id === messageId)) return;
    if (jumpAttemptRef.current === messageId) return;
    jumpAttemptRef.current = messageId;

    const requestedChat = chatId;
    const controller = new AbortController();
    api
      .messageContext(messageId, 25, 25, controller.signal)
      .then((context) => {
        if (activeChatIdRef.current !== requestedChat) return;
        const contextRows = [
          ...context.before,
          context.message,
          ...context.after,
        ];
        const absorbed =
          absorbServerMessagesRef.current?.(contextRows) ?? contextRows;
        setMessages((current) =>
          mergeOlderMessages(current, absorbed),
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        pushToast({ message: describeError(error), tone: "error" });
      });
    return () => controller.abort();
  }, [chatId, messageId, messagesChatId, messagesLoading, pushToast]);

  // The highlight is a temporary cue, not a persistent read state.
  useEffect(() => {
    if (!highlightMessageId) return;
    const handle = window.setTimeout(() => setHighlightMessageId(null), 3200);
    return () => window.clearTimeout(handle);
  }, [highlightMessageId]);

  // Details starts open on wide screens; below 1280 it is an overlay drawer.
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1280px)");
    setDetailsOpen(media.matches);
    const onChange = (event: MediaQueryListEvent) => setDetailsOpen(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    setDetailsOpen(window.matchMedia("(min-width: 1280px)").matches);
    clearIncomingTyping();
    threadRequestRef.current += 1;
    setThreadParent(null);
    setThreadMessages([]);
    setThreadError(null);
    setThreadLoading(false);
  }, [chatId, clearIncomingTyping]);

  const loadOlder = useCallback(async () => {
    if (!chatId || !nextCursor || loadingOlder) return;
    const requestedChat = chatId;
    setLoadingOlder(true);
    try {
      const page = await api.listMessages(requestedChat, { before: nextCursor, limit: 50 });
      if (activeChatIdRef.current !== requestedChat) return;
      const absorbed =
        absorbServerMessagesRef.current?.(page.messages) ?? page.messages;
      setMessages((current) => mergeOlderMessages(current, absorbed));
      setHasMore(page.has_more);
      setNextCursor(page.next_cursor);
    } catch (error) {
      pushToast({ message: describeError(error), tone: "error" });
    } finally {
      setLoadingOlder(false);
    }
  }, [chatId, nextCursor, loadingOlder, pushToast]);

  const commitOutbox = useCallback((next: OutboxEntry[]) => {
    // A replaced workspace must not write its stale copy over the live queue.
    if (!ownsOutbox(ownerRef.current)) return;
    const uid = outboxUserIdRef.current;
    const merged = uid
      ? commitOutboxEntries(
          uid,
          outboxRef.current,
          next,
          Date.now(),
          outboxStorageOptions(),
        )
      : next;
    outboxRef.current = merged;
    setOutboxEntries(merged);
  }, [outboxStorageOptions]);

  const updateOutboxRows = useCallback(
    (
      temporaryId: string,
      chatIdValue: string,
      updater: (list: Message[]) => Message[],
    ) => {
      setMessages((current) =>
        activeChatIdRef.current === chatIdValue ? updater(current) : current,
      );
      setThreadMessages((current) =>
        current.some((message) => message.id === temporaryId)
          ? updater(current)
          : current,
      );
    },
    [],
  );

  /** Take over what other tabs did with the queue. */
  const syncOutbox = useCallback(() => {
    const uid = outboxUserIdRef.current;
    if (!uid || !ownsOutbox(ownerRef.current)) return;
    const before = new Map(
      outboxRef.current.map((entry) => [entry.client_id, entry]),
    );
    const merged = syncOutboxEntries(
      uid,
      outboxRef.current,
      outboxStorageOptions(),
    );
    const present = new Set(merged.map((entry) => entry.client_id));
    const gone = [...before.values()].filter(
      (entry) => !present.has(entry.client_id),
    );
    for (const { client_id: clientId } of gone) {
      outboxUploads.forget(clientId);
      void deleteOutboxMedia(uid, clientId);
    }
    if (gone.length > 0) {
      setMessages((current) => dropRemovedRows(current, gone));
      setThreadMessages((current) => dropRemovedRows(current, gone));
    }
    outboxRef.current = merged;
    setOutboxEntries(merged);
    for (const entry of merged) {
      if (before.get(entry.client_id)?.updated_at === entry.updated_at) continue;
      updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
        reflectOutboxEntry(current, entry),
      );
    }
  }, [outboxStorageOptions, updateOutboxRows]);

  const scheduleOutboxTimer = useCallback(() => {
    if (typeof window === "undefined") return;
    if (outboxTimerRef.current !== null) {
      window.clearTimeout(outboxTimerRef.current);
      outboxTimerRef.current = null;
    }
    if (!outboxUserIdRef.current || lockedRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const now = Date.now();
    const ready = nextOutboxEntry(outboxRef.current, now);
    if (ready) {
      outboxTimerRef.current = window.setTimeout(() => {
        outboxTimerRef.current = null;
        void flushOutboxRef.current?.();
      }, 0);
      return;
    }
    const retryAt = nextOutboxRetryAt(outboxRef.current);
    if (retryAt === null) return;
    const delay = Math.max(0, retryAt - now) + 25;
    outboxTimerRef.current = window.setTimeout(() => {
      outboxTimerRef.current = null;
      void flushOutboxRef.current?.();
    }, delay);
  }, []);

  /**
   * Fold server rows that just arrived (load, sync, WS, visibility or retry)
   * into the outbox: retryable/unconfirmed failed rows are requeued under the
   * same client_id, pending rows without a remote id stay queued/retrying,
   * and settled rows remove their matching entry.
   */
  const absorbServerMessages = useCallback(
    (incoming: readonly Message[]): Message[] => {
      if (incoming.length === 0) return [];
      const uid = outboxUserIdRef.current;
      const currentUser = userRef.current;
      if (!uid || !currentUser) return [...incoming];
      const rows = incoming.map(
        (raw) => acceptedServerRow(raw as BetaMessage) as Message,
      );
      const result = requeueServerFailedOutbox(rows, outboxRef.current, {
        senderId: currentUser.id,
        nowMs: Date.now(),
      });
      if (result.changed) commitOutbox(result.entries);
      let removed = false;
      for (const raw of rows) {
        if (raw.direction !== "outgoing") continue;
        const clientId = raw.client_id?.trim();
        if (!clientId) continue;
        const entry =
          findOutboxEntry(outboxRef.current, clientId) ??
          findOutboxEntry(outboxRef.current, raw.id);
        if (!entry) continue;
        const beta = raw as BetaMessage;
        const settled = isServerMessageConfirmed(beta);
        const dispatchedFailure =
          raw.status === "failed" && serverMessageRemoteId(beta) !== null;
        if (!settled && !dispatchedFailure) continue;
        commitOutbox(removeOutboxEntry(outboxRef.current, entry.client_id));
        void deleteOutboxMedia(uid, entry.client_id);
        removed = true;
      }
      const nextMessages = rows.map((raw) => {
        if (raw.direction !== "outgoing") return raw;
        const clientId = raw.client_id?.trim();
        const entry =
          (clientId ? findOutboxEntry(outboxRef.current, clientId) : null) ??
          findOutboxEntry(outboxRef.current, raw.id);
        if (!entry || entry.status === "failed") return raw;
        if (
          raw.status === "failed" ||
          isUncertainServerPending(raw as BetaMessage)
        ) {
          const reflected = reflectOutboxEntry([raw], entry)[0];
          return reflected ?? raw;
        }
        return raw;
      });
      if (result.requeued.length > 0 || removed) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          scheduleOutboxTimer();
        } else {
          void flushOutboxRef.current?.({ ignoreBackoff: true });
        }
      }
      return nextMessages;
    },
    [commitOutbox, scheduleOutboxTimer],
  );
  absorbServerMessagesRef.current = absorbServerMessages;

  const reconcileLoadedOutboxRows = useCallback(() => {
    const candidates = [
      ...messagesRef.current,
      ...threadMessagesRef.current,
    ].filter(
      (message) =>
        message.direction === "outgoing" &&
        (message.status === "failed" ||
          isUncertainServerPending(message as BetaMessage)),
    );
    if (candidates.length === 0) return;
    const absorbed = absorbServerMessages(candidates);
    const byId = new Map(absorbed.map((message) => [message.id, message]));
    const apply = (current: Message[]) => {
      let changed = false;
      const next = current.map((message) => {
        const update = byId.get(message.id);
        if (!update) return message;
        if (
          update === message ||
          (update.status === message.status &&
            update.raw_metadata === message.raw_metadata)
        ) {
          return message;
        }
        changed = true;
        return update;
      });
      return changed ? next : current;
    };
    setMessages(apply);
    setThreadMessages(apply);
  }, [absorbServerMessages]);

  const refreshCurrentServerRows = useCallback(async () => {
    const target = activeChatIdRef.current;
    if (!target || !outboxUserIdRef.current) return;
    reconcileLoadedOutboxRows();
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }
    if (activeHeadFetchRef.current?.chatId === target) return;
    const headFetchToken = ++headFetchTokenRef.current;
    activeHeadFetchRef.current = { chatId: target, token: headFetchToken };
    try {
      const page = await api.listMessages(target, { limit: 50 });
      if (activeChatIdRef.current !== target) return;
      const absorbed = absorbServerMessages(page.messages);
      setMessages((current) => mergeServerMessages(current, absorbed));
      setThreadMessages((current) => {
        let changed = false;
        const byId = new Map(absorbed.map((message) => [message.id, message]));
        const next = current.map((message) => {
          const update =
            byId.get(message.id) ??
            absorbed.find(
              (row) =>
                message.client_id && row.client_id === message.client_id,
            );
          if (!update || update === message) return message;
          changed = true;
          return update;
        });
        return changed ? next : current;
      });
    } catch {
      // Best effort; the outbox timer keeps retrying local sends.
    } finally {
      if (activeHeadFetchRef.current?.token === headFetchToken) {
        activeHeadFetchRef.current = null;
      }
    }
  }, [absorbServerMessages, reconcileLoadedOutboxRows]);

  const uploadEntry = useCallback(
    async (uid: string, clientId: string) => {
      const outcome = await uploadOutboxFile(
        {
          entries: () => outboxRef.current,
          commit: commitOutbox,
          active: () =>
            ownsOutbox(ownerRef.current) && outboxUserIdRef.current === uid,
          loadBlob: (id) =>
            waitForBlob(() =>
              loadOutboxMedia(uid, id, outboxStorageOptions()),
            ),
          upload: (file, options) => api.uploadMedia(file, options),
        },
        clientId,
      );
      if (outcome.result === "dropped") return;
      const { temporary_id: rowId, chat_id: entryChatId } = outcome.entry;
      if (outcome.result === "uploaded") {
        void deleteOutboxMedia(uid, clientId);
        updateOutboxRows(rowId, entryChatId, (current) =>
          attachOptimisticMedia(current, rowId, outcome.media),
        );
        void flushOutboxRef.current?.({ ignoreBackoff: true });
        return;
      }
      if (outcome.result === "missing" || outcome.result === "fail") {
        const code = outcome.result === "missing" ? "media_missing" : outcome.code;
        updateOutboxRows(rowId, entryChatId, (current) =>
          markOptimisticFailed(current, rowId, sendErrorMetadata(code)),
        );
        setPreviews((current) => ({
          ...current,
          [entryChatId]: "Message not sent",
        }));
        pushToastRef.current({
          message:
            outcome.result === "missing"
              ? tRef.current("outbox.fileMissing")
              : `${describeError(outcome.error)} ${tRef.current("outbox.retryFromMessage")}`,
          tone: "error",
        });
        // Messages written after it no longer have to wait.
        void flushOutboxRef.current?.();
        return;
      }
      if (outcome.result === "pause") {
        updateOutboxRows(rowId, entryChatId, (current) =>
          markOptimisticPaused(current, rowId, outcome.code),
        );
        return;
      }
      updateOutboxRows(rowId, entryChatId, (current) =>
        markOptimisticQueued(current, rowId, outcome.code),
      );
      if (outcome.entry.attempts <= 1) {
        pushToastRef.current({
          message: tRef.current(uploadRetryNotice(outcome.error, navigator.onLine)),
          tone: "info",
        });
      }
      scheduleOutboxTimer();
    },
    [commitOutbox, outboxStorageOptions, scheduleOutboxTimer, updateOutboxRows],
  );

  const flushOutbox = useCallback(
    async (options?: { resumePaused?: boolean; ignoreBackoff?: boolean }) => {
      const uid = outboxUserIdRef.current;
      if (!uid || lockedRef.current || !userRef.current) return;
      if (!ownsOutbox(ownerRef.current)) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (options?.resumePaused) {
        const pausedEntries = outboxRef.current.filter(
          (entry) => entry.status === "queued" && entry.paused,
        );
        if (pausedEntries.length > 0) {
          commitOutbox(resumePausedOutboxEntries(outboxRef.current, Date.now()));
          for (const paused of pausedEntries) {
            updateOutboxRows(paused.temporary_id, paused.chat_id, (current) =>
              markOptimisticQueued(current, paused.temporary_id, null),
            );
          }
        }
      }
      if (options?.ignoreBackoff) {
        const before = new Map(
          outboxRef.current.map((entry) => [entry.client_id, entry]),
        );
        const cleared = clearOutboxBackoff(outboxRef.current, Date.now());
        if (cleared !== outboxRef.current) {
          commitOutbox(cleared);
          for (const entry of outboxRef.current) {
            if (before.get(entry.client_id)?.updated_at === entry.updated_at) {
              continue;
            }
            updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
              reflectOutboxEntry(current, entry),
            );
          }
        }
      }
      const requested = requestOutboxFlush(outboxFlushGateRef.current, options);
      outboxFlushGateRef.current = requested.gate;
      if (!requested.start) return;
      try {
        // An entry another tab is sending counts too: if that tab goes away,
        // this one is next in line and finishes it.
        if (
          !outboxRef.current.some(
            (entry) =>
              entry.status === "sending" ||
              (entry.status === "queued" && !entry.paused),
          )
        ) {
          return;
        }
        const reconcileSavedRow = (entry: OutboxEntry, saved: BetaMessage) => {
          setMessages((current) =>
            activeChatIdRef.current === entry.chat_id
              ? replaceOptimistic(current, entry.temporary_id, saved)
              : current,
          );
          const openThreadId = threadParentRef.current
            ? messageThreadId(threadParentRef.current)
            : null;
          if (saved.thread_id && openThreadId && saved.thread_id === openThreadId) {
            setThreadMessages((current) =>
              replaceOptimistic(current, entry.temporary_id, saved),
            );
          }
          setPreviews((current) => ({
            ...current,
            [entry.chat_id]: messageSnippet(saved),
          }));
          setChats((current) =>
            current.map((chat) =>
              chat.id === entry.chat_id
                ? {
                    ...chat,
                    last_message_at: saved.timestamp,
                    unread_count:
                      activeChatIdRef.current === entry.chat_id
                        ? 0
                        : chat.unread_count,
                  }
                : chat,
            ),
          );
        };
        await outboxLock.run(uid, async (session) => {
          while (true) {
            if (lockedRef.current || outboxUserIdRef.current !== uid) break;
            if (!ownsOutbox(ownerRef.current)) break;
            // Another tab may have sent or discarded something.
            syncOutbox();
            if (session.fresh) {
              session.fresh = false;
              commitOutbox(recoverSendingEntries(outboxRef.current, Date.now()));
            }
            if (typeof navigator !== "undefined" && navigator.onLine === false) {
              break;
            }
            const now = Date.now();
            const next = nextOutboxEntry(outboxRef.current, now);
            if (!next) break;
            setOutboxFlushing(true);
            const clientId = next.client_id;
            commitOutbox(markOutboxSending(outboxRef.current, clientId, now));
            const sendingEntry = findOutboxEntry(outboxRef.current, clientId);
            if (!sendingEntry) continue;

            if (
              sendingEntry.pending_file &&
              !(sendingEntry.body.media_ids && sendingEntry.body.media_ids.length > 0)
            ) {
              // Uploads run beside this loop: the entry stays "sending", which
              // holds back later messages of its chat but of no other chat.
              void outboxLock.run(uid, () => uploadEntry(uid, clientId));
              continue;
            }

            const entry = findOutboxEntry(outboxRef.current, clientId);
            if (!entry) continue;
            try {
              const saved = await api.sendMessage(entry.chat_id, entry.body);
              // Another workspace loaded the queue meanwhile. It repeats the
              // request with the same client id and gets this very message.
              if (!ownsOutbox(ownerRef.current)) break;
              const savedRow = saved as BetaMessage & {
                remote_id?: string | null;
              };
              const decision = decideServerSendResponse(
                savedRow,
                entry.attempts,
              );
              if (decision.action === "reconcile") {
                commitOutbox(removeOutboxEntry(outboxRef.current, clientId));
                void deleteOutboxMedia(uid, clientId);
                reconcileSavedRow(entry, acceptedServerRow(savedRow));
                continue;
              }
              if (
                decision.action === "retry" ||
                decision.action === "uncertain"
              ) {
                let nextEntries = rekeyOutboxEntry(
                  outboxRef.current,
                  clientId,
                  saved.id,
                );
                nextEntries = markOutboxRetry(
                  nextEntries,
                  clientId,
                  decision.code,
                  Date.now(),
                );
                commitOutbox(nextEntries);
                const queuedEntry =
                  findOutboxEntry(outboxRef.current, clientId) ?? entry;
                reconcileSavedRow(queuedEntry, saved);
                updateOutboxRows(saved.id, entry.chat_id, (current) =>
                  markOptimisticQueued(current, saved.id, decision.code),
                );
                if (decision.action === "retry" && entry.attempts <= 1) {
                  pushToastRef.current({
                    message:
                      "The source is unavailable. Message queued; it will retry automatically.",
                    tone: "info",
                  });
                }
                break;
              }
              if (decision.action === "pause") {
                commitOutbox(
                  markOutboxPaused(
                    outboxRef.current,
                    clientId,
                    decision.code,
                    Date.now(),
                  ),
                );
                updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
                  markOptimisticPaused(current, entry.temporary_id, decision.code),
                );
                break;
              }
              let nextEntries = rekeyOutboxEntry(
                outboxRef.current,
                clientId,
                saved.id,
              );
              nextEntries = markOutboxFailed(
                nextEntries,
                clientId,
                decision.code,
                Date.now(),
              );
              commitOutbox(nextEntries);
              reconcileSavedRow(entry, saved);
              setPreviews((current) => ({
                ...current,
                [entry.chat_id]: "Message not sent",
              }));
              pushToastRef.current({
                message: `${tRef.current("composer.messageNotSent")} ${tRef.current("outbox.retryFromMessage")}`,
                tone: "error",
              });
              continue;
            } catch (error) {
              if (!ownsOutbox(ownerRef.current)) break;
              if (
                (entry.private_reply_message_id ||
                  entry.body.private_reply_message_id) &&
                isPrivateReplyUnsupportedError(error)
              ) {
                const fallbackText = privateReplyFallbackFromSnapshot(
                  entry.private_reply,
                  entry.text ?? entry.body.text ?? "",
                  tRef.current,
                );
                commitOutbox(
                  fallbackOutboxPrivateReply(
                    outboxRef.current,
                    clientId,
                    fallbackText,
                    Date.now(),
                  ),
                );
                const fallbackEntry =
                  findOutboxEntry(outboxRef.current, clientId) ?? null;
                if (fallbackEntry) {
                  updateOutboxRows(
                    fallbackEntry.temporary_id,
                    entry.chat_id,
                    (current) => reflectOutboxEntry(current, fallbackEntry),
                  );
                }
                pushToastRef.current({
                  message: tRef.current("privateReply.fallbackNotice"),
                  tone: "info",
                });
                continue;
              }
              if (isApiError(error) && error.status === 401) {
                commitOutbox(
                  markOutboxPaused(
                    outboxRef.current,
                    clientId,
                    "unauthorized",
                    Date.now(),
                  ),
                );
                updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
                  markOptimisticPaused(current, entry.temporary_id, "unauthorized"),
                );
                break;
              }
              const kind = classifySendFailure(error);
              const code = sendFailureCode(error);
              const disposition = outboxFailureDisposition(kind, entry.attempts);
              if (disposition === "fail") {
                commitOutbox(
                  markOutboxFailed(outboxRef.current, clientId, code, Date.now()),
                );
                updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
                  markOptimisticFailed(
                    current,
                    entry.temporary_id,
                    sendErrorMetadata(code),
                  ),
                );
                setPreviews((current) => ({
                  ...current,
                  [entry.chat_id]: "Message not sent",
                }));
                pushToastRef.current({
                  message: `${tRef.current("composer.messageNotSent")} ${tRef.current("outbox.retryFromMessage")}`,
                  tone: "error",
                });
                continue;
              }
              if (disposition === "pause") {
                commitOutbox(
                  markOutboxPaused(outboxRef.current, clientId, code, Date.now()),
                );
                updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
                  markOptimisticPaused(current, entry.temporary_id, code),
                );
                break;
              }
              commitOutbox(
                markOutboxRetry(outboxRef.current, clientId, code, Date.now()),
              );
              updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
                markOptimisticQueued(current, entry.temporary_id, code),
              );
              break;
            }
          }
        });
      } finally {
        const finished = finishOutboxFlush(outboxFlushGateRef.current);
        outboxFlushGateRef.current = finished.gate;
        setOutboxFlushing(false);
        if (finished.rerun) {
          window.setTimeout(() => {
            void flushOutboxRef.current?.({
              resumePaused: true,
              ignoreBackoff: true,
            });
          }, 0);
        } else {
          scheduleOutboxTimer();
        }
      }
    },
    [commitOutbox, scheduleOutboxTimer, syncOutbox, updateOutboxRows, uploadEntry],
  );
  flushOutboxRef.current = flushOutbox;

  const uploadProgressIn = (threadId: string | null): number | null => {
    const uploading = outboxEntries.find(
      (entry) =>
        entry.chat_id === chatId &&
        entry.thread_id === threadId &&
        uploadProgress.has(entry.client_id),
    );
    return uploading ? (uploadProgress.get(uploading.client_id) ?? null) : null;
  };

  const sendMessage = useCallback(
    async (input: ComposerSendInput): Promise<boolean> => {
      if (!chatId || !user || locked) return false;
      const online =
        typeof navigator === "undefined" ? true : navigator.onLine;
      const text = input.text.trim();
      const threadId = input.threadId ?? null;
      const clientId = crypto.randomUUID();
      const temporaryId = `local:${crypto.randomUUID()}`;

      const pendingFile: OutboxPendingFile | null =
        input.file
          ? {
              name: input.file.name,
              mime_type: input.file.type || "application/octet-stream",
              kind: input.kind ?? mediaKindForFile(input.file),
              view_once: input.viewOnce,
              size_bytes: input.file.size,
              ...(input.voiceNote ? { voice_note: true } : {}),
              ...(typeof input.durationMs === "number" &&
              Number.isFinite(input.durationMs) &&
              input.durationMs >= 0
                ? { duration_ms: Math.round(input.durationMs) }
                : {}),
              ...(input.waveform && input.waveform.length > 0
                ? { waveform: input.waveform }
                : {}),
            }
          : null;
      const privateDraft = input.privateReply ?? null;
      const privateReplyMessageId =
        input.privateReplyMessageId?.trim() || privateDraft?.messageId || null;
      const common = {
        client_id: clientId,
        ...(privateReplyMessageId
          ? { private_reply_message_id: privateReplyMessageId }
          : input.replyTo
            ? { reply_to: input.replyTo }
            : {}),
        ...(input.viewOnce ? { view_once: true } : {}),
        ...(threadId ? { thread_id: threadId } : {}),
        ...(input.mentions && input.mentions.length > 0
          ? { mentions: input.mentions }
          : {}),
        ...(input.mentionAll ? { mention_all: true } : {}),
      };
      const body: BetaMessageCreate = { ...(text ? { text } : {}), ...common };

      // The file is held in memory from here on and written to disk in the
      // background, so a reload or a crash can still finish the send.
      const persisting =
        pendingFile && input.file
          ? saveOutboxMedia(
              user.id,
              clientId,
              input.file,
              outboxStorageOptions(),
            ).catch(() => false)
          : null;

      const entry = createOutboxEntry({
        client_id: clientId,
        temporary_id: temporaryId,
        chat_id: chatId,
        body,
        sender_id: user.id,
        kind: pendingFile?.kind ?? "text",
        text: text || null,
        media: null,
        reply_to: privateReplyMessageId ? null : input.replyTo,
        private_reply_message_id: privateReplyMessageId,
        private_reply: privateDraft
          ? privateReplySnapshotFromDraft(privateDraft)
          : null,
        view_once: input.viewOnce,
        thread_id: threadId,
        mentions: input.mentions ?? [],
        mention_all: input.mentionAll === true,
        source: (activeSource as BetaMessage["source"]) ?? null,
        account_id: activeAccount?.id ?? null,
        pending_file: pendingFile,
      });

      const repliedTarget = input.replyTo
        ? messagesRef.current.find((item) => item.id === input.replyTo) ?? null
        : null;
      const optimistic: BetaMessage = {
        id: temporaryId,
        chat_id: chatId,
        client_id: clientId,
        sender_id: user.id,
        direction: "outgoing",
        kind: entry.kind,
        text: text || null,
        media: null,
        timestamp: entry.created_at,
        edited_at: null,
        deleted: false,
        deleted_at: null,
        deleted_reason: null,
        view_once: input.viewOnce,
        viewed_at: null,
        reply_to: privateReplyMessageId ?? input.replyTo,
        ...(privateDraft
          ? { reply: privateReplyPreviewFromDraft(privateDraft) }
          : repliedTarget
            ? { reply: replyPreviewFromMessage(repliedTarget) }
            : {}),
        ...(privateReplyMessageId
          ? { private_reply_message_id: privateReplyMessageId }
          : {}),
        reactions: [],
        status: "pending",
        raw_metadata: online ? null : queuedMetadata(null),
        // Contracts may not list "sms" in Message["source"] yet; the client
        // keeps the wider ChatSource union until the contract update lands.
        source: activeSource as BetaMessage["source"],
        account_id: activeAccount?.id ?? null,
        ...(threadId ? { thread_id: threadId } : {}),
        ...(entry.mentions.length > 0
          ? { pending_mentions: [...entry.mentions] }
          : {}),
        ...(entry.mention_all ? { pending_mention_all: true } : {}),
      };

      setMessages((current) =>
        activeChatIdRef.current === chatId
          ? upsertMessage(current, stored(optimistic))
          : current,
      );
      if (threadId) {
        const openThreadId = threadParentRef.current
          ? messageThreadId(threadParentRef.current)
          : null;
        setThreadMessages((current) =>
          openThreadId === threadId
            ? upsertMessage(current, stored(optimistic))
            : current,
        );
      }
      setPreviews((current) => ({
        ...current,
        [chatId]: messageSnippet(optimistic),
      }));
      setChats((current) =>
        current.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                last_message_at: optimistic.timestamp,
                unread_count: 0,
              }
            : chat,
        ),
      );
      commitOutbox(upsertOutboxEntry(outboxRef.current, entry));
      clearIncomingTyping();

      if (!online) {
        pushToast({
          message:
            "You are offline. Message queued; it will send when you are back online.",
          tone: "info",
        });
        // Do not wait for the disk: until this returns, the composer still
        // holds the message that is already queued.
        void persisting?.then((saved) => {
          if (saved) return;
          pushToast({
            message:
              tRef.current("outbox.fileNotSaved"),
            tone: "error",
          });
        });
        return true;
      }
      void flushOutbox();
      return true;
    },
    [
      activeAccount?.id,
      activeSource,
      chatId,
      clearIncomingTyping,
      commitOutbox,
      flushOutbox,
      locked,
      outboxStorageOptions,
      pushToast,
      user,
    ],
  );

  // Hydrate the per-user outbox once the workspace is unlocked. Encrypted
  // accounts only read sealed entries with the live DEK; locking clears the
  // in-memory copy and leaves the sealed queue for the next unlock.
  useEffect(() => {
    if (!user?.id) {
      outboxUserIdRef.current = null;
      outboxHydratedForRef.current = null;
      outboxRef.current = [];
      setOutboxEntries([]);
      return;
    }
    if (locked || authStatus !== "unlocked") {
      outboxUserIdRef.current = null;
      outboxHydratedForRef.current = null;
      outboxRef.current = [];
      setOutboxEntries([]);
      return;
    }
    const options = outboxStorageOptions();
    if (user.storage_mode === "encrypted" && !options?.key) return;
    if (outboxHydratedForRef.current === user.id) return;
    outboxHydratedForRef.current = user.id;
    outboxUserIdRef.current = user.id;
    const stored = loadOutboxEntries(user.id, options);
    outboxRef.current = stored;
    commitOutbox(openOutboxEntries(stored, outboxLock.holds(user.id)));
    void pruneOutboxMedia(user.id, options);
    void flushOutboxRef.current?.({ resumePaused: true, ignoreBackoff: true });
  }, [
    authStatus,
    commitOutbox,
    locked,
    outboxStorageOptions,
    scheduleOutboxTimer,
    user?.id,
    user?.storage_mode,
  ]);

  useEffect(() => {
    if (!user?.id || locked) return;
    const pausedEntries = outboxRef.current.filter((entry) => entry.paused);
    if (pausedEntries.length > 0) {
      commitOutbox(
        outboxRef.current.map((entry) =>
          entry.paused
            ? { ...entry, paused: false, next_attempt_at: null }
            : entry,
        ),
      );
      for (const entry of pausedEntries) {
        updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
          markOptimisticQueued(current, entry.temporary_id, null),
        );
      }
    }
    scheduleOutboxTimer();
  }, [
    commitOutbox,
    locked,
    scheduleOutboxTimer,
    updateOutboxRows,
    user?.id,
  ]);

  const authUnlockedRef = useRef(false);
  useEffect(() => {
    const unlocked =
      authStatus === "unlocked" && !locked && Boolean(user?.id);
    const wasUnlocked = authUnlockedRef.current;
    authUnlockedRef.current = unlocked;
    if (unlocked && !wasUnlocked) {
      void flushOutboxRef.current?.({ resumePaused: true, ignoreBackoff: true });
    }
  }, [authStatus, locked, user?.id]);

  const outboxByChat = useMemo(() => {
    const grouped = new Map<string, OutboxEntry[]>();
    for (const entry of outboxEntries) {
      const list = grouped.get(entry.chat_id);
      if (list) list.push(entry);
      else grouped.set(entry.chat_id, [entry]);
    }
    const counts: Record<string, ReturnType<typeof outboxCounts>> = {};
    for (const [chatId, entries] of grouped) {
      counts[chatId] = outboxCounts(entries);
    }
    return counts;
  }, [outboxEntries]);

  const outboxBannerStatus = useMemo(() => {
    const counts = outboxCounts(outboxEntries);
    const waiting = waitingOutboxCount(outboxEntries);
    const stalled = stalledOutboxCount(outboxEntries, nowMs);
    const sending = outboxEntries.filter((entry) => entry.status === "sending");
    const retrying =
      outboxFlushing &&
      (waiting > 0 ||
        sending.some(
          (entry) => entry.attempts > 1 || entry.last_error !== null,
        ));
    const stalledEntry = outboxEntries
      .filter(
        (entry) =>
          entry.status === "queued" &&
          !entry.paused &&
          Number.isFinite(Date.parse(entry.created_at)),
      )
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .find((entry) => nowMs - Date.parse(entry.created_at) >= OUTBOX_STALLED_MS);
    const stuckChat = stalledEntry
      ? (chats.find((chat) => chat.id === stalledEntry.chat_id)?.title ?? null)
      : null;
    const reason = stalledEntry?.last_error
      ? isConnectionFailure({ code: stalledEntry.last_error })
        ? "no connection"
        : "will retry"
      : stalled > 0
        ? "waiting to send"
        : null;
    return {
      queued: waiting,
      paused: counts.paused,
      failed: counts.failed,
      retrying,
      stalled,
      stuckChat,
      reason,
    };
  }, [chats, nowMs, outboxEntries, outboxFlushing]);

  useEffect(() => {
    // The shell's own banner owns the offline strip on workspace routes; keep
    // its status complete (including stuck chat/reason) and let OfflineBanner
    // own the online queue/reconnect line so the two never stack.
    setOutboxStatus(
      online
        ? {
            queued: 0,
            paused: 0,
            failed: 0,
            retrying: false,
            stalled: 0,
            stuckChat: outboxBannerStatus.stuckChat,
            reason: outboxBannerStatus.reason,
          }
        : outboxBannerStatus,
    );
  }, [online, outboxBannerStatus, setOutboxStatus]);

  useEffect(() => {
    registerOutboxFlush(() => {
      void flushOutboxRef.current?.({ resumePaused: true, ignoreBackoff: true });
    });
    return () => registerOutboxFlush(null);
  }, [registerOutboxFlush]);

  useEffect(() => {
    const onOnline = () => {
      void refreshCurrentServerRows();
      void flushOutboxRef.current?.({ resumePaused: true, ignoreBackoff: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        void refreshCurrentServerRows();
        void flushOutboxRef.current?.({ resumePaused: true, ignoreBackoff: true });
      }
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshCurrentServerRows]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const uid = outboxUserIdRef.current;
      if (!uid || !isOutboxStorageKey(uid, event.key)) return;
      syncOutbox();
      void flushOutboxRef.current?.();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [syncOutbox]);

  useEffect(() => {
    return () => {
      if (outboxTimerRef.current !== null) {
        window.clearTimeout(outboxTimerRef.current);
        outboxTimerRef.current = null;
      }
    };
  }, []);

  // Re-attach persisted queued/failed rows when a conversation loads.
  useEffect(() => {
    if (!user?.id || !chatId || messagesChatId !== chatId || messagesLoading) {
      return;
    }
    const entriesForChat = outboxEntries.filter(
      (entry) => entry.chat_id === chatId,
    );
    if (entriesForChat.length === 0) return;
    const confirmed = confirmedOutboxIds(messagesRef.current, entriesForChat);
    if (confirmed.length > 0) {
      let next = outboxRef.current;
      for (const id of confirmed) {
        const matched = findOutboxEntry(outboxRef.current, id);
        next = removeOutboxEntry(next, id);
        if (matched) void deleteOutboxMedia(user.id, matched.client_id);
      }
      commitOutbox(next);
      return;
    }
    setMessages((current) => {
      const next = mergeOutboxMessages(current, entriesForChat, user.id);
      return next === current ? current : next;
    });
    reconcileLoadedOutboxRows();
  }, [
    chatId,
    commitOutbox,
    messagesChatId,
    messagesLoading,
    outboxEntries,
    reconcileLoadedOutboxRows,
    user?.id,
  ]);

  useEffect(() => {
    if (!user?.id || !chatId || !threadParent) return;
    const openThreadId = messageThreadId(threadParent);
    if (!openThreadId) return;
    const entriesForThread = outboxEntries.filter(
      (entry) => entry.chat_id === chatId && entry.thread_id === openThreadId,
    );
    if (entriesForThread.length === 0) return;
    setThreadMessages((current) => {
      const next = mergeOutboxMessages(current, entriesForThread, user.id);
      return next === current ? current : next;
    });
  }, [chatId, outboxEntries, threadParent, user?.id]);

  const scheduleMessage = useCallback(
    async (input: ComposerSendInput, at: Date): Promise<boolean> => {
      if (!chatId || !user || locked) return false;

      let mediaRef: MediaRef | null = null;
      if (input.file) {
        try {
          mediaRef = await api.uploadMedia(input.file, {
            kind: input.kind ?? mediaKindForFile(input.file),
            viewOnce: input.viewOnce,
            ...(input.voiceNote ? { voiceNote: true } : {}),
            ...(typeof input.durationMs === "number"
              ? { durationMs: input.durationMs }
              : {}),
            ...(input.waveform && input.waveform.length > 0
              ? { waveform: input.waveform }
              : {}),
            onProgress: input.onProgress,
          });
        } catch (error) {
          if (isApiError(error) && error.status === 401) return false;
          pushToast({ message: describeError(error), tone: "error" });
          return false;
        }
      }

      const text = input.text.trim();
      const privateDraft = input.privateReply ?? null;
      const privateReplyMessageId =
        input.privateReplyMessageId?.trim() || privateDraft?.messageId || null;
      const scheduleBase = {
        chat_id: chatId,
        ...(mediaRef ? { media_ids: [mediaRef.id] } : {}),
        ...(input.threadId ? { thread_id: input.threadId } : {}),
        ...(input.mentions && input.mentions.length > 0
          ? { mentions: input.mentions }
          : {}),
        ...(input.mentionAll ? { mention_all: true } : {}),
        send_at: at.toISOString(),
        // Scopes the queued row to this compose action.
        idempotency_key: crypto.randomUUID(),
      };
      const nativeBody = {
        ...scheduleBase,
        ...(text ? { text } : {}),
        ...(privateReplyMessageId
          ? { private_reply_message_id: privateReplyMessageId }
          : input.replyTo
            ? { reply_to: input.replyTo }
            : {}),
      };
      const fallbackBody = () => {
        const scheduledText = privateDraft
          ? privateReplyFallbackFromSnapshot(
              privateReplySnapshotFromDraft(privateDraft),
              text,
              tRef.current,
            )
          : text;
        return {
          ...scheduleBase,
          ...(scheduledText ? { text: scheduledText } : {}),
          ...(!privateDraft && input.replyTo
            ? { reply_to: input.replyTo }
            : {}),
        };
      };
      try {
        let scheduled: Awaited<ReturnType<typeof api.scheduleMessage>>;
        let fallbackUsed = false;
        try {
          scheduled = await api.scheduleMessage(nativeBody);
        } catch (error) {
          if (
            !privateReplyMessageId ||
            !isPrivateReplyUnsupportedError(error)
          ) {
            throw error;
          }
          fallbackUsed = true;
          scheduled = await api.scheduleMessage(fallbackBody());
        }
        pushToast({
          message: `Scheduled for ${formatDueTime(scheduled.send_at)}.`,
          tone: "success",
          action: {
            label: "View scheduled",
            onClick: () => setScheduledOpen(true),
          },
        });
        if (fallbackUsed) {
          pushToast({
            message: tRef.current("privateReply.fallbackNotice"),
            tone: "info",
          });
        }
        return true;
      } catch (error) {
        if (isApiError(error) && error.status === 401) return false;
        pushToast({ message: describeError(error), tone: "error" });
        return false;
      }
    },
    [chatId, locked, pushToast, user],
  );

  const snoozeChat = useCallback(
    async (chat: Chat, until: Date) => {
      try {
        const updated = await api.snoozeChat(chat.id, until.toISOString());
        setChats((current) =>
          current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
        );
        pushToast({
          message: `${chat.title} snoozed until ${formatDueTime(until)}.`,
          tone: "success",
        });
      } catch (error) {
        pushToast({ message: describeError(error), tone: "error" });
      }
    },
    [pushToast],
  );

  const unsnoozeChat = useCallback(
    async (chat: Chat) => {
      try {
        const updated = await api.unsnoozeChat(chat.id);
        setChats((current) =>
          current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
        );
        pushToast({ message: `${chat.title} returned to the inbox.`, tone: "success" });
      } catch (error) {
        pushToast({ message: describeError(error), tone: "error" });
      }
    },
    [pushToast],
  );

  const addAndOpenChat = useCallback(
    (chat: BetaChat) => {
      setChats((current) =>
        current.some((item) => item.id === chat.id)
          ? current.map((item) =>
              item.id === chat.id ? { ...item, ...chat } : item,
            )
          : [chat, ...current],
      );
      router.push(`/app/chat/${chat.id}`);
    },
    [router],
  );

  const openChatById = useCallback(
    (id: string) => {
      router.push(`/app/chat/${id}`);
    },
    [router],
  );

  const replyPrivately = useCallback(
    async (message: Message, senderName: string) => {
      try {
        const opened = await api.openDirectChatFromMessage(message.id);
        const sourceChat = chatsRef.current.find(
          (chat) => chat.id === message.chat_id,
        );
        const draft = privateReplyDraftFromMessage(message, senderName, {
          id: message.chat_id,
          title: sourceChat?.title ?? "",
        });
        setPendingPrivateReply({ chatId: opened.id, draft });
        addAndOpenChat(opened as BetaChat);
      } catch (error) {
        pushToast({
          message: tRef.current(privateReplyErrorKey(error)),
          tone: "error",
        });
      }
    },
    [addAndOpenChat, pushToast],
  );

  const remindMessage = useCallback(
    async (message: Message, at: Date) => {
      try {
        const reminder = await api.remindMessage(message.id, at.toISOString());
        pushToast({
          message: `Reminder set for ${formatDueTime(reminder.due_at)}.`,
          tone: "success",
          action: {
            label: "View reminders",
            onClick: () => setScheduledOpen(true),
          },
        });
      } catch (error) {
        throw actionError(error);
      }
    },
    [pushToast],
  );

  const retryMessage = useCallback(
    (message: Message) => {
      if (message.direction === "outgoing" && message.status === "failed") {
        absorbServerMessagesRef.current?.([message]);
      }
      const item =
        findOutboxEntry(outboxRef.current, message.id) ??
        (message.client_id
          ? findOutboxEntry(outboxRef.current, message.client_id)
          : null);
      const online =
        typeof navigator === "undefined" ? true : navigator.onLine;
      if (item) {
        commitOutbox(
          retryOutboxEntry(outboxRef.current, item.client_id, Date.now()),
        );
        updateOutboxRows(message.id, item.chat_id, (current) =>
          markOptimisticQueued(
            markOptimisticPending(current, message.id),
            message.id,
            null,
          ),
        );
        if (!online) {
          pushToast({
            message:
              "You are offline. Message queued; it will send when you are back online.",
            tone: "info",
          });
          return;
        }
        void flushOutbox({ ignoreBackoff: true });
        return;
      }
      const captionTarget =
        isLinkedCaptionMessage(message) || isReservedClientId(message.client_id)
          ? captionRetryTarget(
              message,
              findMediaForCaption(message, messagesRef.current),
            )
          : null;
      if (captionTarget) {
        const body = buildCaptionRetryBody(message as BetaMessage, captionTarget);
        setMessages((current) => markOptimisticPending(current, message.id));
        setThreadMessages((current) => markOptimisticPending(current, message.id));
        void api
          .sendMessage(message.chat_id, body)
          .then(async (saved) => {
            if (activeChatIdRef.current === message.chat_id) {
              if (saved.id !== message.id) {
                setMessages((current) => upsertMessage(current, saved));
              }
            }
            try {
              const context = await api.messageContext(message.id);
              if (activeChatIdRef.current === message.chat_id) {
                setMessages((current) =>
                  upsertMessage(current, context.message),
                );
              }
            } catch {
              if (activeChatIdRef.current === message.chat_id) {
                setMessages((current) =>
                  upsertMessage(current, { ...message, status: "sent" }),
                );
              }
            }
          })
          .catch(() => {
            setMessages((current) =>
              markOptimisticFailed(current, message.id),
            );
            setThreadMessages((current) =>
              markOptimisticFailed(current, message.id),
            );
            pushToast({
              message: t("composer.messageNotSent"),
              tone: "error",
            });
          });
        return;
      }
      if (!canRetryMessage(message)) {
        pushToast({
          message: "That message cannot be retried.",
          tone: "error",
        });
        return;
      }
      const body = buildRetryBody(message as BetaMessage, {
        newClientId: crypto.randomUUID(),
      });
      if (!body) {
        pushToast({ message: "That message has no retry data.", tone: "error" });
        return;
      }
      if (!user) return;
      const clientId = body.client_id ?? crypto.randomUUID();
      body.client_id = clientId;
      const beta = message as BetaMessage;
      const privateMeta = privateReplySnapshotForMessage(beta);
      const privateReplyMessageId =
        (beta.private_reply_message_id ?? "").trim() ||
        body.private_reply_message_id ||
        privateMeta?.source_message_id ||
        null;
      const entry = createOutboxEntry({
        client_id: clientId,
        temporary_id: message.id,
        chat_id: message.chat_id,
        body,
        sender_id: user.id,
        kind: beta.kind ?? (body.poll ? "poll" : "text"),
        text: message.text ?? null,
        media: message.media ?? null,
        reply_to: message.reply_to ?? body.reply_to ?? null,
        private_reply_message_id: privateReplyMessageId,
        private_reply: privateMeta,
        view_once: Boolean(message.view_once),
        thread_id: beta.thread_id ?? body.thread_id ?? null,
        mentions: body.mentions ?? [],
        mention_all: body.mention_all === true,
        source: beta.source ?? (activeSource as BetaMessage["source"]),
        account_id: beta.account_id ?? activeAccount?.id ?? null,
      });
      commitOutbox(upsertOutboxEntry(outboxRef.current, entry));
      updateOutboxRows(message.id, message.chat_id, (current) =>
        markOptimisticQueued(
          markOptimisticPending(current, message.id),
          message.id,
          null,
        ),
      );
      if (!online) {
        pushToast({
          message:
            "You are offline. Message queued; it will send when you are back online.",
          tone: "info",
        });
        return;
      }
      void flushOutbox({ ignoreBackoff: true });
    },
    [
      activeAccount?.id,
      activeSource,
      commitOutbox,
      flushOutbox,
      pushToast,
      t,
      updateOutboxRows,
      user,
    ],
  );

  const saveEdit = useCallback(
    async (text: string, target: Message): Promise<boolean> => {
      try {
        const updated = await api.editMessage(target.id, { text });
        setMessages((current) =>
          activeChatIdRef.current === updated.chat_id
            ? upsertMessage(current, updated)
            : current,
        );
        setThreadMessages((current) => upsertMessage(current, updated));
        setPreviews((current) => ({
          ...current,
          [updated.chat_id]: messageSnippet(updated),
        }));
        return true;
      } catch (error) {
        throw friendlyActionError(error);
      }
    },
    [],
  );

  const deleteMessage = useCallback(
    async (message: Message, forEveryone: boolean) => {
      discardOutboxEntries(
        {
          entries: () => outboxRef.current,
          commit: commitOutbox,
          deleteBlob: (id) => {
            outboxUploads.forget(id);
            if (user?.id) void deleteOutboxMedia(user.id, id);
          },
          flush: () =>
            void flushOutboxRef.current?.({ ignoreBackoff: true }),
        },
        message,
      );
      if (isOptimisticId(message.id)) {
        const remaining = messagesRef.current.filter(
          (item) => item.id !== message.id,
        );
        const latest = remaining.length > 0 ? sortMessages(remaining).at(-1) : null;
        setMessages((current) => current.filter((item) => item.id !== message.id));
        setThreadMessages((current) =>
          current.filter((item) => item.id !== message.id),
        );
        setPreviews((current) => ({
          ...current,
          [message.chat_id]: latest ? messageSnippet(latest) : "",
        }));
        pushToast({ message: "Unsent message discarded.", tone: "success" });
        return;
      }
      try {
        const updated = await api.deleteMessage(message.id, forEveryone);
        setMessages((current) =>
          activeChatIdRef.current === updated.chat_id
            ? upsertMessage(current, updated)
            : current,
        );
        setThreadMessages((current) => upsertMessage(current, updated));
        pushToast({
          message: forEveryone ? "Deleted for everyone." : "Deleted for you.",
          tone: "success",
        });
      } catch (error) {
        throw actionError(error);
      }
    },
    [commitOutbox, pushToast, user?.id],
  );

  const revealMessage = useCallback(
    async (message: Message) => {
      try {
        const updated = await api.revealMessage(message.id);
        setMessages((current) =>
          activeChatIdRef.current === message.chat_id
            ? upsertMessage(current, updated)
            : current,
        );
        setThreadMessages((current) => upsertMessage(current, updated));
        pushToast({ message: "Archived content revealed.", tone: "success" });
      } catch (error) {
        throw actionError(error);
      }
    },
    [pushToast],
  );

  const updateMessage = useCallback((message: Message) => {
    setMessages((current) => upsertMessage(current, message));
    setThreadMessages((current) => upsertMessage(current, message));
  }, []);

  const refreshChatSummary = useCallback(async (targetChatId: string) => {
    try {
      const updated = await api.getChat(targetChatId);
      setChats((current) =>
        current.map((item) =>
          item.id === updated.id ? { ...item, ...updated } : item,
        ),
      );
    } catch {
      // The WS chat.updated event is the primary path; a failed refresh can
      // wait for the next event or reconnect sync.
    }
  }, []);

  const jumpToMessage = useCallback(
    (targetId: string) => {
      if (!chatId) return;
      setHighlightMessageId(targetId);
      if (messagesRef.current.some((message) => message.id === targetId)) return;
      if (jumpAttemptRef.current === targetId) return;
      jumpAttemptRef.current = targetId;
      const requestedChat = chatId;
      api
        .messageContext(targetId, 25, 25)
        .then((context) => {
          if (activeChatIdRef.current !== requestedChat) return;
          setMessages((current) =>
            mergeOlderMessages(current, [
              ...context.before,
              context.message,
              ...context.after,
            ]),
          );
        })
        .catch((error: unknown) => {
          pushToast({ message: describeError(error), tone: "error" });
        })
        .finally(() => {
          if (jumpAttemptRef.current === targetId) {
            jumpAttemptRef.current = null;
          }
        });
    },
    [chatId, pushToast],
  );

  const openQuotedMessage = useCallback(
    (targetChatId: string | null, targetMessageId: string | null) => {
      const result = privateReplyJumpTarget({
        targetChatId,
        targetMessageId,
        currentChatId: activeChatIdRef.current,
        accessibleChatIds: chatsRef.current.map((chat) => chat.id),
      });
      if (result.action === "current" && result.messageId) {
        jumpToMessage(result.messageId);
        return;
      }
      if (result.action === "navigate" && result.href) {
        router.push(result.href);
        return;
      }
      pushToast({
        message: tRef.current("privateReply.sourceUnavailable"),
        tone: "info",
      });
    },
    [jumpToMessage, pushToast, router],
  );

  const reactToMessage = useCallback(
    async (message: Message, emoji: string) => {
      if (isOptimisticId(message.id)) {
        throw new Error("Wait for the message to send before reacting.");
      }
      const previous =
        messagesRef.current.find((item) => item.id === message.id) ??
        threadMessages.find((item) => item.id === message.id) ??
        message;
      const userId = user?.id ?? "";
      const mine = previous.reactions.some(
        (reaction) => reaction.emoji === emoji && reaction.sender_id === userId,
      );
      const optimistic: Message = {
        ...previous,
        reactions: mine
          ? previous.reactions.filter(
              (reaction) =>
                !(reaction.emoji === emoji && reaction.sender_id === userId),
            )
          : [
              ...previous.reactions,
              { emoji, sender_id: userId, timestamp: new Date().toISOString() },
            ],
      };
      updateMessage(optimistic);
      try {
        const updated = await api.reactToMessage(message.id, emoji);
        updateMessage(updated);
      } catch (error) {
        updateMessage(previous);
        throw actionError(error);
      }
    },
    [threadMessages, updateMessage, user?.id],
  );

  const starMessage = useCallback(
    async (message: Message, starred: boolean) => {
      if (isOptimisticId(message.id)) {
        pushToast({
          message: "Wait for the message to send before saving it.",
          tone: "error",
        });
        return;
      }
      const previous =
        messagesRef.current.find((item) => item.id === message.id) ?? message;
      updateMessage({ ...previous, starred } as Message);
      try {
        const updated = await api.setMessageStarred(message.id, starred);
        updateMessage(updated);
        pushToast({
          message: starred ? "Saved for later." : "Removed from saved.",
          tone: "success",
        });
      } catch (error) {
        updateMessage(previous);
        pushToast({ message: describeError(error), tone: "error" });
      }
    },
    [pushToast, updateMessage],
  );

  const pinMessage = useCallback(
    async (message: Message, durationSeconds: number) => {
      if (isOptimisticId(message.id)) {
        throw new Error("Wait for the message to send before pinning it.");
      }
      try {
        const updated = await api.pinMessage(message.id, {
          pinned: true,
          durationSeconds,
        });
        updateMessage(updated);
        await refreshChatSummary(updated.chat_id);
        pushToast({ message: "Pinned to chat.", tone: "success" });
      } catch (error) {
        throw actionError(error);
      }
    },
    [pushToast, refreshChatSummary, updateMessage],
  );

  const unpinMessage = useCallback(
    async (messageId: string) => {
      try {
        const updated = await api.unpinMessage(messageId);
        updateMessage(updated);
        await refreshChatSummary(updated.chat_id);
        pushToast({ message: "Unpinned from chat.", tone: "success" });
      } catch (error) {
        throw actionError(error);
      }
    },
    [pushToast, refreshChatSummary, updateMessage],
  );

  const applyPoll = useCallback(
    (message: Message, poll: Poll) => {
      const incoming = normalizePoll(poll) ?? poll;
      const currentRaw = (message as BetaMessage).poll;
      const current = currentRaw ? normalizePoll(currentRaw) ?? currentRaw : null;
      const merged = current ? mergePollUpdate(current, incoming) : incoming;
      updateMessage({ ...(message as BetaMessage), poll: merged } as Message);
    },
    [updateMessage],
  );

  const votePoll = useCallback(
    async (message: Message, optionIds: string[]) => {
      try {
        const updated = await api.votePoll(message.id, optionIds);
        applyPoll(message, updated ?? (await api.getPoll(message.id)));
        pushToast({ message: "Vote recorded.", tone: "success" });
      } catch (error) {
        throw actionError(error);
      }
    },
    [applyPoll, pushToast, updateMessage],
  );

  const closePoll = useCallback(
    async (message: Message) => {
      try {
        const updated = await api.closePoll(message.id);
        applyPoll(message, updated ?? (await api.getPoll(message.id)));
        pushToast({ message: "Poll closed.", tone: "success" });
      } catch (error) {
        throw actionError(error);
      }
    },
    [applyPoll, pushToast, updateMessage],
  );

  const createPoll = useCallback(
    async (request: PollCreateRequest) => {
      if (!chatId) throw new Error("Choose a conversation first.");
      try {
        const saved = await api.createPoll(chatId, request);
        updateMessage(saved);
        setPreviews((current) => ({
          ...current,
          [chatId]: messageSnippet(saved),
        }));
        setChats((current) =>
          current.map((chat) =>
            chat.id === chatId
              ? { ...chat, last_message_at: saved.timestamp, unread_count: 0 }
              : chat,
          ),
        );
      } catch (error) {
        throw actionError(error);
      }
    },
    [chatId, updateMessage],
  );

  const threadRequestRef = useRef(0);

  const openThread = useCallback(
    async (message: Message) => {
      const threadId = messageThreadId(message);
      if (!threadId) return;
      const requestId = threadRequestRef.current + 1;
      threadRequestRef.current = requestId;
      setThreadParent(message);
      setDetailsOpen(false);
      setThreadError(null);
      setThreadMessages(
        messagesRef.current.filter(
          (entry) => messageThreadId(entry) === threadId,
        ),
      );
      if (!chatId) return;
      setThreadLoading(true);
      try {
        const page = await api.listMessages(chatId, {
          limit: 100,
          thread_id: threadId,
        });
        if (threadRequestRef.current !== requestId) return;
        const replies = page.messages.filter(
          (entry) => messageThreadId(entry) === threadId,
        );
        const absorbed =
          absorbServerMessagesRef.current?.(replies) ?? replies;
        setThreadMessages((current) => {
          const seeded = current.filter(
            (entry) => messageThreadId(entry) === threadId,
          );
          return mergeOlderMessages(seeded, absorbed);
        });
        // Keep the main store in sync for counts/reactions without changing the
        // main timeline view (thread replies are filtered out of display).
        setMessages((current) => mergeOlderMessages(current, absorbed));
      } catch (error) {
        if (threadRequestRef.current !== requestId) return;
        // Older servers may not support thread_id filtering; keep the local
        // filtered view. Real failures (including capability errors) surface.
        if (!isApiError(error) || ![404, 405, 501].includes(error.status)) {
          setThreadError(error instanceof Error ? error : new Error(String(error)));
        }
      } finally {
        if (threadRequestRef.current === requestId) {
          setThreadLoading(false);
        }
      }
    },
    [chatId],
  );

  const closeThread = useCallback(() => {
    threadRequestRef.current += 1;
    setThreadParent(null);
    setThreadMessages([]);
    setThreadError(null);
    setThreadLoading(false);
  }, []);

  const updateChat = useCallback(
    async (patch: ChatActionPatch) => {
      if (!chatId) return;
      try {
        const raw = await api.updateChat(chatId, patch);
        const { mute_result: ignoredMuteResult, ...updated } = raw;
        void ignoredMuteResult;
        setChats((current) =>
          current.map((chat) =>
            chat.id === updated.id ? { ...chat, ...updated } : chat,
          ),
        );
      } catch (error) {
        throw friendlyActionError(error);
      }
    },
    [chatId],
  );

  /**
   * PATCH a per-chat notification level with an optimistic update, honest
   * bridge-propagation hint and rollback on failure (unless a realtime update
   * already superseded the optimistic state).
   */
  const changeNotificationLevel = useCallback(
    async (chat: Chat, level: NotificationLevel): Promise<void> => {
      const original = chatsRef.current.find((item) => item.id === chat.id) ?? chat;
      const optimistic = withNotificationLevel(original, level);
      const token = ++muteTokenRef.current;
      muteRequestsRef.current.set(chat.id, { token, original, optimistic });
      setChats((current) =>
        current.map((item) => (item.id === chat.id ? optimistic : item)),
      );
      try {
        const raw = await api.updateChat(chat.id, chatNotificationPatch(level));
        const pending = muteRequestsRef.current.get(chat.id);
        if (!pending || pending.token !== token) return;
        muteRequestsRef.current.delete(chat.id);
        const { updated, notice } = resolveNotificationLevelResponse(level, raw);
        setChats((current) =>
          current.map((item) =>
            item.id === chat.id ? { ...item, ...updated } : item,
          ),
        );
        if (notice) {
          pushToast({
            message: t(
              notice.key,
              notice.mode
                ? { mode: t(notificationLevelLabelKey(notice.mode)) }
                : undefined,
            ),
            tone: "info",
          });
        }
      } catch (error) {
        const pending = muteRequestsRef.current.get(chat.id);
        if (!pending || pending.token !== token) return;
        muteRequestsRef.current.delete(chat.id);
        setChats((current) =>
          current.map((item) => {
            if (item.id !== chat.id) return item;
            return (
              rollbackNotificationLevel(item, pending.optimistic, pending.original) ??
              item
            );
          }),
        );
        throw friendlyActionError(error);
      }
    },
    [pushToast, t],
  );

  const exportChat = useCallback(() => {
    if (!activeChat) return;
    const payload = {
      exported_at: new Date().toISOString(),
      chat: {
        id: activeChat.id,
        title: activeChat.title,
        kind: activeChat.kind,
        source: activeSource,
        account: activeAccount?.display_name ?? null,
      },
      note: "Only messages loaded in this tab are included.",
      messages: messages.map((message) => ({
        id: message.id,
        timestamp: message.timestamp,
        direction: message.direction,
        sender_id: message.sender_id,
        kind: message.kind,
        text: message.text,
        edited_at: message.edited_at,
        deleted: message.deleted,
        reply_to: message.reply_to,
        thread_id: messageThreadId(message),
        reactions: message.reactions,
        media: message.media,
        poll: (message as BetaMessage).poll ?? null,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const safe = activeChat.title.replace(/[^a-z0-9-_]+/gi, "-").slice(0, 60);
    anchor.href = url;
    anchor.download = `${safe || "conversation"}-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    pushToast({ message: "Loaded conversation exported.", tone: "success" });
  }, [activeAccount?.display_name, activeChat, activeSource, messages, pushToast]);

  const sendTyping = useCallback(() => {
    if (!chatId) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current < 3000) return;
    lastTypingSentRef.current = now;
    api.sendTyping(chatId, true).catch(() => {
      // Optional endpoint; failures are not worth interrupting writing.
    });
  }, [chatId]);

  // Real-time hints. This effect re-subscribes when the open chat changes, and
  // the cleanup removes exactly one handler each time.
  useEffect(() => {
    return subscribe((event: RealtimeEvent) => {
      switch (event.type) {
        case "message.new": {
          const rawMessage = event.data.message;
          const message =
            absorbServerMessagesRef.current?.([rawMessage])[0] ?? rawMessage;
          const isActive = message.chat_id === chatId;
          const messageThread = messageThreadId(message);
          setPreviews((current) => ({
            ...current,
            [message.chat_id]: messageSnippet(message),
          }));
          setChats((current) => {
            const exists = current.some((chat) => chat.id === message.chat_id);
            if (!exists) {
              void loadChats(true);
              return current;
            }
            return current.map((chat) => {
              if (chat.id !== message.chat_id) return chat;
              const unread =
                isActive || message.direction === "outgoing"
                  ? 0
                  : Math.max(0, chat.unread_count + 1);
              return {
                ...chat,
                last_message_at: message.timestamp,
                unread_count: unread,
              };
            });
          });
          if (isActive) {
            setMessages((current) => mergeServerMessages(current, [message]));
            if (message.direction === "incoming") void markRead(message.chat_id);
          }
          const openThreadId = threadParentRef.current
          ? messageThreadId(threadParentRef.current)
          : null;
          if (messageThread && openThreadId && messageThread === openThreadId) {
            setThreadMessages((current) => upsertMessage(current, message));
          }

          // In-app notification for another conversation, while the app is open.
          if (!isActive && message.direction === "incoming") {
            const chat = chatsRef.current.find((entry) => entry.id === message.chat_id);
            if (chat) {
              const account = accountForChat(chat);
              const displayName = account?.display_name?.trim() ?? "";
              const sourceLabel = account ? SOURCE_LABELS[account.source] : "";
              // Best-effort parity with the server's self-mention identity: the
              // bridge account's remote id/display name plus the WhatsApp phone.
              // The server also resolves stored WhatsApp LID/PN/canonical aliases
              // via `whatsapp_identity_for`, but the public API does not expose
              // that alias map to the browser, so a mention addressed solely to
              // an unknown own LID alias is still gated correctly for server
              // push and only missed by this foreground notice.
              const identity = {
                username: user?.username ?? null,
                ids: [
                  ...(account?.remote_account_id ? [account.remote_account_id] : []),
                  ...(bridgeStatus?.phone_number ? [bridgeStatus.phone_number] : []),
                ],
                names: mentionNames(
                  chat.source ?? "",
                  user?.display_name,
                  displayName &&
                    displayName.toLowerCase() !== sourceLabel.toLowerCase()
                    ? displayName
                    : null,
                ),
              };
              if (
                shouldNotifyInApp(chat, message, identity) &&
                document.visibilityState === "visible" &&
                shouldShowInAppNotification(preferences, message, {
                  username: user?.username ?? null,
                  identity,
                  chat,
                })
              ) {
                pushToast({
                  message: `${chat.title}: ${messageSnippet(message)}`,
                  tone: "info",
                  action: {
                    label: "Open conversation",
                    onClick: () => router.push(`/app/chat/${message.chat_id}`),
                  },
                });
              }

              // A short blip for the same event, also when the tab is in the
              // background (that is when a sound earns its place). The gate is
              // pure and covers mute, mentions-only, snooze and the sound pref.
              if (
                shouldPlayNotificationSound({
                  preferences,
                  activeChatId: chatId,
                  message,
                  chat,
                  username: user?.username ?? null,
                  identity,
                })
              ) {
                playNotificationSound();
              }
            }
          }
          break;
        }
        case "message.updated": {
          const rawMessage = event.data.message;
          const message =
            absorbServerMessagesRef.current?.([rawMessage])[0] ?? rawMessage;
          if (message.chat_id === chatId) {
            setMessages((current) => mergeServerMessages(current, [message]));
          }
          const openThreadId = threadParentRef.current
          ? messageThreadId(threadParentRef.current)
          : null;
          if (openThreadId && messageThreadId(message) === openThreadId) {
            setThreadMessages((current) => upsertMessage(current, message));
          }
          const chat = chatsRef.current.find((item) => item.id === message.chat_id);
          const isLatest =
            !chat?.last_message_at ||
            new Date(message.timestamp).getTime() >=
              new Date(chat.last_message_at).getTime();
          if (isLatest) {
            setPreviews((current) => ({
              ...current,
              [message.chat_id]: messageSnippet(message),
            }));
          }
          const currentChat = chatsRef.current.find(
            (item) => item.id === message.chat_id,
          );
          const touchesPin =
            message.pinned_at != null ||
            (currentChat?.pinned_messages ?? []).some(
              (pin) => pin.id === message.id,
            );
          if (touchesPin) {
            void refreshChatSummary(message.chat_id);
          }
          break;
        }
        case "message.deleted": {
          if (event.data.chat_id === chatId) {
            setMessages((current) => applyDeleted(current, event.data));
            const current = messagesRef.current;
            const index = current.findIndex(
              (message) => message.id === event.data.message_id,
            );
            if (index >= 0 && index === current.length - 1) {
              setPreviews((previews) => ({
                ...previews,
                [event.data.chat_id]: "Message deleted",
              }));
            }
          }
          setThreadMessages((current) => applyDeleted(current, event.data));
          break;
        }
        case "chat.updated": {
          const chat = event.data.chat;
          setChats((current) => {
            const exists = current.some((item) => item.id === chat.id);
            if (!exists) return [...current, chat];
            return current.map((item) => (item.id === chat.id ? { ...item, ...chat } : item));
          });
          break;
        }
        case "chat.deleted": {
          const removedId = event.data.chat_id;
          setChats((current) => current.filter((item) => item.id !== removedId));
          setPreviews((current) => {
            if (!(removedId in current)) return current;
            const next = { ...current };
            delete next[removedId];
            return next;
          });
          if (removedId === chatId) {
            router.replace("/app");
          }
          break;
        }
        case "receipt": {
          if (event.data.chat_id === chatId) {
            setMessages((current) =>
              applyReceipt(current, event.data.message_ids, event.data.status),
            );
            setThreadMessages((current) =>
              applyReceipt(current, event.data.message_ids, event.data.status),
            );
          }
          break;
        }
        case "presence": {
          setPresence((current) => ({
            ...current,
            [event.data.chat_id]: event.data.status === "online",
          }));
          break;
        }
        case "typing": {
          if (event.data.chat_id !== chatId) break;
          const userId = event.data.user_id?.trim();
          if (!userId || userId === user?.id) break;
          const pendingTimer = typingTimersRef.current.get(userId);
          if (pendingTimer !== undefined) {
            window.clearTimeout(pendingTimer);
            typingTimersRef.current.delete(userId);
          }
          const now = Date.now();
          if (!event.data.is_typing) {
            setTypingState((current) =>
              applyTypingEvent(current, { user_id: userId, is_typing: false }, {
                selfId: user?.id,
                now,
              }),
            );
            break;
          }
          const chat = chatsRef.current.find((entry) => entry.id === chatId);
          const name = resolveTypingName(chat, messagesRef.current, userId);
          setTypingState((current) =>
            applyTypingEvent(current, { user_id: userId, is_typing: true }, {
              selfId: user?.id,
              now,
              name,
            }),
          );
          const timer = window.setTimeout(() => {
            typingTimersRef.current.delete(userId);
            setTypingState((current) => pruneTyping(current, Date.now()));
          }, TYPING_TTL_MS);
          typingTimersRef.current.set(userId, timer);
          break;
        }
        case "poll.updated": {
          const data = event.data;
          const updated = data.message;
          if (updated) {
            if (updated.chat_id === chatId) {
              const current = messagesRef.current.find(
                (message) => message.id === updated.id,
              );
              if (current && updated.poll) {
                applyPoll(current, updated.poll);
              } else {
                updateMessage(
                  updated.poll
                    ? ({
                        ...updated,
                        poll: normalizePoll(updated.poll) ?? updated.poll,
                      } as Message)
                    : updated,
                );
              }
            }
            if (!data.message_id || !data.poll) break;
          }
          if (!data.message_id || !data.poll) return;
          const current = messagesRef.current.find(
            (message) => message.id === data.message_id,
          );
          if (current) applyPoll(current, data.poll);
          break;
        }
        case "user.updated": {
          // Titles arrive as `chat.updated`; open messages are renamed here.
          setMessages((current) => renameSender(current, event.data));
          setThreadMessages((current) => renameSender(current, event.data));
          break;
        }
        case "scheduled.updated": {
          if (event.data.status === "failed") {
            pushToast({
              message: "A scheduled message could not be sent.",
              tone: "error",
              action: {
                label: "View scheduled",
                onClick: () => setScheduledOpen(true),
              },
            });
          }
          break;
        }
        case "reminder.due": {
          const chat = chatsRef.current.find(
            (entry) => entry.id === event.data.chat_id,
          );
          pushToast({
            message: chat ? `Reminder: ${chat.title}` : "A reminder is due.",
            tone: "info",
            action: {
              label: "Open chat",
              onClick: () => router.push(`/app/chat/${event.data.chat_id}`),
            },
          });
          break;
        }
        default:
          break;
      }
    });
  }, [
    subscribe,
    chatId,
    markRead,
    loadChats,
    user?.id,
    user?.username,
    user?.display_name,
    accountForChat,
    bridgeStatus,
    pushToast,
    updateMessage,
    applyPoll,
    router,
    preferences,
    refreshChatSummary,
  ]);

  useEffect(() => {
    return () => {
      for (const timer of typingTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      typingTimersRef.current.clear();
    };
  }, []);

  const chatForDetails = activeChat;
  const unreadChats = chats.reduce(
    (total, chat) =>
      total + (!chat.archived && chat.unread_count > 0 ? 1 : 0),
    0,
  );

  function handleBack() {
    closeThread();
    router.push("/app");
  }

  const flushFromBanner = useCallback(
    (retryFailed: boolean) => {
      setBannerChecking(true);
      if (retryFailed) {
        let next = outboxRef.current;
        for (const entry of outboxRef.current) {
          if (entry.status !== "failed") continue;
          next = retryOutboxEntry(next, entry.client_id);
          updateOutboxRows(entry.temporary_id, entry.chat_id, (current) =>
            markOptimisticQueued(current, entry.temporary_id, null),
          );
        }
        if (next !== outboxRef.current) commitOutbox(next);
      }
      const task = flushOutboxRef.current?.({
        resumePaused: true,
        ignoreBackoff: true,
      });
      void Promise.resolve(task).finally(() => setBannerChecking(false));
    },
    [commitOutbox, updateOutboxRows],
  );

  const unlockFromBanner = useCallback(() => {
    void lock().finally(() => router.push("/unlock"));
  }, [lock, router]);

  const rightOpen = Boolean(threadParent) || Boolean(detailsOpen && chatForDetails);

  return (
    <div
      className="shell-workspace relative flex min-h-0 flex-1 flex-col bg-paper"
      data-workspace-chat={chatId ? "true" : undefined}
    >
      <h1 className="sr-only">Conversations</h1>
      {chatId ? (
        // On mobile the conversation header already carries back/title/actions;
        // hide the shell's duplicate bar so a chat has a single header.
        <style>{`@media (max-width: 767px) { .app-shell:has([data-workspace-chat="true"]) > div > header { display: none; } }`}</style>
      ) : null}
      <OfflineBanner
        online={online}
        connection={connection}
        outbox={outboxBannerStatus}
        lastContactAt={lastContactAt}
        locked={locked}
        checking={bannerChecking}
        onlineOnly
        onSendNow={() => flushFromBanner(false)}
        onRetry={() => flushFromBanner(true)}
        onUnlock={unlockFromBanner}
      />

      <div
        className={`shell-workspace-panes grid min-h-0 flex-1 gap-0 md:grid-cols-[18.75rem_minmax(0,1fr)] ${
          rightOpen
            ? "xl:grid-cols-[20rem_minmax(0,1fr)_22rem]"
            : "xl:grid-cols-[20rem_minmax(0,1fr)]"
        }`}
      >
        <div className={chatId ? "hidden min-h-0 min-w-0 md:flex" : "flex min-h-0 min-w-0"}>
          <div className="flex min-h-0 w-full flex-1 overflow-hidden md:border-r md:border-rule md:bg-paper-sunk">
          <ChatList
            chats={chats}
            loading={chatsLoading}
            error={chatsError}
            activeId={chatId}
            previews={previews}
            outboxByChat={outboxByChat}
            nowMs={nowMs}
            onRetry={() => void loadChats()}
            onOpenSearch={() => setPaletteOpen(true)}
            onChatStarted={addAndOpenChat}
            onOpenChat={openChatById}
            onSetNotificationLevel={changeNotificationLevel}
            onUnsnooze={unsnoozeChat}
            onOpenScheduled={() => setScheduledOpen(true)}
            className="w-full"
          />
          </div>
        </div>

        <div className={chatId ? "flex min-h-0 min-w-0" : "hidden min-h-0 min-w-0 md:flex"}>
          <div className="flex min-h-0 w-full flex-1 overflow-hidden md:bg-paper">
          <Conversation
            chat={activeChat}
            chatId={chatId}
            chatsLoading={chatsLoading}
            messages={mainMessages}
            loading={messagesLoading || Boolean(chatId && messagesChatId !== chatId)}
            loadingOlder={loadingOlder}
            hasMore={hasMore}
            error={messagesError}
            catalogError={chatsError}
            typingUsers={typingUsers}
            online={chatId ? Boolean(presence[chatId]) : false}
            source={activeSource}
            account={activeAccount}
            capabilities={activeCapabilities}
            uploadProgress={uploadProgressIn(null)}
            currentUserId={user?.id ?? ""}
            threadCounts={threadCounts}
            highlightMessageId={highlightMessageId}
            privateReplyDraft={
              pendingPrivateReply && pendingPrivateReply.chatId === chatId
                ? pendingPrivateReply.draft
                : null
            }
            onCancelPrivateReply={() => setPendingPrivateReply(null)}
            onBack={handleBack}
            onLoadOlder={loadOlder}
            onRetry={() => {
              void loadChats();
              setRefreshNonce((value) => value + 1);
            }}
            onSend={sendMessage}
            onSchedule={scheduleMessage}
            onSaveEdit={saveEdit}
            onDelete={deleteMessage}
            onReveal={revealMessage}
            onRetryMessage={retryMessage}
            onUpdated={updateMessage}
            onRemind={remindMessage}
            onTyping={sendTyping}
            onToggleDetails={() => {
              closeThread();
              setDetailsOpen((value) => !value);
            }}
            detailsOpen={detailsOpen}
            onOpenSources={() => router.push("/app/sources")}
            onReact={reactToMessage}
            onStar={starMessage}
            onPinMessage={pinMessage}
            onUnpinMessage={unpinMessage}
            onJumpToMessage={jumpToMessage}
            onOpenQuotedMessage={openQuotedMessage}
            onVotePoll={votePoll}
            onClosePoll={closePoll}
            onOpenThread={(message) => void openThread(message)}
            onCreatePoll={createPoll}
            onReplyPrivately={replyPrivately}
          />
          </div>
        </div>

        {rightOpen ? (
          <>
            <div
              aria-hidden="true"
              onClick={() => {
                closeThread();
                setDetailsOpen(false);
              }}
              className="fixed inset-0 z-30 bg-[color-mix(in_srgb,var(--color-backdrop)_35%,transparent)] xl:hidden"
            />
            <div className="contents xl:block xl:min-h-0 xl:overflow-hidden xl:border-l xl:border-rule xl:bg-paper [&>aside]:xl:h-full [&>aside]:xl:border-l-0">
            {threadParent && chatForDetails ? (
              <ThreadPanel
                chat={chatForDetails}
                parent={threadParent}
                messages={threadPanelMessages}
                loading={threadLoading}
                error={threadError}
                capabilities={activeCapabilities}
                source={activeSource}
                currentUserId={user?.id ?? ""}
                uploadProgress={uploadProgressIn(
                  messageThreadId(threadParent) ?? threadParent.id,
                )}
                onClose={closeThread}
                onSend={sendMessage}
                onSchedule={scheduleMessage}
                onSaveEdit={saveEdit}
                onDelete={deleteMessage}
                onReveal={revealMessage}
                onRetry={retryMessage}
                onUpdated={updateMessage}
                onReact={reactToMessage}
                onTyping={sendTyping}
                onVotePoll={votePoll}
                onClosePoll={closePoll}
                onReplyPrivately={replyPrivately}
                onOpenQuotedMessage={openQuotedMessage}
              />
            ) : detailsOpen && chatForDetails ? (
              <DetailsDrawer
                chat={chatForDetails}
                open={detailsOpen}
                onClose={() => setDetailsOpen(false)}
                onLock={lock}
                onManageSources={() => {
                  closeThread();
                  router.push("/app/sources");
                }}
                source={activeSource}
                account={activeAccount}
                capabilities={activeCapabilities}
                onUpdateChat={updateChat}
                onSetNotificationLevel={changeNotificationLevel}
                onExport={exportChat}
                onSnooze={snoozeChat}
                onUnsnooze={unsnoozeChat}
              />
            ) : null}
            </div>
          </>
        ) : null}
      </div>
      {!chatId ? <ShellDock unreadCount={unreadChats} /> : null}
      <ScheduledPanel
        open={scheduledOpen}
        onClose={() => setScheduledOpen(false)}
        onOpenChat={(id) => router.push(`/app/chat/${id}`)}
      />
      <p className="sr-only" aria-live="polite">
        {chatForDetails
          ? `${chatForDetails.title}, ${chatForDetails.unread_count} unread, last activity ${chatForDetails.last_message_at ? formatRelativeTime(chatForDetails.last_message_at) : "never"}.`
          : ""}
      </p>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        chats={chats}
      />
    </div>
  );
}
