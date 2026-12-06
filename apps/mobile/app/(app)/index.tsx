import { useCallback, useEffect, useMemo, useState } from "react";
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
import { DirectSheet } from "@/components/direct-sheet";
import { ScheduleSheet } from "@/components/schedule-sheet";
import { SourceRail } from "@/components/source-rail";
import { StatusStrip } from "@/components/status-sheet";
import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { api, describeError } from "@/lib/api";
import { chatMatchesFilters, normalizeChat, SOURCE_IDS } from "@/lib/beta";
import { useChatPrefs, useDrafts } from "@/lib/local-prefs";
import { normalizeChatRows } from "@/lib/message-cache";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import { useRealtime } from "@/lib/realtime";
import { updateChat } from "@/lib/sync";
import { useAccounts } from "@/lib/use-beta";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { colors, fonts } from "@/lib/theme";
import type { ChatRow, ChatSource } from "@/lib/types";
import type { WhatsAppStatus } from "@ppipac/contracts";
import { isSnoozed } from "@/lib/scheduling";

type Filter = "all" | "unread" | "archived" | "starred" | "snoozed";

const FILTER_LABELS: Record<Filter, TranslationKey> = {
  all: "chat.filterAll",
  unread: "chat.filterUnread",
  archived: "chat.filterArchived",
  starred: "chat.filterStarred",
  snoozed: "chat.filterSnoozed",
};

