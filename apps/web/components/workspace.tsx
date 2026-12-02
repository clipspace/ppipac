"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chat, MediaRef, Message, MessageCreate } from "@ppipac/contracts";

import { ChatList } from "@/components/chat-list";
import { ComposerSendInput } from "@/components/composer";
import { ControlRoom, useControlRoom } from "@/components/control-room";
import { Conversation } from "@/components/conversation";
import { DetailsDrawer } from "@/components/details-drawer";
import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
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
} from "@/lib/message-store";
import { formatRelativeTime, messageSnippet } from "@/lib/format";
import type { RealtimeEvent } from "@/lib/ws";

interface WorkspaceProps {
  chatId: string | null;
}

interface OutboxItem {
  chatId: string;
  body: MessageCreate;
}

function describeError(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export function Workspace({ chatId }: WorkspaceProps) {
  return (
    <ControlRoom>
      <WorkspaceBody chatId={chatId} />
    </ControlRoom>
  );
}

function WorkspaceBody({ chatId }: WorkspaceProps) {
  const { user, locked, lock } = useAuth();
  const { subscribe, readyCount } = useRealtime();
  const { openWhatsApp } = useControlRoom();
  const { pushToast } = useToast();
  const router = useRouter();

  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(true);
  const [chatsError, setChatsError] = useState<Error | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});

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

  const outboxRef = useRef(new Map<string, OutboxItem>());
  const typingTimerRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef(0);
  const previousReadyRef = useRef(0);
  const activeChatIdRef = useRef<string | null>(chatId);
  activeChatIdRef.current = chatId;
  const chatsRef = useRef<Chat[]>(chats);
  chatsRef.current = chats;
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;

  const activeChat = useMemo(
    () => chats.find((chat) => chat.id === chatId) ?? null,
    [chats, chatId],
  );

  const loadChats = useCallback(async (silent = false) => {
    if (!silent) {
      setChatsLoading(true);
      setChatsError(null);
    }
    try {
      const response = await api.listChats();
      setChats(
        response.chats.map((chat) =>
          chat.id === activeChatIdRef.current
            ? { ...chat, unread_count: 0 }
            : chat,
        ),
      );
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

  // Refresh stale state after a WebSocket reconnect. The first ready event is
  // the initial connection, not a reconnect.
  useEffect(() => {
    if (readyCount <= previousReadyRef.current) return;
    const isReconnect = previousReadyRef.current > 0;
    previousReadyRef.current = readyCount;
    if (isReconnect) {
      setRefreshNonce((value) => value + 1);
      void loadChats(true);
    }
  }, [readyCount, loadChats]);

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
    async (temporaryId: string, chatIdValue: string, body: MessageCreate) => {
      try {
        const saved = await api.sendMessage(chatIdValue, body);
        outboxRef.current.delete(temporaryId);
        setMessages((current) => {
          if (activeChatIdRef.current !== chatIdValue) return current;
          return replaceOptimistic(current, temporaryId, saved);
        });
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
        setMessages((current) =>
          activeChatIdRef.current === chatIdValue
            ? markOptimisticFailed(current, temporaryId)
            : current,
        );
        setPreviews((current) => ({
          ...current,
          [chatIdValue]: "Message not sent",
        }));
        pushToast({
          message: `${describeError(error)} You can retry from the message.`,
          tone: "error",
        });
      }
    },
    [pushToast],
  );

  const sendMessage = useCallback(
    async (input: ComposerSendInput): Promise<boolean> => {
      if (!chatId || !user || locked) return false;

      let mediaRef: MediaRef | null = null;
      if (input.file) {
        try {
          mediaRef = await api.uploadMedia(input.file, {
            kind: mediaKindForFile(input.file),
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
      const common = {
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
        ...(input.viewOnce ? { view_once: true } : {}),
      };
      const body: MessageCreate = mediaRef
        ? {
            media_ids: [mediaRef.id],
            ...(text ? { text } : {}),
            ...common,
          }
        : { text, ...common };

      const temporaryId = `local:${crypto.randomUUID()}`;
      const optimistic: Message = {
        id: temporaryId,
        chat_id: chatId,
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
      };

      setMessages((current) =>
        activeChatIdRef.current === chatId
          ? upsertMessage(current, optimistic)
          : current,
      );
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
    [chatId, deliver, locked, pushToast, user],
  );

  const retryMessage = useCallback(
    (message: Message) => {
      const item = outboxRef.current.get(message.id);
      if (!item) {
        pushToast({ message: "That message has no retry data.", tone: "error" });
        return;
      }
      setMessages((current) => markOptimisticPending(current, message.id));
      void deliver(message.id, item.chatId, item.body);
    },
    [deliver, pushToast],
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
        setMessages((current) => current.filter((item) => item.id !== message.id));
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
        pushToast({ message: "Archived content revealed.", tone: "success" });
      } catch (error) {
        throw new Error(describeError(error));
      }
    },
    [pushToast],
  );

  const updateMessage = useCallback((message: Message) => {
    setMessages((current) => upsertMessage(current, message));
  }, []);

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
          break;
        }
        case "message.updated": {
          const message = event.data.message;
          if (message.chat_id === chatId) {
            setMessages((current) => upsertMessage(current, message));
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
        case "receipt": {
          if (event.data.chat_id === chatId) {
            setMessages((current) =>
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
        default:
          break;
      }
    });
  }, [subscribe, chatId, markRead, loadChats, user?.id]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
    };
  }, []);

  const chatForDetails = activeChat;

  function handleBack() {
    router.push("/app");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Conversations</h1>

      <div
        className={`grid min-h-0 flex-1 md:grid-cols-[18.75rem_minmax(0,1fr)] ${
          detailsOpen && chatForDetails
            ? "xl:grid-cols-[20rem_minmax(0,1fr)_18.75rem]"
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
            onRetry={() => void loadChats()}
            onOpenWhatsApp={openWhatsApp}
            className="w-full"
          />
        </div>

        <div className={chatId ? "flex min-h-0" : "hidden min-h-0 md:flex"}>
          <Conversation
            chat={activeChat}
            chatId={chatId}
            chatsLoading={chatsLoading}
            messages={messagesChatId === chatId ? messages : []}
            loading={messagesLoading || Boolean(chatId && messagesChatId !== chatId)}
            loadingOlder={loadingOlder}
            hasMore={hasMore}
            error={messagesError}
            catalogError={chatsError}
            typing={Boolean(typing)}
            online={chatId ? Boolean(presence[chatId]) : false}
            onBack={handleBack}
            onLoadOlder={loadOlder}
            onRetry={() => {
              void loadChats();
              setRefreshNonce((value) => value + 1);
            }}
            onSend={sendMessage}
            onSaveEdit={saveEdit}
            onDelete={deleteMessage}
            onReveal={revealMessage}
            onRetryMessage={retryMessage}
            onUpdated={updateMessage}
            onTyping={sendTyping}
            onToggleDetails={() => setDetailsOpen((value) => !value)}
            detailsOpen={detailsOpen}
            onOpenWhatsApp={openWhatsApp}
          />
        </div>

        {detailsOpen && chatForDetails ? (
          <>
            <div
              aria-hidden="true"
              onClick={() => setDetailsOpen(false)}
              className="fixed inset-0 z-30 bg-[color-mix(in_srgb,#0a120c_30%,transparent)] xl:hidden"
            />
            <DetailsDrawer
              chat={chatForDetails}
              open={detailsOpen}
              onClose={() => setDetailsOpen(false)}
              onLock={lock}
              onOpenWhatsApp={openWhatsApp}
            />
          </>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {chatForDetails
          ? `${chatForDetails.title}, ${chatForDetails.unread_count} unread, last activity ${chatForDetails.last_message_at ? formatRelativeTime(chatForDetails.last_message_at) : "never"}.`
          : ""}
      </p>
    </div>
  );
}
