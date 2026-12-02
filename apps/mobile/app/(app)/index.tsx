import { useCallback, useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChatRowItem } from "@/components/chat-row";
import { StatusStrip } from "@/components/status-sheet";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { normalizeChatRows } from "@/lib/message-cache";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import { useRealtime } from "@/lib/realtime";
import { colors, fonts } from "@/lib/theme";
import type { ChatRow } from "@/lib/types";
import type { WhatsAppStatus } from "@ppipac/contracts";

type Filter = "all" | "unread";

function SkeletonRows() {
  return (
    <View accessibilityLabel="Loading conversations" accessibilityRole="progressbar">
      {[0, 1, 2, 3, 4, 5, 6].map((index) => (
        <View key={index} style={styles.skeletonRow}>
          <View style={styles.skeletonAvatar} />
          <View style={styles.skeletonBody}>
            <View style={[styles.skeletonBar, { width: "38%" }]} />
            <View style={[styles.skeletonBar, { width: "76%" }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

export default function ChatListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const realtime = useRealtime();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const unreadTotal = useMemo(
    () => (rows ?? []).reduce((sum, row) => sum + row.chat.unread_count, 0),
    [rows],
  );

  const visible = useMemo(() => {
    const source = rows ?? [];
    const needle = query.trim().toLowerCase();
    return source.filter((row) => {
      if (filter === "unread" && row.chat.unread_count === 0) return false;
      if (!needle) return true;
      const haystack = [
        row.chat.title,
        row.chat.last_message_preview ?? "",
        row.last_message?.text ?? "",
        row.chat.source,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [filter, query, rows]);

  const openChat = useCallback(
    (id: string) => {
      router.push({ pathname: "/(app)/chat/[id]", params: { id } });
    },
    [router],
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [chats, whatsapp] = await Promise.all([
        api.chats(),
        api.whatsappStatus().catch(() => null),
      ]);
      queryClient.setQueryData(queryKeys.chats, normalizeChatRows(chats.chats));
      if (whatsapp) {
        queryClient.setQueryData<WhatsAppStatus>(queryKeys.whatsapp, whatsapp);
      }
      setReloadToken((value) => value + 1);
    } catch (cause) {
      setRefreshError(describeError(cause));
    } finally {
      setRefreshing(false);
    }
  }, []);

  const whatsapp = realtime.whatsapp;
  const bridgeDown = whatsapp !== null && whatsapp.state !== "connected";

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <AppText variant="title">Conversations</AppText>
        <IconButton
          icon="settings"
          label="Settings"
          onPress={() => router.push("/(app)/settings")}
        />
      </View>
      {unreadTotal > 0 ? (
        <AppText variant="micro" style={styles.unreadTotal} accessibilityLiveRegion="polite">
          {unreadTotal} unread
        </AppText>
      ) : null}

      <StatusStrip />

      {bridgeDown ? (
        <View style={styles.bridgeNotice}>
          <Notice
            tone={whatsapp?.state === "error" ? "danger" : "warn"}
            action={
              <TextButton onPress={() => router.push("/(app)/connect")} color={colors.ink}>
                Connect
              </TextButton>
            }
          >
            {whatsapp?.state === "pairing"
              ? "WhatsApp is pairing. Finish on the pairing screen."
              : whatsapp?.state === "error"
                ? (whatsapp.last_error ?? "The WhatsApp bridge reported an error.")
                : "WhatsApp is disconnected. Messages sync when it reconnects."}
          </Notice>
        </View>
      ) : null}

      <View style={styles.searchRow}>
        <Icon name="search" size={17} color={colors.moss} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search conversations"
          placeholderTextColor={colors.moss}
          accessibilityLabel="Search conversations"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          selectionColor={colors.signal}
          style={styles.searchInput}
        />
        {query.length > 0 ? (
          <IconButton
            icon="close"
            label="Clear search"
            size={15}
            color={colors.moss}
            onPress={() => setQuery("")}
            style={styles.clear}
          />
        ) : null}
      </View>

      <View style={styles.filters} accessibilityRole="tablist">
        {(["all", "unread"] as const).map((value) => {
          const active = filter === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(value)}
              style={({ pressed }) => [
                styles.filter,
                active ? styles.filterActive : null,
                pressed ? { opacity: 0.6 } : null,
              ]}
            >
              <AppText
                variant="body"
                color={active ? colors.ink : colors.moss}
                style={styles.filterLabel}
              >
                {value === "all" ? "All" : "Unread"}
              </AppText>
              {value === "unread" && unreadTotal > 0 ? (
                <AppText variant="micro" color={colors.signal}>
                  {unreadTotal}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <Rule />
    </View>
  );

  const empty = () => {
    if (rows === undefined) {
      if (realtime.phase === "offline" || reloadToken > 0) {
        return (
          <View style={styles.emptyWrap}>
            <EmptyState
              title="Conversations could not load."
              body={
                refreshError ??
                "Check that the ppipac server is running and reachable, then try again."
              }
              action={
                <Button variant="outline" onPress={() => void refresh()} loading={refreshing}>
                  Try again
                </Button>
              }
            />
            {refreshError ? <Notice tone="danger">{refreshError}</Notice> : null}
          </View>
        );
      }
      return (
        <View style={styles.skeletonWrap}>
          <SkeletonRows />
        </View>
      );
    }

    if (rows.length === 0) {
      return (
        <EmptyState
          title="No conversations yet."
          body="WhatsApp chats appear here after you connect a number. Messages already on the server load as soon as one exists."
          action={
            <Button variant="signal" onPress={() => router.push("/(app)/connect")}>
              Connect WhatsApp
            </Button>
          }
        />
      );
    }

    return (
      <EmptyState
        title={filter === "unread" ? "Nothing unread." : "No conversations match."}
        body={
          filter === "unread"
            ? "Every conversation here has been read."
            : `Nothing here matches “${query.trim()}”.`
        }
        action={
          <Button
            variant="outline"
            onPress={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            Clear search and filter
          </Button>
        }
      />
    );
  };

  return (
    <Screen edges={["top"]}>
      {header}
      {refreshError && rows !== undefined ? (
        <View style={styles.inlineError}>
          <Notice tone="danger">{refreshError}</Notice>
        </View>
      ) : null}
      <FlashList
        data={visible}
        keyExtractor={(item) => item.chat.id}
        renderItem={({ item }) => <ChatRowItem row={item} onOpen={openChat} />}
        ItemSeparatorComponent={Separator}
        ListEmptyComponent={empty}
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={colors.moss}
            colors={[colors.moss]}
            progressBackgroundColor={colors.paper}
          />
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        accessibilityLabel="Conversations"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.paper,
    paddingTop: 8,
    gap: 2,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 20,
    paddingRight: 12,
    minHeight: 52,
  },
  unreadTotal: { paddingHorizontal: 20, paddingBottom: 2 },
  bridgeNotice: { paddingHorizontal: 20, paddingBottom: 8 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginHorizontal: 20,
    marginTop: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    paddingVertical: 9,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  clear: { width: 36, height: 36 },
  filters: { flexDirection: "row", gap: 22, paddingHorizontal: 20, marginTop: 2 },
  filter: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  filterLabel: { paddingTop: 2 },
  filterActive: { borderBottomColor: colors.ink },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.rule,
    marginLeft: 71,
  },
  skeletonWrap: { backgroundColor: colors.paperSunk, flex: 1 },
  skeletonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
    paddingHorizontal: 20,
    paddingVertical: 13,
    minHeight: 76,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  skeletonAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.rule,
    opacity: 0.55,
  },
  skeletonBody: { flex: 1, gap: 8 },
  skeletonBar: { height: 10, backgroundColor: colors.rule, opacity: 0.45, borderRadius: 1 },
  emptyWrap: { paddingHorizontal: 0 },
  inlineError: { paddingHorizontal: 20, paddingVertical: 10 },
});
