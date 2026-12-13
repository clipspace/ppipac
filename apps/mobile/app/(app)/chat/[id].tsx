import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { MessagePage } from "@ppipac/contracts";
import * as Clipboard from "expo-clipboard";

import { Composer } from "@/components/composer";
import { DetailsSheet } from "@/components/details-sheet";
import { ChatAvatar } from "@/components/chat-avatar";
import { MessageActionsSheet } from "@/components/message-actions-sheet";
import { MessageRow } from "@/components/message-row";
import { PollComposer } from "@/components/poll-composer";
import { ScheduleSheet } from "@/components/schedule-sheet";
import { ThreadSheet } from "@/components/thread-sheet";
import { TypingDots } from "@/components/typing-indicator";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError, isUnsupported } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  accountForChat,
  applyPollVote,
  canCreateNativePoll,
  canCreatePoll,
  capabilitiesForChat,
  sourceLabel,
  supports,
  threadReplies,
  toggleReaction,
} from "@/lib/beta";
import {
  buildConversationItems,
  messageMap,
  type ConversationItem,
} from "@/lib/conversation";
import { tapLight } from "@/lib/haptics";
import {
  applyMessageToChats,
  insertMessage,
  isHeadStale,
  mergeMessages,
  patchMessage,
  readMessagePages,
  replaceOptimistic,
  type MessagePages,
} from "@/lib/message-cache";
import {
  queryClient,
  queryKeys,
  useCachedData,
} from "@/lib/query";
import { setActiveChatForNotifications } from "@/lib/push";
import { useAccounts, useSources } from "@/lib/use-beta";
import { useRealtime, useTyping } from "@/lib/realtime";
import { updateChat } from "@/lib/sync";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { colors, fonts } from "@/lib/theme";
import type {
  BetaChat,
  BetaMessage,
  BetaMessageCreate,
  BetaMessagePage,
  ChatRow,
  Poll,
  PollCreate,
} from "@/lib/types";
import { formatFullTimestamp, messageSnippet } from "@/lib/format";
import { formatDueTime } from "@/lib/scheduling";
import { useDraft } from "@/lib/local-prefs";
import { usePreferences } from "@/lib/use-preferences";

function optimisticMessage(
  chatId: string,
  body: BetaMessageCreate,
  userId: string,
  chat?: BetaChat | null,
): BetaMessage {
  const timestamp = new Date().toISOString();
  return {
    id: `local:${Date.now()}:${Math.round(Math.random() * 1_000_000)}`,
    chat_id: chatId,
    sender_id: userId,
    direction: "outgoing",
    kind: body.media_ids && body.media_ids.length > 0 ? "image" : "text",
    text: body.text ?? null,
    media: null,
    timestamp,
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: Boolean(body.view_once),
    viewed_at: null,
    reply_to: body.reply_to ?? null,
    reactions: [],
    status: "pending",
    raw_metadata: null,
    poll: null,
    thread_id: body.thread_id ?? null,
    source: chat?.source,
    account_id: chat?.account_id ?? null,
    transcript: null,
  };
}

function DaySeparator({ label }: { label: string }) {
  return (
    <View style={styles.day}>
      <View style={styles.dayRule} />
      <AppText variant="micro" style={styles.dayLabel}>
        {label}
      </AppText>
      <View style={styles.dayRule} />
    </View>
  );
}

function MessageSkeleton() {
  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading messages">
      {[0.8, 0.55, 0.7, 0.45, 0.62].map((width, index) => (
        <View key={index} style={styles.skeletonRow}>
          <View style={[styles.skeletonLine, { width: `${width * 100}%` }]} />
          <View style={[styles.skeletonLine, styles.skeletonThin, { width: "30%" }]} />
        </View>
      ))}
    </View>
  );
}

