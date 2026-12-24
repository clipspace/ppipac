import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";

import { AppText } from "@/components/ui/app-text";
import { IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { openChat as openChatRoute } from "@/lib/chat-nav";
import { formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { radius, createStyles, useThemeVersion, colors, fonts, layout } from "@/lib/theme";
import type {
  BetaMessage,
  SearchChatHit,
  SearchResponse,
} from "@/lib/types";
import { useKeyboardInset } from "@/lib/use-keyboard";

const LIST_PADDING_BOTTOM = 24;
const SNIPPET_START = "\u0001";
const SNIPPET_END = "\u0002";

function Snippet({ value }: { value: string }) {
  useThemeVersion();
  const parts: { text: string; marked: boolean }[] = [];
  let marked = false;
  let buffer = "";
  const flush = () => {
    if (buffer) parts.push({ text: buffer, marked });
    buffer = "";
  };
  for (const char of value) {
    if (char === SNIPPET_START) {
      flush();
      marked = true;
    } else if (char === SNIPPET_END) {
      flush();
      marked = false;
    } else {
      buffer += char;
    }
  }
  flush();
  return (
    <Text style={styles.snippet} numberOfLines={3}>
      {parts.map((part, index) =>
        part.marked ? (
          <Text key={index} style={styles.snippetMatch}>
            {part.text}
          </Text>
        ) : (
          <Text key={index}>{part.text}</Text>
        ),
      )}
    </Text>
  );
}

function ResultRow({
  message,
  title,
  snippet,
  onPress,
}: {
  message: BetaMessage;
  title: string;
  snippet: string;
  onPress: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const meta = [
    title,
    message.deleted ? t("search.deleted") : null,
    message.starred ? t("search.saved") : null,
    formatRelativeTime(message.timestamp),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t("search.rowA11y", {
        meta,
        text: message.text ?? t("search.messageFallback"),
      })}
      accessibilityHint={t("search.rowHint")}
      containerStyle={styles.rowWrap}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      <View style={styles.rowBody}>
        <AppText variant="micro" color={colors.moss} numberOfLines={1} style={styles.meta}>
          {meta}
        </AppText>
        {snippet ? (
          <Snippet value={snippet} />
        ) : (
          <AppText variant="meta" numberOfLines={2}>
            {message.deleted
              ? t("search.deletedMessage")
              : t("search.noPreview")}
          </AppText>
        )}
      </View>
      <Icon name="chevronRight" size={16} color={colors.moss} />
    </PressableScale>
  );
}

function ChatHitRow({
  hit,
  onPress,
}: {
  hit: SearchChatHit;
  onPress: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const meta = hit.subtitle ?? t("chat.conversationFallback");
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        hit.subtitle ? `${hit.title}. ${hit.subtitle}` : hit.title
      }
      accessibilityHint={t("a11y.opensConversation")}
      containerStyle={styles.rowWrap}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      <View style={styles.rowBody}>
        <AppText variant="body" numberOfLines={1} style={styles.chatTitle}>
          {hit.title}
        </AppText>
        <AppText variant="micro" color={colors.moss} numberOfLines={1}>
          {meta}
        </AppText>
      </View>
      <Icon name="chevronRight" size={16} color={colors.moss} />
    </PressableScale>
  );
}

type SearchListItem =
  | { kind: "chat"; key: string; hit: SearchChatHit }
  | { kind: "message"; key: string; message: BetaMessage };

export default function SearchScreen() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();
  const keyboardInset = useKeyboardInset();
  const [query, setQuery] = useState("");
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const run = useCallback(async (term: string, offset: number, append: boolean) => {
    const needle = term.trim();
    if (!needle) {
      setResponse(null);
      setError(null);
      setLoading(false);
      return;
    }
    const request = ++requestRef.current;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const page = await api.search({ q: needle, offset, limit: 30 });
      if (requestRef.current !== request) return;
      setResponse((current) =>
        append && current
          ? {
              ...page,
              chats: current.chats,
              chat_refs: { ...current.chat_refs, ...page.chat_refs },
              snippets: { ...current.snippets, ...page.snippets },
              messages: [
                ...current.messages,
                ...page.messages.filter(
                  (message) =>
                    !current.messages.some((existing) => existing.id === message.id),
                ),
              ],
            }
          : page,
      );
    } catch (cause) {
      if (requestRef.current !== request) return;
      setError(describeError(cause));
    } finally {
      if (requestRef.current === request) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setResponse(null);
      setError(null);
      setLoading(false);
      return;
    }
    const handle = setTimeout(() => {
      void run(needle, 0, false);
    }, 280);
    return () => clearTimeout(handle);
  }, [query, run]);

  const loadMore = useCallback(() => {
    if (!response?.has_more || loading || loadingMore) return;
    if (response.next_offset === null) return;
    const needle = query.trim();
    if (!needle) return;
    void run(needle, response.next_offset, true);
  }, [loading, loadingMore, query, response]);

  const open = useCallback(
    (message: BetaMessage) => {
      openChatRoute(router, message.chat_id, { message: message.id });
    },
    [router],
  );

  const openChat = useCallback(
    (chatId: string) => {
      openChatRoute(router, chatId);
    },
    [router],
  );

  const listItems = useMemo<SearchListItem[]>(() => {
    const items: SearchListItem[] = [];
    for (const hit of response?.chats ?? []) {
      items.push({ kind: "chat", key: `chat:${hit.chat_id}`, hit });
    }
    for (const message of response?.messages ?? []) {
      items.push({ kind: "message", key: `message:${message.id}`, message });
    }
    return items;
  }, [response]);

  const resultSummary = useMemo(() => {
    if (!response) return null;
    const chats = response.chats.length;
    const messages = response.messages.length;
    if (chats === 0 && messages === 0) {
      return t("search.resultCountOther", { count: messages });
    }
    return [
      chats > 0
        ? t(chats === 1 ? "search.chatCountOne" : "search.chatCountOther", {
            count: chats,
          })
        : null,
      messages > 0 || chats === 0
        ? t(messages === 1 ? "search.resultCountOne" : "search.resultCountOther", {
            count: `${messages}${response.has_more ? "+" : ""}`,
          })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }, [response, t]);

  const empty = () => {
    if (loading) {
      return (
        <View
          style={styles.empty}
          accessibilityLabel={t("search.searchingA11y")}
          accessibilityRole="progressbar"
        >
          <AppText variant="meta" color={colors.moss}>
            {t("search.searching")}
          </AppText>
        </View>
      );
    }
    if (error) {
      return (
        <View style={styles.empty}>
          <EmptyState title={t("search.failedTitle")} body={error} />
          <Notice tone="danger">{error}</Notice>
        </View>
      );
    }
    if (query.trim().length > 0) {
      return (
        <View style={styles.empty}>
          <EmptyState
            title={t("search.noMatchTitle")}
            body={t("search.noMatchBody")}
          />
        </View>
      );
    }
    return (
      <View style={styles.empty}>
        <EmptyState
          title={t("search.startTitle")}
          body={t("search.startBody")}
        />
      </View>
    );
  };

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("common.back")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="titleLarge" style={styles.title}>
          {t("search.title")}
        </AppText>
      </View>
      <Rule />

      <View style={styles.searchRow}>
        <Icon name="search" size={24} color={colors.onSurfaceVariant} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("search.placeholder")}
          placeholderTextColor={colors.onSurfaceVariant}
          accessibilityLabel={t("search.placeholder")}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          selectionColor={colors.primary}
          style={styles.searchInput}
        />
        {query.length > 0 ? (
          <IconButton
            icon="close"
            label={t("search.clear")}
            size={18}
            color={colors.onSurfaceVariant}
            onPress={() => setQuery("")}
          />
        ) : null}
      </View>
      <Rule />

      <View style={styles.resultMeta}>
        <AppText variant="micro" color={colors.moss} accessibilityLiveRegion="polite">
          {loading
            ? t("search.searching")
            : resultSummary !== null
              ? resultSummary
              : t("search.scansAll")}
        </AppText>
        {response ? (
          <AppText variant="micro" color={colors.moss}>
            {response.mode === "index" ? t("search.indexed") : t("search.scanned")}
          </AppText>
        ) : null}
      </View>

      <FlashList
        data={listItems}
        keyExtractor={(item) => item.key}
        renderItem={({ item }) =>
          item.kind === "chat" ? (
            <ChatHitRow hit={item.hit} onPress={() => openChat(item.hit.chat_id)} />
          ) : (
            <ResultRow
              message={item.message}
              title={
                response?.chat_refs[item.message.chat_id]?.title ??
                t("chat.conversationFallback")
              }
              snippet={response?.snippets[item.message.id] ?? ""}
              onPress={() => open(item.message)}
            />
          )
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={empty}
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footer}>
              <AppText variant="micro" color={colors.moss}>
                {t("common.loadingMore")}
              </AppText>
            </View>
          ) : response?.has_more ? (
            <View style={styles.footer}>
              <AppText variant="micro" color={colors.moss}>
                {t("search.scrollMore")}
              </AppText>
            </View>
          ) : (
            <View style={styles.footerSpacer} />
          )
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        // Edge-to-edge Android does not shrink for the IME, so the last results
        // would sit under the keys; pad by its height. iOS and a closed
        // keyboard keep the inset at 0, so the style is unchanged there.
        contentContainerStyle={[
          styles.list,
          keyboardInset > 0
            ? { paddingBottom: LIST_PADDING_BOTTOM + keyboardInset }
            : null,
        ]}
        accessibilityLabel={t("search.resultsA11y")}
      />
    </Screen>
  );
}

const styles = createStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 64,
    paddingLeft: 4,
    paddingRight: 16,
  },
  title: { flex: 1 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginVertical: 8,
    paddingLeft: 16,
    paddingRight: 6,
    minHeight: 56,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerHigh,
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    color: colors.onSurface,
    fontFamily: fonts.family,
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 0.5,
  },
  resultMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: 10,
  },
  list: { paddingBottom: LIST_PADDING_BOTTOM },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: 12,
    minHeight: 64,
  },
  rowWrap: { alignSelf: "stretch" },
  rowPressed: { backgroundColor: colors.wash },
  rowBody: { flex: 1, gap: 4 },
  chatTitle: { fontFamily: fonts.uiMedium },
  meta: { fontFamily: fonts.uiMedium },
  snippet: {
    color: colors.ink,
    fontFamily: fonts.reading,
    fontSize: 15,
    lineHeight: 21,
  },
  snippetMatch: {
    color: colors.ink,
    backgroundColor: colors.wash,
    fontFamily: fonts.readingMedium,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.rule,
    marginLeft: layout.screenPadding,
  },
  empty: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: 24,
    gap: 12,
  },
  footer: {
    paddingVertical: 18,
    alignItems: "center",
  },
  footerSpacer: { height: 16 },
}));
