import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  Chat,
  Message,
  MessageCreate,
  MessagePage,
} from "@ppipac/contracts";

import { Composer } from "@/components/composer";
import { DetailsSheet } from "@/components/details-sheet";
import { MessageActionsSheet } from "@/components/message-actions-sheet";
import { MessageRow } from "@/components/message-row";
import { TypingDots } from "@/components/typing-indicator";
import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  buildConversationItems,
  messageMap,
  type ConversationItem,
} from "@/lib/conversation";
import { tapLight } from "@/lib/haptics";
import {
  applyMessageToChats,
  insertMessage,
  patchMessage,
  readMessagePages,
  replaceOptimistic,
} from "@/lib/message-cache";
import {
  queryClient,
  queryKeys,
  useCachedData,
} from "@/lib/query";
import { useRealtime, useTyping } from "@/lib/realtime";
import { updateChat } from "@/lib/sync";
import { colors, fonts } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";

function optimisticMessage(chatId: string, body: MessageCreate, userId: string): Message {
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
  const { id } = useLocalSearchParams<{ id: string }>();
  const chatId = typeof id === "string" ? id : "";
  const router = useRouter();
  const auth = useAuth();
  const realtime = useRealtime();
  const listRef = useRef<FlashListRef<ConversationItem>>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [actionMessage, setActionMessage] = useState<Message | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const chat: Chat | null = row?.chat ?? chatQuery.data ?? null;
  const chatTitle = chat?.title ?? "Conversation";
  const typing = useTyping(chatId);
  const online = realtime.presence[chatId] ?? false;

  const messagesQuery = useInfiniteQuery<
    MessagePage,
    Error,
    { pages: MessagePage[]; pageParams: (string | null)[] },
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

  const flatMessages = useMemo(
    () => messagesQuery.data?.pages.flatMap((page) => page.messages) ?? [],
    [messagesQuery.data],
  );
  const replies = useMemo(() => messageMap(flatMessages), [flatMessages]);
  const items = useMemo(() => buildConversationItems(flatMessages), [flatMessages]);

  const sendRead = useCallback(() => {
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
        const cachedChat = queryClient.getQueryData<Chat>(queryKeys.chat(chatId));
        if (cachedChat) {
          queryClient.setQueryData(queryKeys.chat(chatId), {
            ...cachedChat,
            unread_count: 0,
          });
        }
      })
      .catch(() => {});
  }, [chatId]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      realtime.setActiveChat(chatId);
      if (!readSent.current) {
        readSent.current = true;
        sendRead();
      }
      return () => {
        focusedRef.current = false;
        realtime.setActiveChat(null);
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
    if (!typingSent.current) {
      typingSent.current = true;
      void api.sendTyping(chatId, true).catch(() => {});
    }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      typingSent.current = false;
      void api.sendTyping(chatId, false).catch(() => {});
    }, 1_500);
  }, [chatId]);

  const rememberChatMessage = useCallback(
    (message: Message) => {
      const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
      queryClient.setQueryData(
        queryKeys.chats,
        applyMessageToChats(current, message, chatId),
      );
    },
    [chatId],
  );

  const send = useCallback(
    (body: MessageCreate) => {
      setError(null);
      const temp = optimisticMessage(chatId, body, auth.user?.id ?? "");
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
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      });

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
    [auth.user?.id, chatId, rememberChatMessage],
  );

  const retry = useCallback(
    (message: Message) => {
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
        ...(message.view_once ? { view_once: true } : {}),
      } as MessageCreate;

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
    async (message: Message, forEveryone: boolean) => {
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
    async (message: Message) => {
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
    (message: Message) => {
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

  const revealForRow = useCallback(
    (message: Message) => {
      void revealMessage(message).catch((cause: unknown) =>
        setError(describeError(cause)),
      );
    },
    [revealMessage],
  );

  const renderItem = useCallback(
    ({ item }: { item: ConversationItem }) => {
      if (item.kind === "day") return <DaySeparator label={item.label} />;
      return (
        <MessageRow
          message={item.message}
          chatTitle={chatTitle}
          showMeta={item.showMeta}
          replyMessage={
            item.message.reply_to ? (replies.get(item.message.reply_to) ?? null) : null
          }
          onReply={setReplyTo}
          onActions={setActionMessage}
          onRetry={retry}
          onViewed={markViewed}
          onReveal={revealForRow}
        />
      );
    },
    [chatTitle, markViewed, replies, retry, revealForRow],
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
    return (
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
          <AppText style={styles.headerTitle} numberOfLines={1}>
            {chatTitle}
          </AppText>
          <View style={styles.headerMeta}>
            <AppText variant="micro" numberOfLines={1}>
              {chat?.source === "whatsapp" ? "WhatsApp" : "Local"}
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
        </Pressable>
        <IconButton icon="more" label="Conversation details" onPress={openChatDetails} />
      </View>
      <Rule />

      {error ? (
        <View style={styles.errorWrap}>
          <Notice tone="danger">{error}</Notice>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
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
          onCancelReply={() => setReplyTo(null)}
          onCancelEdit={() => setEditing(null)}
          onSend={send}
          onEditSubmit={submitEdit}
          onTyping={onTyping}
        />
      </KeyboardAvoidingView>

      <DetailsSheet
        open={detailsOpen}
        chat={chat}
        onClose={() => setDetailsOpen(false)}
        onMarkRead={sendRead}
      />
      <MessageActionsSheet
        message={actionMessage}
        chatTitle={chatTitle}
        onClose={() => setActionMessage(null)}
        onReply={setReplyTo}
        onEdit={setEditing}
        onDelete={deleteMessage}
        onReveal={revealMessage}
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
    minHeight: 54,
    gap: 2,
  },
  headerBody: { flex: 1, gap: 1, paddingVertical: 6 },
  headerTitle: { fontFamily: fonts.uiSemibold, fontSize: 16, lineHeight: 21 },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 4 },
  errorWrap: { paddingHorizontal: 20, paddingVertical: 8 },
  day: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  dayRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  dayLabel: { textAlign: "center" },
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
