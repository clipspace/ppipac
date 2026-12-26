"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { ControlRoom } from "@/components/control-room";
import { Conversation } from "@/components/conversation";
import { DetailsDrawer } from "@/components/details-drawer";
import { ScheduledPanel } from "@/components/scheduled-panel";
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
  mergeOlderMessages,
  replaceOptimistic,
  sortMessages,
  upsertMessage,
  withoutDeletedChats,
} from "@/lib/message-store";
import { useI18n } from "@/lib/i18n";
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
  buildCaptionRetryBody,
  buildRetryBody,
  canRetryMessage,
} from "@/lib/send-resilience";
import {
  playNotificationSound,
  shouldPlayNotificationSound,
} from "@/lib/notification-sound";
import { usePreferences } from "@/lib/use-preferences";
import { formatRelativeTime, messageSnippet } from "@/lib/format";
import { formatDueTime } from "@/lib/scheduling";
import type { RealtimeEvent } from "@/lib/ws";

interface WorkspaceProps {
  chatId: string | null;
  /** `?message=` target from a search result. */
  messageId?: string | null;
}

interface OutboxItem {
  chatId: string;
  body: BetaMessageCreate;
}

/** Upper bound for `/sync` cursor pagination so a broken cursor cannot loop. */
const MAX_SYNC_PAGES = 50;