export default function ConversationScreen() {
  const { id, message: jumpId } = useLocalSearchParams<{
    id: string;
    message?: string;
  }>();
  const chatId = typeof id === "string" ? id : "";
  const jumpToMessageId = typeof jumpId === "string" ? jumpId : null;
  const router = useRouter();
  const auth = useAuth();
  const realtime = useRealtime();
  const { accounts } = useAccounts();
  const { sources } = useSources();
  const { draft, setDraft } = useDraft(chatId);
  const preferences = usePreferences();
  const confirmReveal = preferences["archive.confirm_reveal"] !== false;
  const listRef = useRef<FlashListRef<ConversationItem>>(null);
  /** Android needs the IME height by hand; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();
  const [replyTo, setReplyTo] = useState<BetaMessage | null>(null);
  const [editing, setEditing] = useState<BetaMessage | null>(null);
  const [actionMessage, setActionMessage] = useState<BetaMessage | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [pollBusyId, setPollBusyId] = useState<string | null>(null);
  const [threadRoot, setThreadRoot] = useState<BetaMessage | null>(null);
  const [threadList, setThreadList] = useState<BetaMessage[]>([]);
  const [threadSending, setThreadSending] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [jumpMessages, setJumpMessages] = useState<BetaMessage[]>([]);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const jumpAttempt = useRef<string | null>(null);
  const [scheduledFor, setScheduledFor] = useState<string | null>(null);
  const [remindTarget, setRemindTarget] = useState<BetaMessage | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSent = useRef(false);
  const readSent = useRef(false);
  const focusedRef = useRef(false);

  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const row = rows?.find((item) => item.chat.id === chatId);

  const chatQuery = useQuery({
    queryKey: queryKeys.chat(chatId),
    queryFn: () => api.chat(chatId),
    enabled: Boolean(chatId) && !row,
    staleTime: 60_000,
  });

  const chat: BetaChat | null = row?.chat ?? chatQuery.data ?? null;
  const chatTitle = chat?.title ?? "Conversation";
  const capabilities = capabilitiesForChat(chat, accounts, sources);
  const account = accountForChat(chat, accounts);
  // Members power the composer's `@` list and turn mention tokens into names.
  const participantsQuery = useQuery({
    queryKey: ["chat-participants", chatId],
    queryFn: () => api.chatParticipants(chatId),
    enabled:
      Boolean(chatId) &&
      chat?.kind === "group" &&
      supports(capabilities, "mentions"),
    staleTime: 5 * 60_000,
  });
  // The server only creates a native poll when a real bridge account owns the
  // chat; legacy WhatsApp chats fall back to a local ppipac poll.
  const nativePoll = canCreateNativePoll(capabilities, account);
  const typing = useTyping(chatId);
  const online = capabilities.presence ? (realtime.presence[chatId] ?? false) : false;

  const messagesQuery = useInfiniteQuery<
    BetaMessagePage,
    Error,
    { pages: BetaMessagePage[]; pageParams: (string | null)[] },
    readonly unknown[],
    string | null
  >({
    queryKey: queryKeys.messages(chatId),
    queryFn: ({ pageParam }) =>
      api.messages(chatId, { before: pageParam, limit: 50 }),
    initialPageParam: null,
    getNextPageParam: (last) =>
      last.has_more && last.next_cursor ? last.next_cursor : undefined,
    enabled: Boolean(chatId) && auth.status === "unlocked",
    staleTime: Infinity,
    refetchOnMount: false,
    retry: (count, cause) => {
      if (cause instanceof Error && count < 1) return true;
      return false;
    },
  });

  /**
   * The cached log is never refetched wholesale. When the inbox knows about a
   * newer message than the cache (a cold start, or a bridge that was offline),
   * pull just the newest page and merge it in, so the thread catches up without
   * losing the older pages the user can still scroll back to.
   */
  const headFetchRef = useRef<string | null>(null);
  const staleHead = isHeadStale(messagesQuery.data, row);
  useEffect(() => {
    if (!chatId || auth.status !== "unlocked" || !staleHead) return;
    const key = `${chatId}:${row?.last_message?.timestamp ?? ""}:${
      row?.chat.last_message_at ?? ""
    }`;
    if (headFetchRef.current === key) return;
    headFetchRef.current = key;
    void api
      .messages(chatId, { limit: 50 })
      .then((page) => {
        queryClient.setQueryData<MessagePages>(
          queryKeys.messages(chatId),
          (current) =>
            current ? mergeMessages(current, page.messages) : current,
        );
      })
      .catch(() => {
        // Try again the next time the row moves; no error banner for a head
        // refresh that the websocket will usually cover anyway.
        headFetchRef.current = null;
      });
  }, [auth.status, chatId, row, staleHead]);

  const flatMessages = useMemo(
    () => messagesQuery.data?.pages.flatMap((page) => page.messages) ?? [],
    [messagesQuery.data],
  );
  // A search jump can land outside the newest page. Merge the context window
  // without disturbing the paging cache so older pages still load normally.
  const mergedMessages = useMemo(() => {
    if (jumpMessages.length === 0) return flatMessages;
    const map = new Map<string, BetaMessage>();
    for (const message of [...jumpMessages, ...flatMessages]) {
      map.set(message.id, message);
    }
    return [...map.values()].sort((left, right) => {
      const leftTime = new Date(left.timestamp).getTime();
      const rightTime = new Date(right.timestamp).getTime();
      return rightTime - leftTime;
    });
  }, [flatMessages, jumpMessages]);
  const visibleMessages = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return mergedMessages;
    return mergedMessages.filter((message) =>
      [message.text ?? "", messageSnippet(message), message.transcript ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [mergedMessages, search]);
  const replies = useMemo(() => messageMap(mergedMessages), [mergedMessages]);
  const items = useMemo(() => buildConversationItems(visibleMessages), [visibleMessages]);

  // Open at a search result: load a context window when the target is not in
  // the newest page, then highlight it briefly.
  useEffect(() => {
    if (!chatId || !jumpToMessageId) return;
    if (jumpMessages.some((message) => message.id === jumpToMessageId)) return;
    if (flatMessages.some((message) => message.id === jumpToMessageId)) {
      setHighlightId(jumpToMessageId);
      return;
    }
    if (jumpAttempt.current === jumpToMessageId) return;
    jumpAttempt.current = jumpToMessageId;
    let cancelled = false;
    api
      .messageContext(jumpToMessageId, 25, 25)
      .then((context) => {
        if (cancelled) return;
        setJumpMessages([...context.before, context.message, ...context.after]);
        setHighlightId(jumpToMessageId);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(describeError(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [chatId, flatMessages, jumpMessages, jumpToMessageId]);

  useEffect(() => {
    if (!highlightId) return;
    const index = items.findIndex(
      (item) => item.kind === "message" && item.message.id === highlightId,
    );
    if (index < 0) return;
    const handle = setTimeout(() => {
      listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
    }, 80);
    return () => clearTimeout(handle);
  }, [highlightId, items]);

  useEffect(() => {
    if (!highlightId) return;
    const handle = setTimeout(() => setHighlightId(null), 3200);
    return () => clearTimeout(handle);
  }, [highlightId]);
  const threadCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const message of flatMessages) {
      if (!message.thread_id) continue;
      counts.set(message.thread_id, (counts.get(message.thread_id) ?? 0) + 1);
    }
    return counts;
  }, [flatMessages]);

  const sendRead = useCallback(() => {
    if (!capabilities.read_receipts) return;
    void api
      .markRead(chatId)
      .then(() => {
        const list = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
        if (list) {
          queryClient.setQueryData(
            queryKeys.chats,
            list.map((item) =>
              item.chat.id === chatId
                ? { ...item, chat: { ...item.chat, unread_count: 0 } }
                : item,
            ),
          );
        }
        const cachedChat = queryClient.getQueryData<BetaChat>(queryKeys.chat(chatId));
        if (cachedChat) {
          queryClient.setQueryData(queryKeys.chat(chatId), {
            ...cachedChat,
            unread_count: 0,
          });
        }
      })
      .catch(() => {});
  }, [capabilities.read_receipts, chatId]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      realtime.setActiveChat(chatId);
      setActiveChatForNotifications(chatId);
      if (!readSent.current) {
        readSent.current = true;
        sendRead();
      }
      return () => {
        focusedRef.current = false;
        realtime.setActiveChat(null);
        setActiveChatForNotifications(null);
      };
    }, [chatId, realtime, sendRead]),
  );

  useEffect(() => {
    let backgrounded = false;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background" || next === "inactive") {
        backgrounded = true;
        return;
      }
      if (next === "active" && backgrounded) {
        backgrounded = false;
        if (focusedRef.current) sendRead();
      }
    });
    return () => subscription.remove();
  }, [sendRead]);

  useEffect(() => {
    return () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (typingSent.current) void api.sendTyping(chatId, false).catch(() => {});
      typingSent.current = false;
    };
  }, [chatId]);

  const onTyping = useCallback(() => {
    if (!capabilities.typing) return;
    if (!typingSent.current) {
      typingSent.current = true;
      void api.sendTyping(chatId, true).catch(() => {});
    }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      typingSent.current = false;
      void api.sendTyping(chatId, false).catch(() => {});
    }, 1_500);
  }, [capabilities.typing, chatId]);

  const rememberChatMessage = useCallback(
    (message: BetaMessage) => {
      const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
      queryClient.setQueryData(
        queryKeys.chats,
        applyMessageToChats(current, message, chatId),
      );
    },
    [chatId],
  );

  const send = useCallback(
    (body: BetaMessageCreate) => {
      setError(null);
      setScheduledFor(null);
      const temp = optimisticMessage(chatId, body, auth.user?.id ?? "", chat);
      const cache = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (cache) {
        queryClient.setQueryData(queryKeys.messages(chatId), insertMessage(cache, temp));
      } else {
        queryClient.setQueryData(queryKeys.messages(chatId), {
          pages: [{ messages: [temp], has_more: false, next_cursor: null }],
          pageParams: [null],
        });
      }
      rememberChatMessage(temp);
      tapLight();
      requestAnimationFrame(() => {
        // Offset 0 is the visual bottom of the inverted list (newest first),
        // but FlashList v2 keeps an anchor to the previous first row by default
        // and scrolls the just-inserted bubble off-screen. `scrollToIndex`
        // pauses that offset correction. Animate only if we are not already
        // sitting at the bottom, so a pinned chat does not jitter.
        const atBottom = listRef.current?.getAbsoluteLastScrollOffset() === 0;
        void listRef.current?.scrollToIndex({
          index: 0,
          animated: !atBottom,
        });
      });

      // The composer awaits each body of a photo batch, so returning the
      // request keeps a multi-photo send in the order it was picked.
      return api
        .sendMessage(chatId, body)
        .then((saved) => {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (data) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              replaceOptimistic(data, temp.id, saved),
            );
          }
          rememberChatMessage(saved);
        })
        .catch((cause: unknown) => {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (data) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              patchMessage(data, temp.id, { status: "failed" }),
            );
          }
          setError(describeError(cause));
        });
    },
    [auth.user?.id, chat, chatId, rememberChatMessage],
  );

  const schedule = useCallback(
    (body: BetaMessageCreate, at: Date) => {
      setError(null);
      setScheduledFor(null);
      // A photo batch is queued one row per photo, so return the request and
      // let the composer await it in pick order.
      return api
        .scheduleMessage({
          chat_id: chatId,
          ...(body.text ? { text: body.text } : {}),
          ...(body.media_ids ? { media_ids: body.media_ids } : {}),
          ...(body.reply_to ? { reply_to: body.reply_to } : {}),
          ...(body.thread_id ? { thread_id: body.thread_id } : {}),
          send_at: at.toISOString(),
          // Scopes the queued row to this compose action.
          idempotency_key: `${chatId}:${Date.now()}:${Math.random()
            .toString(36)
            .slice(2)}`,
        })
        .then((scheduled) => {
          tapLight();
          setScheduledFor(scheduled.send_at);
          setReplyTo(null);
        })
        .catch((cause: unknown) => {
          setError(
            isUnsupported(cause)
              ? "This server does not support scheduled messages."
              : describeError(cause),
          );
        });
    },
    [chatId],
  );

  const remindMessageFor = useCallback(
    async (message: BetaMessage, at: Date) => {
      try {
        await api.remindMessage(message.id, at.toISOString());
        tapLight();
      } catch (cause) {
        throw new Error(
          isUnsupported(cause)
            ? "This server does not support reminders."
            : describeError(cause),
        );
      }
    },
    [],
  );

  const retry = useCallback(
    (message: BetaMessage) => {
      if (!message.id.startsWith("local:")) return;
      setError(null);
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, { status: "pending" }),
        );
      }
      const body = {
        ...(message.text ? { text: message.text } : {}),
        ...(message.media ? { media_ids: [message.media.id] } : {}),
        ...(message.reply_to ? { reply_to: message.reply_to } : {}),
        ...(message.thread_id ? { thread_id: message.thread_id } : {}),
        ...(message.view_once ? { view_once: true } : {}),
      } as BetaMessageCreate;

      void api
        .sendMessage(chatId, body)
        .then((saved) => {
          const current = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (current) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              replaceOptimistic(current, message.id, saved),
            );
          }
          rememberChatMessage(saved);
        })
        .catch((cause: unknown) => {
          const current = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (current) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              patchMessage(current, message.id, { status: "failed" }),
            );
          }
          setError(describeError(cause));
        });
    },
    [chatId, rememberChatMessage],
  );

  const submitEdit = useCallback(
    (text: string) => {
      if (!editing) return;
      const target = editing;
      setEditing(null);
      setError(null);
      void api
        .editMessage(target.id, { text })
        .then((saved) => {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (data) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              patchMessage(data, target.id, saved),
            );
          }
        })
        .catch((cause: unknown) => setError(describeError(cause)));
    },
    [chatId, editing],
  );

  const deleteMessage = useCallback(
    async (message: BetaMessage, forEveryone: boolean) => {
      const saved = await api.deleteMessage(message.id, forEveryone);
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, saved),
        );
      }
      rememberChatMessage(saved);
    },
    [chatId, rememberChatMessage],
  );

  const revealMessage = useCallback(
    async (message: BetaMessage) => {
      const saved = await api.revealMessage(message.id);
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, saved),
        );
      }
      rememberChatMessage(saved);
    },
    [chatId, rememberChatMessage],
  );

  const markViewed = useCallback(
    (message: BetaMessage) => {
      const stamp = new Date().toISOString();
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, { viewed_at: stamp }),
        );
      }
      void api.markViewed(message.id).catch((cause: unknown) => {
        setError(describeError(cause));
      });
    },
    [chatId],
  );

  const openChatDetails = useCallback(() => setDetailsOpen(true), []);

  const patchInCache = useCallback(
    (message: BetaMessage) => {
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, message),
        );
      }
      rememberChatMessage(message);
    },
    [chatId, rememberChatMessage],
  );

  const createPoll = useCallback(
    async (poll: PollCreate) => {
      const saved = await api.createPoll(chatId, poll);
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(queryKeys.messages(chatId), insertMessage(data, saved));
      }
      rememberChatMessage(saved);
      tapLight();
    },
    [chatId, rememberChatMessage],
  );

  const voteOnPoll = useCallback(
    async (message: BetaMessage, optionIds: string[]) => {
      if (!message.poll || !auth.user) return;
      setPollBusyId(message.id);
      setError(null);
      const optimistic = applyPollVote(message.poll, optionIds, {
        id: auth.user.id,
        name: auth.user.username,
      });
      patchInCache({ ...message, poll: optimistic });
      try {
        const updated = await api.votePoll(message.id, optionIds);
        patchInCache({ ...message, poll: updated });
      } catch (cause) {
        setError(describeError(cause));
        const fresh = await api.poll(message.id).catch(() => null);
        if (fresh) patchInCache({ ...message, poll: fresh });
      } finally {
        setPollBusyId(null);
      }
    },
    [auth.user, patchInCache],
  );

  const closePoll = useCallback(
    async (message: BetaMessage) => {
      if (!message.poll) return;
      setPollBusyId(message.id);
      setError(null);
      try {
        const updated = await api.closePoll(message.id);
        patchInCache({ ...message, poll: updated });
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setPollBusyId(null);
      }
    },
    [patchInCache],
  );

  const openThread = useCallback(
    (message: BetaMessage) => {
      const threadId = message.thread_id;
      // Threads only exist where a bridge already assigned a thread id; there
      // is no thread-creation endpoint and no bridge that mints thread ids.
      if (!threadId) return;
      const root = flatMessages.find((candidate) => candidate.id === threadId) ?? message;
      setThreadRoot(root);
      setThreadError(null);
      setThreadList(threadReplies(flatMessages, threadId));
      // Thread history rides the regular message list, filtered by thread_id.
      void api
        .messages(chatId, { thread_id: threadId, limit: 100 })
        .then((page) => {
          setThreadList(threadReplies([...flatMessages, ...page.messages], threadId));
        })
        .catch((cause: unknown) => {
          // Surface failures honestly: a 404/409 from the server is real feedback
          // about the thread, not something to swallow quietly.
          setThreadError(describeError(cause));
        });
    },
    [flatMessages, chatId],
  );

  const closeThread = useCallback(() => {
    setThreadRoot(null);
    setThreadList([]);
    setThreadError(null);
  }, []);

  const sendThreadReply = useCallback(
    (text: string) => {
      const root = threadRoot;
      const threadId = root?.thread_id;
      // Only messages that already belong to a thread can be replied to; there
      // is no thread-creation path, so never invent a thread id. Sending is
      // also gated on the source capability, not just the UI affordance.
      if (!root || !threadId || !capabilities.threads) {
        if (!threadId) setThreadError(null);
        return;
      }
      setThreadSending(true);
      setThreadError(null);
      const body: BetaMessageCreate = {
        text,
        reply_to: root.id,
        thread_id: threadId,
      };
      const temp = optimisticMessage(chatId, body, auth.user?.id ?? "", chat);
      const cache = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (cache) {
        queryClient.setQueryData(queryKeys.messages(chatId), insertMessage(cache, temp));
      } else {
        queryClient.setQueryData(queryKeys.messages(chatId), {
          pages: [{ messages: [temp], has_more: false, next_cursor: null }],
          pageParams: [null],
        });
      }
      setThreadList((current) => [...current, temp]);
      void api
        .sendMessage(chatId, body)
        .then((saved) => {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (data) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              replaceOptimistic(data, temp.id, saved),
            );
          }
          setThreadList((current) =>
            current.map((message) => (message.id === temp.id ? saved : message)),
          );
          rememberChatMessage(saved);
        })
        .catch((cause: unknown) => {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (data) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              patchMessage(data, temp.id, { status: "failed" }),
            );
          }
          setThreadList((current) =>
            current.map((message) =>
              message.id === temp.id ? { ...message, status: "failed" } : message,
            ),
          );
          setThreadError(describeError(cause));
        })
        .finally(() => setThreadSending(false));
    },
    [auth.user?.id, capabilities, chat, chatId, rememberChatMessage, threadRoot],
  );

  const toggleReactionFor = useCallback(
    async (message: BetaMessage, emoji: string) => {
      if (!auth.user) return;
      if (!capabilities.reactions) {
        setError("Reactions are not available for this source.");
        return;
      }
      const mine = message.reactions.some(
        (reaction) => reaction.sender_id === auth.user?.id && reaction.emoji === emoji,
      );
      const optimistic = toggleReaction(message.reactions, emoji, auth.user.id);
      patchInCache({ ...message, reactions: optimistic });
      // The chip is a small visual change; announce it for screen readers.
      AccessibilityInfo.announceForAccessibility(
        mine ? "Reaction removed" : `Reaction ${emoji} added`,
      );
      try {
        const saved = mine
          ? await api.unreact(message.id, emoji)
          : await api.react(message.id, emoji);
        if (Array.isArray(saved.reactions)) patchInCache(saved);
      } catch (cause) {
        patchInCache({ ...message, reactions: message.reactions });
        setError(
          isUnsupported(cause)
            ? "This server does not support reactions."
            : describeError(cause),
        );
      }
    },
    [auth.user, patchInCache],
  );

  const starMessageFor = useCallback(
    async (message: BetaMessage, starred: boolean) => {
      patchInCache({ ...message, starred });
      try {
        const saved = await api.setStarred(message.id, starred);
        patchInCache(saved);
      } catch (cause) {
        patchInCache({ ...message, starred: !starred });
        throw new Error(
          isUnsupported(cause)
            ? "This server does not support saved messages."
            : describeError(cause),
        );
      }
    },
    [patchInCache],
  );

  const exportConversation = useCallback(async () => {
    const lines = [...flatMessages].reverse().map((message) => {
      const author = message.direction === "outgoing" ? "You" : chatTitle;
      const archived = message.deleted ? "[deleted · archived copy] " : "";
      return `${formatFullTimestamp(message.timestamp)} · ${author}: ${archived}${messageSnippet(message)}`;
    });
    const body = `${chatTitle}\n${sourceLabel(chat?.source ?? "local")}\n\n${lines.join("\n")}`;
    try {
      await Share.share({ title: chatTitle, message: body });
    } catch {
      await Clipboard.setStringAsync(body);
      setError("The share sheet was not available; the export was copied to the clipboard.");
    }
  }, [chat?.source, chatTitle, flatMessages]);

  const revealForRow = useCallback(
    (message: BetaMessage) => {
      const reveal = () => {
        void revealMessage(message).catch((cause: unknown) =>
          setError(describeError(cause)),
        );
      };
      if (!confirmReveal) {
        reveal();
        return;
      }
      Alert.alert(
        "Reveal archived content?",
        "This message was deleted or meant to be viewed once. Revealing keeps it visible in this conversation.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Reveal", onPress: reveal },
        ],
      );
    },
    [confirmReveal, revealMessage],
  );

  const renderItem = useCallback(
    ({ item }: { item: ConversationItem }) => {
      if (item.kind === "day") return <DaySeparator label={item.label} />;
      return (
        <MessageRow
          message={item.message}
          chatTitle={chatTitle}
          showMeta={item.showMeta}
          showTime={item.showTime}
          direct={(chat?.kind ?? "direct") === "direct"}
          highlighted={highlightId === item.message.id}
          replyMessage={
            item.message.reply_to ? (replies.get(item.message.reply_to) ?? null) : null
          }
          capabilities={capabilities}
          source={chat?.source ?? "local"}
          userId={auth.user?.id ?? ""}
          threadCount={
            item.message.thread_id
              ? Math.max(
                  0,
                  (threadCounts.get(item.message.thread_id) ?? 0) -
                    (item.message.id === item.message.thread_id ? 0 : 1),
                )
              : 0
          }
          pollBusy={pollBusyId === item.message.id}
          onReply={setReplyTo}
          onActions={setActionMessage}
          onRetry={retry}
          onViewed={markViewed}
          onReveal={revealForRow}
          onOpenThread={openThread}
          onVotePoll={(message, optionIds) => void voteOnPoll(message, optionIds)}
          onClosePoll={(message) => void closePoll(message)}
          onToggleReaction={(message, emoji) => void toggleReactionFor(message, emoji)}
        />
      );
    },
    [
      auth.user?.id,
      capabilities,
      chat?.source,
      chatTitle,
      closePoll,
      highlightId,
      markViewed,
      openThread,
      pollBusyId,
      replies,
      retry,
      revealForRow,
      threadCounts,
      toggleReactionFor,
      voteOnPoll,
    ],
  );

  const loadOlder = useCallback(() => {
    if (messagesQuery.hasNextPage && !messagesQuery.isFetchingNextPage) {
      void messagesQuery.fetchNextPage();
    }
  }, [messagesQuery]);

  const empty = () => {
    if (messagesQuery.isPending) return <MessageSkeleton />;
    if (messagesQuery.isError) {
      return (
        <EmptyState
          title="Messages could not load."
          body={describeError(messagesQuery.error)}
          action={
            <Pressable
              accessibilityRole="button"
              onPress={() => void messagesQuery.refetch()}
              style={styles.retry}
            >
              <AppText variant="body" color={colors.ink}>
                Try again
              </AppText>
            </Pressable>
          }
        />
      );
    }
    if (search.trim() && flatMessages.length > 0) {
      return (
        <EmptyState
          title="No matches."
          body={`Nothing in the loaded messages matches “${search.trim()}”.`}
        />
      );
    }
    return chat?.source === "local" ? (
      <EmptyState
        title="The ppipac lobby is quiet."
        body="Write the first message. Every account on this instance can read it, and it never leaves this server."
      />
    ) : (
      <EmptyState
        title="No messages yet."
        body="Write the first message. It stays on your server."
      />
    );
  };

  const footer = messagesQuery.isFetchingNextPage ? (
    <View style={styles.older}>
      <ActivityIndicator size="small" color={colors.moss} />
      <AppText variant="micro">Loading older messages</AppText>
    </View>
  ) : !messagesQuery.hasNextPage && flatMessages.length > 0 ? (
    <View style={styles.older}>
      <Rule style={{ width: 40 }} />
      <AppText variant="micro">Beginning of the conversation</AppText>
      <Rule style={{ width: 40 }} />
    </View>
  ) : (
    <View style={{ height: 12 }} />
  );

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back to conversations"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <Pressable
          onPress={openChatDetails}
          style={styles.headerBody}
          accessibilityRole="button"
          accessibilityLabel={`${chatTitle}. Open conversation details`}
        >
          <ChatAvatar
            chatId={chatId}
            title={chatTitle}
            size={32}
            enabled={chat?.source === "whatsapp"}
          />
          <View style={styles.headerText}>
            <AppText style={styles.headerTitle} numberOfLines={1}>
              {chatTitle}
            </AppText>
            <View style={styles.headerMeta}>
              <AppText variant="micro" numberOfLines={1}>
                {sourceLabel(chat?.source ?? "local")}
                {account ? ` · ${account.display_name}` : ""}
                {chat?.kind === "channel" ? " · channel" : ""}
              </AppText>
              {typing ? (
                <>
                  <AppText variant="micro">·</AppText>
                  <TypingDots />
                </>
              ) : online ? (
                <AppText variant="micro">· online</AppText>
              ) : null}
            </View>
          </View>
        </Pressable>
        <IconButton
          icon="search"
          label="Search loaded messages"
          onPress={() => {
            setSearchOpen((value) => !value);
            if (searchOpen) setSearch("");
          }}
        />
        <IconButton icon="more" label="Conversation details" onPress={openChatDetails} />
      </View>
      <Rule />

      {chat?.source === "local" ? (
        <View style={styles.localBanner}>
          <AppText variant="micro">
            <AppText variant="micro" color={colors.ink} style={styles.localBannerTitle}>
              Server-local room.
            </AppText>{" "}
            Messages here never leave this server. Every account on this
            instance can read them.
          </AppText>
        </View>
      ) : null}

      {searchOpen ? (
        <View style={styles.searchRow}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search loaded messages"
            placeholderTextColor={colors.moss}
            accessibilityLabel="Search loaded messages"
            autoCapitalize="none"
            autoCorrect={false}
            selectionColor={colors.signal}
            style={styles.searchInput}
          />
          {search.trim().length > 0 ? (
            <AppText variant="micro">
              {visibleMessages.length} {visibleMessages.length === 1 ? "match" : "matches"}
            </AppText>
          ) : null}
          <IconButton
            icon="close"
            label="Close search"
            size={16}
            color={colors.moss}
            onPress={() => {
              setSearch("");
              setSearchOpen(false);
            }}
          />
        </View>
      ) : null}

      {scheduledFor ? (
        <View style={styles.errorWrap}>
          <Notice
            tone="signal"
            action={
              <TextButton onPress={() => router.push("/(app)/scheduled")} color={colors.ink}>
                View
              </TextButton>
            }
          >
            {`Scheduled for ${formatDueTime(scheduledFor)}. It waits encrypted until the vault is unlocked.`}
          </Notice>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorWrap}>
          <Notice tone="danger">{error}</Notice>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={[
          styles.flex,
          // Edge-to-edge Android no longer resizes the window for the keyboard
          // and `height` behavior is unreliable there, so pad by the real IME
          // height. Without this the just-sent bubble sits under the keys.
          Platform.OS === "android" && keyboardInset > 0
            ? { paddingBottom: keyboardInset }
            : null,
        ]}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={0}
      >
        <FlashList
          ref={listRef}
          data={items}
          inverted
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          ListEmptyComponent={empty}
          ListFooterComponent={footer}
          onEndReached={loadOlder}
          onEndReachedThreshold={0.5}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          showsVerticalScrollIndicator={false}
          drawDistance={600}
          contentContainerStyle={{ paddingTop: 8 }}
          accessibilityLabel={`Messages with ${chatTitle}`}
        />

        <Composer
          replyTo={replyTo}
          editing={editing}
          chatTitle={chatTitle}
          capabilities={capabilities}
          participants={participantsQuery.data ?? []}
          viewOnceAllowed={chat?.source === "whatsapp"}
          serverLocal={chat?.source === "local"}
          onCancelReply={() => setReplyTo(null)}
          onCancelEdit={() => setEditing(null)}
          onSend={send}
          onSchedule={schedule}
          onEditSubmit={submitEdit}
          onTyping={onTyping}
          onCreatePoll={() => {
            if (canCreatePoll(capabilities)) setPollOpen(true);
          }}
          initialText={draft}
          onTextChange={setDraft}
        />
      </KeyboardAvoidingView>

      <DetailsSheet
        open={detailsOpen}
        chat={chat}
        participants={participantsQuery.data ?? []}
        onClose={() => setDetailsOpen(false)}
        onSearch={() => {
          setDetailsOpen(false);
          router.push("/(app)/search");
        }}
        onMarkRead={sendRead}
        onExport={() => void exportConversation()}
      />
      <MessageActionsSheet
        message={actionMessage}
        capabilities={capabilities}
        onClose={() => setActionMessage(null)}
        onReply={setReplyTo}
        onEdit={setEditing}
        onDelete={deleteMessage}
        onReveal={revealMessage}
        onThread={openThread}
        onReact={toggleReactionFor}
        onStar={starMessageFor}
        onRemind={setRemindTarget}
      />
      <ScheduleSheet
        visible={Boolean(remindTarget)}
        onClose={() => setRemindTarget(null)}
        title="Remind me"
        subtitle={remindTarget ? messageSnippet(remindTarget) : undefined}
        onPick={(at) => {
          const target = remindTarget;
          if (!target) return;
          void remindMessageFor(target, at).catch((cause: unknown) => {
            setError(
              cause instanceof Error
                ? cause.message
                : "The reminder was not created.",
            );
          });
        }}
      />
      <PollComposer
        visible={pollOpen}
        source={chat?.source ?? "local"}
        native={nativePoll}
        onClose={() => setPollOpen(false)}
        onSubmit={createPoll}
      />
      <ThreadSheet
        open={Boolean(threadRoot)}
        root={threadRoot}
        replies={threadList}
        chatTitle={chatTitle}
        sending={threadSending}
        error={threadError}
        onClose={closeThread}
        onSend={sendThreadReply}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 4,
    paddingRight: 6,
    minHeight: 52,
    gap: 2,
    backgroundColor: colors.surface,
  },
  headerBody: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingVertical: 6,
  },
  headerText: { flex: 1, gap: 1 },
  headerTitle: { fontFamily: fonts.uiSemibold, fontSize: 16, lineHeight: 21 },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 4 },
  localBanner: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
    backgroundColor: colors.paperSunk,
  },
  localBannerTitle: { fontFamily: fonts.uiMedium },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  searchInput: {
    flex: 1,
    minHeight: 42,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  errorWrap: { paddingHorizontal: 20, paddingVertical: 8 },
  day: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 24,
    paddingVertical: 14,
  },
  dayRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  dayLabel: {
    textAlign: "center",
    textTransform: "uppercase",
    letterSpacing: 0.8,
    fontFamily: fonts.uiSemibold,
  },
  older: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 18,
  },
  skeletonWrap: { padding: 20, gap: 18 },
  skeletonRow: { gap: 6, maxWidth: 300 },
  skeletonLine: { height: 12, backgroundColor: colors.rule, opacity: 0.45, borderRadius: 1 },
  skeletonThin: { height: 8, opacity: 0.3 },
  retry: { minHeight: 44, justifyContent: "center" },
});