function SkeletonRows() {
  const { t } = useI18n();
  return (
    <View accessibilityLabel={t("chat.loading")} accessibilityRole="progressbar">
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
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const realtime = useRealtime();
  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const { accounts, refetch: refetchAccounts } = useAccounts();
  const { prefs } = useChatPrefs();
  const drafts = useDrafts();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sourceFilter, setSourceFilter] = useState<ChatSource | "all">("all");
  const [accountFilter, setAccountFilter] = useState<string | "all">("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionRow, setActionRow] = useState<ChatRow | null>(null);
  const [snoozeRow, setSnoozeRow] = useState<ChatRow | null>(null);
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [directOpen, setDirectOpen] = useState(false);

  // Snoozes expire on the device clock; re-render so a due chat returns.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const accountNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts) map.set(account.id, account.display_name);
    return map;
  }, [accounts]);

  const availableSources = useMemo(() => {
    const seen = new Set<ChatSource>();
    for (const row of rows ?? []) seen.add(row.chat.source);
    for (const account of accounts) seen.add(account.source);
    if (seen.size === 0) {
      return ["whatsapp"] as ChatSource[];
    }
    const ordered: ChatSource[] = SOURCE_IDS.filter((source) => seen.has(source));
    if (seen.has("local")) ordered.push("local");
    return ordered;
  }, [accounts, rows]);

  const unreadTotal = useMemo(
    () =>
      (rows ?? []).reduce(
        (sum, row) =>
          !isSnoozed(row.chat, nowMs) &&
          chatMatchesFilters(row.chat, {
            source: sourceFilter,
            accountId: accountFilter,
          })
            ? sum + row.chat.unread_count
            : sum,
        0,
      ),
    [accountFilter, nowMs, rows, sourceFilter],
  );

  const snoozedTotal = useMemo(
    () => (rows ?? []).filter((row) => isSnoozed(row.chat, nowMs)).length,
    [nowMs, rows],
  );

  const visible = useMemo(() => {
    const source = rows ?? [];
    const needle = query.trim().toLowerCase();
    const matching = source.filter((row) => {
      const snoozed = isSnoozed(row.chat, nowMs);
      if (filter === "snoozed") {
        if (!snoozed) return false;
      } else if (snoozed) {
        // Snoozed chats leave the inbox; the Snoozed tab keeps them reachable.
        return false;
      }
      if (
        !chatMatchesFilters(row.chat, {
          source: sourceFilter,
          accountId: accountFilter,
        })
      ) {
        return false;
      }
      if (filter === "unread" && row.chat.unread_count === 0) return false;
      if (filter === "archived" && !row.chat.archived) return false;
      if (filter === "starred" && !prefs[row.chat.id]?.starred) return false;
      if (!needle) return true;
      const haystack = [
        row.chat.title,
        row.chat.last_message_preview ?? "",
        row.last_message?.text ?? "",
        row.chat.source,
        row.chat.account_id ? (accountNames.get(row.chat.account_id) ?? "") : "",
        ...(prefs[row.chat.id]?.labels ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });

    return [...matching].sort((a, b) => {
      const pinnedA = prefs[a.chat.id]?.pinned ? 1 : 0;
      const pinnedB = prefs[b.chat.id]?.pinned ? 1 : 0;
      return pinnedB - pinnedA;
    });
  }, [
    accountFilter,
    accountNames,
    filter,
    nowMs,
    prefs,
    query,
    rows,
    sourceFilter,
  ]);

  const openChat = useCallback(
    (id: string) => {
      router.push({ pathname: "/(app)/chat/[id]", params: { id } });
    },
    [router],
  );

  const openDirect = useCallback(
    async (username: string) => {
      const chat = normalizeChat(await api.openDirectChat(username));
      if (!chat) throw new Error("The server returned an unreadable chat.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.chats });
      openChat(chat.id);
    },
    [openChat],
  );

  const snooze = useCallback(async (row: ChatRow, at: Date) => {
    setSnoozeBusy(true);
    setActionError(null);
    try {
      const updated = normalizeChat(await api.snoozeChat(row.chat.id, at.toISOString()));
      if (updated) updateChat(updated);
    } catch (cause) {
      setActionError(describeError(cause));
    } finally {
      setSnoozeBusy(false);
      setSnoozeRow(null);
    }
  }, []);

  const unsnooze = useCallback(async (row: ChatRow) => {
    setSnoozeBusy(true);
    setActionError(null);
    try {
      const updated = normalizeChat(await api.unsnoozeChat(row.chat.id));
      if (updated) updateChat(updated);
    } catch (cause) {
      setActionError(describeError(cause));
    } finally {
      setSnoozeBusy(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [chats, whatsapp] = await Promise.all([
        api.chats({ include_snoozed: true }),
        api.whatsappStatus().catch(() => null),
      ]);
      queryClient.setQueryData(queryKeys.chats, normalizeChatRows(chats.chats));
      if (whatsapp) {
        queryClient.setQueryData<WhatsAppStatus>(queryKeys.whatsapp, whatsapp);
      }
      refetchAccounts();
      setReloadToken((value) => value + 1);
    } catch (cause) {
      setRefreshError(describeError(cause));
    } finally {
      setRefreshing(false);
    }
  }, [refetchAccounts]);

  const whatsapp = realtime.whatsapp;
  const bridgeDown = whatsapp !== null && whatsapp.state !== "connected";
  const accountError = accounts.find((account) => account.status === "error");

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <AppText variant="title">{t("nav.conversations")}</AppText>
        <IconButton
          icon="search"
          label={t("chat.searchAllMessages")}
          onPress={() => router.push("/(app)/search")}
        />
        <IconButton
          icon="clock"
          label={t("nav.scheduled")}
          onPress={() => router.push("/(app)/scheduled")}
        />
        <IconButton
          icon="star"
          label={t("nav.saved")}
          onPress={() => router.push("/(app)/saved")}
        />
        <IconButton
          icon="settings"
          label={t("nav.settings")}
          onPress={() => router.push("/(app)/settings")}
        />
      </View>
      {unreadTotal > 0 ? (
        <AppText variant="micro" style={styles.unreadTotal} accessibilityLiveRegion="polite">
          {t("chat.unread", { count: unreadTotal })}
        </AppText>
      ) : null}

      <StatusStrip />

      <SourceRail
        sources={availableSources}
        activeSource={sourceFilter}
        onSelectSource={(source) => {
          setSourceFilter(source);
          setAccountFilter("all");
        }}
        accounts={accounts}
        activeAccountId={accountFilter}
        onSelectAccount={setAccountFilter}
        onManage={() => router.push("/(app)/accounts")}
      />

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

      {accountError ? (
        <View style={styles.bridgeNotice}>
          <Notice
            tone="danger"
            action={
              <TextButton
                onPress={() => router.push("/(app)/accounts")}
                color={colors.ink}
              >
                Fix
              </TextButton>
            }
          >
            {`${accountError.display_name}: ${accountError.last_error ?? "the bridge reported an error."}`}
          </Notice>
        </View>
      ) : null}

      <View style={styles.searchRow}>
        <Icon name="search" size={17} color={colors.moss} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("chat.searchPlaceholder")}
          placeholderTextColor={colors.moss}
          accessibilityLabel={t("chat.searchPlaceholder")}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          selectionColor={colors.signal}
          style={styles.searchInput}
        />
        <IconButton
          icon="chat"
          label={t("chat.newDirect")}
          size={18}
          color={colors.moss}
          onPress={() => setDirectOpen(true)}
          style={styles.clear}
        />
        {query.length > 0 ? (
          <IconButton
            icon="close"
            label={t("chat.clearSearch")}
            size={15}
            color={colors.moss}
            onPress={() => setQuery("")}
            style={styles.clear}
          />
        ) : null}
      </View>

      <View style={styles.filters} accessibilityRole="tablist">
        {(["all", "unread", "archived", "starred", "snoozed"] as const).map((value) => {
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
                {t(FILTER_LABELS[value])}
              </AppText>
              {value === "unread" && unreadTotal > 0 ? (
                <AppText variant="micro" color={colors.signal}>
                  {unreadTotal}
                </AppText>
              ) : null}
              {value === "snoozed" && snoozedTotal > 0 ? (
                <AppText variant="micro" color={colors.moss}>
                  {snoozedTotal}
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
              title={t("chat.loadFailedTitle")}
              body={
                refreshError ?? t("chat.serverUnreachableBody")
              }
              action={
                <Button variant="outline" onPress={() => void refresh()} loading={refreshing}>
                  {t("common.tryAgain")}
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
          title={t("chat.noChatsTitle")}
          body={t("chat.noChatsBody")}
          action={
            <Button variant="signal" onPress={() => router.push("/(app)/accounts")}>
              {t("chat.connectSource")}
            </Button>
          }
        />
      );
    }

    return (
      <EmptyState
        title={
          filter === "unread"
            ? t("chat.nothingUnread")
            : filter === "archived"
              ? t("chat.nothingArchived")
              : filter === "starred"
                ? t("chat.nothingStarred")
                : filter === "snoozed"
                  ? t("chat.nothingSnoozed")
                  : t("chat.noMatches")
        }
        body={
          filter === "unread"
            ? t("chat.nothingUnreadBody")
            : filter === "archived"
              ? t("chat.nothingArchivedBody")
              : filter === "starred"
                ? t("chat.nothingStarredBody")
                : filter === "snoozed"
                  ? t("chat.nothingSnoozedBody")
                  : t("chat.noMatchesBody", { query: query.trim() })
        }
        action={
          <Button
            variant="outline"
            onPress={() => {
              setQuery("");
              setFilter("all");
              setSourceFilter("all");
              setAccountFilter("all");
            }}
          >
            {t("chat.clearFilters")}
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
        renderItem={({ item }) => {
          const local = prefs[item.chat.id] ?? {};
          return (
            <ChatRowItem
              row={item}
              onOpen={openChat}
              onLongPress={setActionRow}
              accountName={
                item.chat.account_id ? (accountNames.get(item.chat.account_id) ?? null) : null
              }
              starred={Boolean(local.starred)}
              pinned={Boolean(local.pinned)}
              draft={drafts[item.chat.id] ?? ""}
              labels={local.labels ?? []}
            />
          );
        }}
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
        accessibilityLabel={t("nav.conversations")}
      />

      <Sheet
        visible={Boolean(actionRow)}
        onClose={() => {
          setActionRow(null);
          setActionError(null);
        }}
      >
        <AppText variant="section" numberOfLines={1}>
          {actionRow?.chat.title ?? t("nav.conversations")}
        </AppText>
        <Rule />
        {actionRow ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const row = actionRow;
                setActionRow(null);
                if (row) openChat(row.chat.id);
              }}
              style={styles.actionRow}
            >
              <Icon name="chat" size={18} color={colors.ink} />
              <AppText variant="body">Open conversation</AppText>
            </Pressable>
            <Rule />
            {isSnoozed(actionRow.chat, nowMs) ? (
              <Pressable
                accessibilityRole="button"
                disabled={snoozeBusy}
                onPress={() => {
                  const row = actionRow;
                  setActionRow(null);
                  if (row) void unsnooze(row);
                }}
                style={styles.actionRow}
              >
                <Icon name="clock" size={18} color={colors.ink} />
                <AppText variant="body">Unsnooze</AppText>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={snoozeBusy}
                onPress={() => {
                  setSnoozeRow(actionRow);
                  setActionRow(null);
                }}
                style={styles.actionRow}
              >
                <Icon name="clock" size={18} color={colors.ink} />
                <AppText variant="body">Snooze…</AppText>
              </Pressable>
            )}
            <Rule />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setActionRow(null);
                router.push("/(app)/scheduled");
              }}
              style={styles.actionRow}
            >
              <Icon name="clock" size={18} color={colors.ink} />
              <AppText variant="body">Scheduled messages</AppText>
            </Pressable>
            <Rule />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setActionRow(null);
                router.push("/(app)/reminders");
              }}
              style={styles.actionRow}
            >
              <Icon name="bell" size={18} color={colors.ink} />
              <AppText variant="body">Reminders</AppText>
            </Pressable>
            <Rule />
          </>
        ) : null}
        {actionError ? <Notice tone="danger">{actionError}</Notice> : null}
      </Sheet>
      <ScheduleSheet
        visible={Boolean(snoozeRow)}
        onClose={() => setSnoozeRow(null)}
        title={t("chat.snoozeTitle")}
        subtitle={
          snoozeRow
            ? t("chat.snoozeHint", { title: snoozeRow.chat.title })
            : undefined
        }
        onPick={(at) => {
          const row = snoozeRow;
          if (row) void snooze(row, at);
        }}
      />
      <DirectSheet
        visible={directOpen}
        onClose={() => setDirectOpen(false)}
        onOpen={openDirect}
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
  filters: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
    paddingHorizontal: 20,
    marginTop: 2,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 4,
  },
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