function describeError(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

function stored(message: BetaMessage): Message {
  return message as Message;
}

function describeChatActionError(error: unknown): string {
  if (isApiError(error) && [404, 405, 501].includes(error.status)) {
    return "This server does not support conversation settings yet.";
  }
  return describeError(error);
}

export function Workspace({ chatId, messageId = null }: WorkspaceProps) {
  return (
    <ControlRoom>
      <WorkspaceBody chatId={chatId} messageId={messageId} />
    </ControlRoom>
  );
}

function WorkspaceBody({ chatId, messageId = null }: WorkspaceProps) {
  const { user, locked, lock } = useAuth();
  const { subscribe, readyCount, bridgeStatus } = useRealtime();
  const { accountForChat, capabilitiesForChat } = useConnections();
  const { pushToast } = useToast();
  const router = useRouter();
  const { t } = useI18n();
  const preferences = usePreferences();

  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(true);
  const [chatsError, setChatsError] = useState<Error | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [scheduledOpen, setScheduledOpen] = useState(false);

  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesChatId, setMessagesChatId] = useState<string | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<Error | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [presence, setPresence] = useState<Record<string, boolean>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
  const jumpAttemptRef = useRef<string | null>(null);

  const [threadParent, setThreadParent] = useState<Message | null>(null);
  const [threadMessages, setThreadMessages] = useState<Message[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<Error | null>(null);

  const outboxRef = useRef(new Map<string, OutboxItem>());
  const muteRequestsRef = useRef(
    new Map<
      string,
      { token: number; original: Chat; optimistic: Chat }
    >(),
  );
  const muteTokenRef = useRef(0);
  const syncSinceRef = useRef<string | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef(0);
  const previousReadyRef = useRef(0);
  const activeChatIdRef = useRef<string | null>(chatId);
  activeChatIdRef.current = chatId;
  const chatsRef = useRef<Chat[]>(chats);
  chatsRef.current = chats;
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  const threadParentRef = useRef<Message | null>(threadParent);
  threadParentRef.current = threadParent;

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
      setChatsLoading(true);
      setChatsError(null);
    }
    try {
      const response = await api.listChats({ include_snoozed: true });
      setChats(
        response.chats.map((chat) =>
          chat.id === activeChatIdRef.current
            ? { ...chat, unread_count: 0 }
            : chat,
        ),
      );
      syncSinceRef.current = new Date().toISOString();
      setChatsError(null);
    } catch (error) {
      if (!silent) setChatsError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      if (!silent) setChatsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChats();
  }, [loadChats]);

  // Snoozes expire on the client clock; re-render the list so a due chat
  // returns to the inbox without a round trip.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const syncChats = useCallback(async () => {
    let cursor: string = syncSinceRef.current ?? "";
    if (!cursor) return;
    try {
      for (let page = 0; page < MAX_SYNC_PAGES; page += 1) {
        const payload = await api.sync(cursor, { messages: false });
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
    setMessages([]);
    setMessagesChatId(chatId);
    setMessagesError(null);
    setMessagesLoading(true);
    setHasMore(false);
    setNextCursor(null);

    api
      .listMessages(chatId, { limit: 50 }, controller.signal)
      .then((page) => {
        if (cancelled) return;
        const sorted = sortMessages(page.messages);
        setMessages((current) => mergeOlderMessages(current, sorted));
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
        if (cancelled) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        setMessagesError(error instanceof Error ? error : new Error(String(error)));
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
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
        setMessages((current) =>
          mergeOlderMessages(current, [
            ...context.before,
            context.message,
            ...context.after,
          ]),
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
    setTyping(false);
    threadRequestRef.current += 1;
    setThreadParent(null);
    setThreadMessages([]);
    setThreadError(null);
    setThreadLoading(false);
  }, [chatId]);

  const loadOlder = useCallback(async () => {
    if (!chatId || !nextCursor || loadingOlder) return;
    const requestedChat = chatId;
    setLoadingOlder(true);
    try {
      const page = await api.listMessages(requestedChat, { before: nextCursor, limit: 50 });
      if (activeChatIdRef.current !== requestedChat) return;
      setMessages((current) => mergeOlderMessages(current, page.messages));
      setHasMore(page.has_more);
      setNextCursor(page.next_cursor);
    } catch (error) {
      pushToast({ message: describeError(error), tone: "error" });
    } finally {
      setLoadingOlder(false);
    }
  }, [chatId, nextCursor, loadingOlder, pushToast]);

  const deliver = useCallback(
    async (temporaryId: string, chatIdValue: string, body: BetaMessageCreate) => {
      try {
        const saved = await api.sendMessage(chatIdValue, body);
        outboxRef.current.delete(temporaryId);
        setMessages((current) => {
          if (activeChatIdRef.current !== chatIdValue) return current;
          return replaceOptimistic(current, temporaryId, saved);
        });
        const openThreadId = threadParentRef.current
          ? messageThreadId(threadParentRef.current)
          : null;
        if (saved.thread_id && openThreadId && saved.thread_id === openThreadId) {
          setThreadMessages((current) =>
            replaceOptimistic(current, temporaryId, saved),
          );
        }
        setPreviews((current) => ({
          ...current,
          [chatIdValue]: messageSnippet(saved),
        }));
        setChats((current) =>
          current.map((chat) =>
            chat.id === chatIdValue
              ? {
                  ...chat,
                  last_message_at: saved.timestamp,
                  unread_count:
                    activeChatIdRef.current === chatIdValue ? 0 : chat.unread_count,
                }
              : chat,
          ),
        );
      } catch (error) {
        if (isApiError(error) && error.status === 401) return;
        const code = isApiError(error)
          ? error.code || error.kind
          : "network_error";
        const metadata = {
          send_error: {
            code,
            message: "",
            at: new Date().toISOString(),
          },
        };
        setMessages((current) =>
          activeChatIdRef.current === chatIdValue
            ? markOptimisticFailed(current, temporaryId, metadata)
            : current,
        );
        setThreadMessages((current) =>
          threadParentRef.current
            ? markOptimisticFailed(current, temporaryId, metadata)
            : current,
        );
        setPreviews((current) => ({
          ...current,
          [chatIdValue]: "Message not sent",
        }));
        pushToast({
          message: `${t("composer.messageNotSent")} You can retry from the message.`,
          tone: "error",
        });
      }
    },
    [pushToast, t],
  );

  const sendMessage = useCallback(
    async (input: ComposerSendInput): Promise<boolean> => {
      if (!chatId || !user || locked) return false;

      let mediaRef: MediaRef | null = null;
      if (input.file) {
        try {
          mediaRef = await api.uploadMedia(input.file, {
            kind: input.kind ?? mediaKindForFile(input.file),
            viewOnce: input.viewOnce,
            onProgress: input.onProgress,
          });
        } catch (error) {
          if (isApiError(error) && error.status === 401) return false;
          pushToast({ message: describeError(error), tone: "error" });
          return false;
        }
      }

        const text = input.text.trim();
      const threadId = input.threadId ?? null;
      const clientId = crypto.randomUUID();
      const common = {
        client_id: clientId,
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
        ...(input.viewOnce ? { view_once: true } : {}),
        ...(threadId ? { thread_id: threadId } : {}),
        ...(input.mentions && input.mentions.length > 0
          ? { mentions: input.mentions }
          : {}),
        ...(input.mentionAll ? { mention_all: true } : {}),
      };
      const body: BetaMessageCreate = mediaRef
        ? {
            media_ids: [mediaRef.id],
            ...(text ? { text } : {}),
            ...common,
          }
        : { text, ...common };

      const temporaryId = `local:${crypto.randomUUID()}`;
      const optimistic: BetaMessage = {
        id: temporaryId,
        chat_id: chatId,
        client_id: clientId,
        sender_id: user.id,
        direction: "outgoing",
        kind: mediaRef?.kind ?? "text",
        text: text || null,
        media: mediaRef,
        timestamp: new Date().toISOString(),
        edited_at: null,
        deleted: false,
        deleted_at: null,
        deleted_reason: null,
        view_once: input.viewOnce,
        viewed_at: null,
        reply_to: input.replyTo,
        reactions: [],
        status: "pending",
        raw_metadata: null,
        // Contracts may not list "sms" in Message["source"] yet; the client
        // keeps the wider ChatSource union until the contract update lands.
        source: activeSource as BetaMessage["source"],
        account_id: activeAccount?.id ?? null,
        ...(threadId ? { thread_id: threadId } : {}),
        ...(input.mentions && input.mentions.length > 0
          ? { pending_mentions: [...input.mentions] }
          : {}),
        ...(input.mentionAll ? { pending_mention_all: true } : {}),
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
      setPreviews((current) => ({ ...current, [chatId]: messageSnippet(optimistic) }));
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
      outboxRef.current.set(temporaryId, { chatId, body });
      void deliver(temporaryId, chatId, body);
      return true;
    },
    [activeAccount?.id, activeSource, chatId, deliver, locked, pushToast, user],
  );

  const scheduleMessage = useCallback(
    async (input: ComposerSendInput, at: Date): Promise<boolean> => {
      if (!chatId || !user || locked) return false;

      let mediaRef: MediaRef | null = null;
      if (input.file) {
        try {
          mediaRef = await api.uploadMedia(input.file, {
            kind: input.kind ?? mediaKindForFile(input.file),
            viewOnce: input.viewOnce,
            onProgress: input.onProgress,
          });
        } catch (error) {
          if (isApiError(error) && error.status === 401) return false;
          pushToast({ message: describeError(error), tone: "error" });
          return false;
        }
      }

      const text = input.text.trim();
      try {
        const scheduled = await api.scheduleMessage({
          chat_id: chatId,
          ...(text ? { text } : {}),
          ...(mediaRef ? { media_ids: [mediaRef.id] } : {}),
          ...(input.replyTo ? { reply_to: input.replyTo } : {}),
          ...(input.threadId ? { thread_id: input.threadId } : {}),
          ...(input.mentions && input.mentions.length > 0
            ? { mentions: input.mentions }
            : {}),
          ...(input.mentionAll ? { mention_all: true } : {}),
          send_at: at.toISOString(),
          // Scopes the queued row to this compose action.
          idempotency_key: crypto.randomUUID(),
        });
        pushToast({
          message: `Scheduled for ${formatDueTime(scheduled.send_at)}.`,
          tone: "success",
          action: {
            label: "View scheduled",
            onClick: () => setScheduledOpen(true),
          },
        });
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
        throw new Error(describeError(error));
      }
    },
    [pushToast],
  );

  const retryMessage = useCallback(
    (message: Message) => {
      const item = outboxRef.current.get(message.id);
      if (item) {
        setMessages((current) => markOptimisticPending(current, message.id));
        setThreadMessages((current) => markOptimisticPending(current, message.id));
        void deliver(message.id, item.chatId, item.body);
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
      setMessages((current) => markOptimisticPending(current, message.id));
      setThreadMessages((current) => markOptimisticPending(current, message.id));
      void deliver(message.id, message.chat_id, body);
    },
    [deliver, pushToast, t],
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
        throw new Error(describeError(error));
      }
    },
    [],
  );

  const deleteMessage = useCallback(
    async (message: Message, forEveryone: boolean) => {
      if (isOptimisticId(message.id)) {
        outboxRef.current.delete(message.id);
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
        throw new Error(describeError(error));
      }
    },
    [pushToast],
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
        throw new Error(describeError(error));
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
        throw new Error(describeError(error));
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
        throw new Error(describeError(error));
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
        throw new Error(describeError(error));
      }
    },
    [pushToast, refreshChatSummary, updateMessage],
  );

  const applyPoll = useCallback(
    (message: Message, poll: Poll) => {
      updateMessage({ ...(message as BetaMessage), poll } as Message);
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
        throw new Error(describeError(error));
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
        throw new Error(describeError(error));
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
        throw new Error(describeError(error));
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
        setThreadMessages((current) => {
          const seeded = current.filter(
            (entry) => messageThreadId(entry) === threadId,
          );
          return mergeOlderMessages(seeded, replies);
        });
        // Keep the main store in sync for counts/reactions without changing the
        // main timeline view (thread replies are filtered out of display).
        setMessages((current) => mergeOlderMessages(current, replies));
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
        throw new Error(describeChatActionError(error));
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
        throw new Error(describeChatActionError(error));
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
          const message = event.data.message;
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
            setMessages((current) => upsertMessage(current, message));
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
                names:
                  displayName &&
                  displayName.toLowerCase() !== sourceLabel.toLowerCase()
                    ? [displayName]
                    : [],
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
          const message = event.data.message;
          if (message.chat_id === chatId) {
            setMessages((current) => upsertMessage(current, message));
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
          if (event.data.user_id === user?.id) break;
          setTyping(event.data.is_typing);
          if (typingTimerRef.current !== null) {
            window.clearTimeout(typingTimerRef.current);
            typingTimerRef.current = null;
          }
          if (event.data.is_typing) {
            typingTimerRef.current = window.setTimeout(() => setTyping(false), 4500);
          }
          break;
        }
        case "poll.updated": {
          const data = event.data;
          const updated = data.message;
          if (updated) {
            if (updated.chat_id === chatId) updateMessage(updated);
            return;
          }
          if (!data.message_id || !data.poll) return;
          const current = messagesRef.current.find(
            (message) => message.id === data.message_id,
          );
          if (current) applyPoll(current, data.poll);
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
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
    };
  }, []);

  const chatForDetails = activeChat;

  function handleBack() {
    closeThread();
    router.push("/app");
  }

  const rightOpen = Boolean(threadParent) || Boolean(detailsOpen && chatForDetails);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Conversations</h1>

      <div
        className={`grid min-h-0 flex-1 md:grid-cols-[18.75rem_minmax(0,1fr)] ${
          rightOpen
            ? "xl:grid-cols-[20rem_minmax(0,1fr)_22rem]"
            : "xl:grid-cols-[20rem_minmax(0,1fr)]"
        }`}
      >
        <div className={chatId ? "hidden min-h-0 md:flex" : "flex min-h-0"}>
          <ChatList
            chats={chats}
            loading={chatsLoading}
            error={chatsError}
            activeId={chatId}
            previews={previews}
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

        <div className={chatId ? "flex min-h-0" : "hidden min-h-0 md:flex"}>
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
            typing={Boolean(typing)}
            online={chatId ? Boolean(presence[chatId]) : false}
            source={activeSource}
            account={activeAccount}
            capabilities={activeCapabilities}
            currentUserId={user?.id ?? ""}
            threadCounts={threadCounts}
            highlightMessageId={highlightMessageId}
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
            onVotePoll={votePoll}
            onClosePoll={closePoll}
            onOpenThread={(message) => void openThread(message)}
            onCreatePoll={createPoll}
          />
        </div>

        {rightOpen ? (
          <>
            <div
              aria-hidden="true"
              onClick={() => {
                closeThread();
                setDetailsOpen(false);
              }}
              className="fixed inset-0 z-30 bg-[color-mix(in_srgb,#0a120c_30%,transparent)] xl:hidden"
            />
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
          </>
        ) : null}
      </div>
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
